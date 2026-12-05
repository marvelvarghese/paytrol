"use client";

import * as React from "react";
import { BellRing, Send, Share, Smartphone } from "lucide-react";
import {
  PAYTROL_NOTIFICATION_TYPES,
  type PaytrolNotificationPreferences,
  type PaytrolNotificationType,
} from "@saas/contracts/paytrol";
import { useSession } from "@/lib/session";
import { createPaytrolApi, PaytrolApiError } from "@/lib/paytrol-api";
import {
  disablePush,
  enablePush,
  fetchPushKey,
  isIos,
  isPushOn,
  pushSupport,
  PushUnavailableError,
  type PushSupport,
} from "@/lib/paytrol-push";

const TYPE_LABELS: Record<PaytrolNotificationType, { title: string; hint: string }> = {
  trip_added: { title: "New trips", hint: "Someone adds a trip you're on" },
  trip_updated: { title: "Trip changes", hint: "A trip you're on is edited" },
  trip_deleted: { title: "Deleted trips", hint: "A trip you're on is removed" },
  payment_recorded: { title: "Payments", hint: "Someone pays you or records your payment" },
  reminder: { title: "Reminders", hint: "A friend nudges you to settle up" },
  member_added: { title: "Added to a group", hint: "Someone adds you to a group" },
};

/** Accessible on/off switch in Paytrol colours. */
function Toggle({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors duration-200 disabled:opacity-50 ${
        checked ? "bg-emerald-500" : "bg-slate-200 ptdark:bg-[#3a3a3f]"
      }`}
    >
      <span
        aria-hidden
        className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ${
          checked ? "translate-x-6" : "translate-x-1"
        }`}
      />
    </button>
  );
}

type PushState = "loading" | "unsupported" | "ios-install" | "denied" | "server-off" | "off" | "on";

function blockedHelp(): string {
  if (isIos()) return "Open Settings → Notifications → Paytrol and turn on Allow Notifications.";
  if (typeof navigator !== "undefined" && /android/i.test(navigator.userAgent)) {
    return "Tap the lock icon next to the address (or long-press the app icon → App info → Notifications) and allow notifications for Paytrol.";
  }
  return "Click the lock icon next to the address bar, set Notifications to Allow, then reload this page.";
}

/**
 * Settings card: phone notifications (Web Push) for this device plus a
 * per-type on/off list saved to the server. No props.
 */
export function NotificationSettings({ className = "" }: { className?: string } = {}) {
  const { target, token } = useSession();
  const api = React.useMemo(() => createPaytrolApi(target.url, token), [target.url, token]);

  const [push, setPush] = React.useState<PushState>("loading");
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [prefs, setPrefs] = React.useState<PaytrolNotificationPreferences | null>(null);
  const [prefsError, setPrefsError] = React.useState<string | null>(null);

  const readPushState = React.useCallback(async (): Promise<PushState> => {
    const support: PushSupport = pushSupport();
    if (support !== "ok") return support;
    if (await isPushOn()) return "on";
    const key = await fetchPushKey(api).catch(() => "unknown");
    return key ? "off" : "server-off";
  }, [api]);

  React.useEffect(() => {
    if (!token) return;
    let alive = true;
    void readPushState().then((s) => alive && setPush(s));
    api
      .getNotificationPreferences()
      .then((p) => alive && setPrefs(p))
      .catch((err) => alive && setPrefsError(err instanceof Error ? err.message : "Couldn't load your settings"));
    return () => {
      alive = false;
    };
  }, [api, token, readPushState]);

  const togglePush = async (next: boolean) => {
    setBusy(true);
    setMessage(null);
    try {
      if (next) {
        await enablePush(api);
        setPush("on");
        setMessage({ tone: "ok", text: "Notifications are on for this device." });
      } else {
        await disablePush(api);
        setPush("off");
      }
    } catch (err) {
      if (err instanceof PushUnavailableError) setPush("server-off");
      else if (typeof Notification !== "undefined" && Notification.permission === "denied") setPush("denied");
      else setMessage({ tone: "err", text: err instanceof Error ? err.message : "Couldn't change notifications" });
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await api.sendTestPush();
      setMessage({ tone: "ok", text: res.sent > 0 ? "Test sent — check your notifications." : "No device got it. Try turning notifications off and on." });
    } catch (err) {
      setMessage({ tone: "err", text: err instanceof PaytrolApiError ? err.message : "Couldn't send a test" });
    } finally {
      setBusy(false);
    }
  };

  const setType = async (type: PaytrolNotificationType, on: boolean) => {
    if (!prefs) return;
    const before = prefs;
    setPrefs({ ...prefs, [type]: on });
    try {
      setPrefs(await api.updateNotificationPreferences({ [type]: on }));
      setPrefsError(null);
    } catch (err) {
      setPrefs(before);
      setPrefsError(err instanceof Error ? err.message : "Couldn't save");
    }
  };

  const pushHint: Record<PushState, string> = {
    loading: "Checking this device…",
    unsupported: "This browser can't show notifications. You'll still see them in the bell.",
    "ios-install": "",
    denied: "",
    "server-off": "Phone notifications aren't switched on for Paytrol yet. You'll still see them in the bell.",
    off: "Get a ping on this device when friends add trips or pay you.",
    on: "On for this device.",
  };

  return (
    <section className={`rounded-[22px] bg-[var(--pt-card)] p-4 shadow-sm ${className}`} aria-labelledby="pt-notif-settings">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--pt-soft)] text-[var(--pt-ink)]">
          <BellRing className="h-[18px] w-[18px]" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id="pt-notif-settings" className="pt-display text-[15px] font-bold text-[var(--pt-ink)]">
            Phone notifications
          </h3>
          {pushHint[push] && <p className="mt-0.5 text-xs text-[var(--pt-mut)]">{pushHint[push]}</p>}
        </div>
        {(push === "off" || push === "on") && (
          <Toggle checked={push === "on"} disabled={busy} onChange={(v) => void togglePush(v)} label="Phone notifications on this device" />
        )}
      </div>

      {push === "ios-install" && (
        <div className="mt-3 flex items-start gap-2 rounded-xl bg-[var(--pt-soft)] p-3 text-xs text-[var(--pt-ink)]">
          <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-[var(--pt-mut)]" />
          <p>
            On iPhone, notifications work in the installed app. Tap <Share className="inline h-3.5 w-3.5 align-[-2px]" aria-label="Share" />{" "}
            <b>Share</b> → <b>Add to Home Screen</b>, open Paytrol from there and turn this on.
          </p>
        </div>
      )}

      {push === "denied" && (
        <div className="mt-3 rounded-xl bg-amber-50 p-3 text-xs text-amber-800 ptdark:bg-amber-500/15 ptdark:text-amber-200">
          <p className="font-semibold">Notifications are blocked for Paytrol in this browser.</p>
          <p className="mt-1">{blockedHelp()}</p>
        </div>
      )}

      {push === "on" && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void sendTest()}
          className="pt-btn pt-tint mt-3 w-full disabled:opacity-60"
        >
          <Send className="h-3.5 w-3.5" /> Send test
        </button>
      )}

      {message && (
        <p
          role="status"
          className={`mt-2 text-xs font-medium ${message.tone === "ok" ? "text-[var(--pt-pos)]" : "text-[var(--pt-neg)]"}`}
        >
          {message.text}
        </p>
      )}

      <div className="mt-4 border-t border-[var(--pt-line)] pt-3">
        <h4 className="text-[11px] font-semibold uppercase tracking-wide text-[var(--pt-faint)]">Tell me about</h4>
        {prefsError && <p className="mt-2 text-xs font-medium text-[var(--pt-neg)]">{prefsError}</p>}
        <ul className="mt-1 divide-y divide-[var(--pt-line)]">
          {PAYTROL_NOTIFICATION_TYPES.map((type) => (
            <li key={type} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <span className="block text-[13px] font-semibold text-[var(--pt-ink)]">{TYPE_LABELS[type].title}</span>
                <span className="block text-[11px] text-[var(--pt-mut)]">{TYPE_LABELS[type].hint}</span>
              </div>
              <Toggle
                checked={prefs ? prefs[type] : true}
                disabled={!prefs}
                onChange={(v) => void setType(type, v)}
                label={TYPE_LABELS[type].title}
              />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
