"use client";

/**
 * Web Push on this device (TSK-10, cloned from SplitEco): whether it can work
 * here, and turning it on/off against /v1/paytrol/push/*. iPhone/iPad only
 * allow it in the app installed to the Home Screen.
 */
import { PaytrolApiError, type createPaytrolApi } from "./paytrol-api";

type PaytrolApi = ReturnType<typeof createPaytrolApi>;

/**
 * - ok: can subscribe (permission is "default" or "granted")
 * - unsupported: this browser has no Web Push
 * - ios-install: iPhone/iPad Safari tab — add to Home Screen first
 * - denied: the browser blocked notifications for this site
 */
export type PushSupport = "ok" | "unsupported" | "ios-install" | "denied";

export function isIos(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}

export function pushSupport(): PushSupport {
  if (typeof window === "undefined") return "unsupported";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return isIos() && !isStandalone() ? "ios-install" : "unsupported";
  }
  if (Notification.permission === "denied") return "denied";
  return "ok";
}

/** Thrown when the server has no VAPID key configured (GET /push/key → 503). */
export class PushUnavailableError extends Error {
  constructor() {
    super("Phone notifications aren't switched on for Paytrol yet.");
    this.name = "PushUnavailableError";
  }
}

function keyBytes(b64u: string): Uint8Array<ArrayBuffer> {
  const t = b64u.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(t + "=".repeat((4 - (t.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function toB64u(buf: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration();
  if (existing) return existing;
  await navigator.serviceWorker.register("/sw.js");
  return navigator.serviceWorker.ready;
}

function asInput(sub: PushSubscription): { endpoint: string; keys: { p256dh: string; auth: string } } {
  const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  return { endpoint: json.endpoint ?? sub.endpoint, keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" } };
}

export async function currentPushSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== "ok") return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

/** Is push on for this device right now (permission granted and subscribed)? */
export async function isPushOn(): Promise<boolean> {
  if (pushSupport() !== "ok" || Notification.permission !== "granted") return false;
  return (await currentPushSubscription().catch(() => null)) !== null;
}

/** The server's VAPID key, or null when push isn't configured there (503). */
export async function fetchPushKey(api: PaytrolApi): Promise<string | null> {
  try {
    return await api.getPushKey();
  } catch (err) {
    if (err instanceof PaytrolApiError && err.status === 503) return null;
    throw err;
  }
}

/** Ask permission, subscribe this browser and register it with the API. */
export async function enablePush(api: PaytrolApi): Promise<void> {
  const publicKey = await fetchPushKey(api);
  if (!publicKey) throw new PushUnavailableError();
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error("Notifications are blocked. Allow them for Paytrol in your browser or phone settings.");
  }
  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  if (sub) {
    // A subscription made with another key (a rotated one) won't deliver: replace it.
    const k = sub.options.applicationServerKey;
    if (!k || toB64u(k) !== publicKey) {
      await sub.unsubscribe();
      sub = null;
    }
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  await api.savePushSubscription(asInput(sub));
}

export async function disablePush(api: PaytrolApi): Promise<void> {
  const sub = await currentPushSubscription();
  if (!sub) return;
  await api.deletePushSubscription(sub.endpoint).catch(() => undefined);
  await sub.unsubscribe();
}

/** Already on here: make sure the API has it for whoever is signed in now. */
export async function resyncPush(api: PaytrolApi): Promise<boolean> {
  if (pushSupport() !== "ok" || Notification.permission !== "granted") return false;
  const sub = await currentPushSubscription();
  if (!sub) return false;
  await api.savePushSubscription(asInput(sub));
  return true;
}
