"use client";

import type {
  PaytrolBalancesResponse,
  PaytrolGroup,
  PaytrolProfile,
  PaytrolTrip,
  PaytrolVehicle,
} from "@saas/contracts/paytrol";

export interface AllGroupsPayload {
  groups: PaytrolGroup[];
  trackedIds: string[];
}

export interface PaytrolCacheMap {
  profile: PaytrolProfile;
  allGroups: AllGroupsPayload;
  trips: PaytrolTrip[];
  balances: PaytrolBalancesResponse;
  vehicles: PaytrolVehicle[];
}

type CacheKey = keyof PaytrolCacheMap;

interface CacheEntry<T> {
  value: T;
  updatedAt: number;
}

const mem = new Map<string, CacheEntry<unknown>>();
const MAX_AGE_MS = 10 * 60 * 1000;

function scopePrefix(token: string | null): string {
  if (!token) return "anon";
  // Short non-reversible fingerprint so switching accounts never leaks cached data
  let h = 0;
  for (let i = 0; i < token.length; i++) {
    h = (h * 31 + token.charCodeAt(i)) | 0;
  }
  return `u_${(h >>> 0).toString(36)}`;
}

function storageKey(token: string | null, key: CacheKey): string {
  return `paytrol.swr.${scopePrefix(token)}.${key}`;
}

export function readPaytrolCache<K extends CacheKey>(
  token: string | null,
  key: K,
): PaytrolCacheMap[K] | null {
  if (!token) return null;
  const fullKey = storageKey(token, key);
  const now = Date.now();

  const inMem = mem.get(fullKey) as CacheEntry<PaytrolCacheMap[K]> | undefined;
  if (inMem && now - inMem.updatedAt < MAX_AGE_MS) {
    return inMem.value;
  }

  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(fullKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEntry<PaytrolCacheMap[K]>;
    if (!parsed || typeof parsed.updatedAt !== "number" || now - parsed.updatedAt >= MAX_AGE_MS) {
      window.sessionStorage.removeItem(fullKey);
      return null;
    }
    mem.set(fullKey, parsed);
    return parsed.value;
  } catch {
    return null;
  }
}

export function writePaytrolCache<K extends CacheKey>(
  token: string | null,
  key: K,
  value: PaytrolCacheMap[K],
): void {
  if (!token) return;
  const fullKey = storageKey(token, key);
  const entry: CacheEntry<PaytrolCacheMap[K]> = { value, updatedAt: Date.now() };
  mem.set(fullKey, entry);
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(fullKey, JSON.stringify(entry));
    } catch {
      // Ignore quota errors
    }
  }
}

export function clearPaytrolCache(token: string | null): void {
  const prefix = `paytrol.swr.${scopePrefix(token)}.`;
  for (const k of [...mem.keys()]) {
    if (k.startsWith(prefix)) mem.delete(k);
  }
  if (typeof window !== "undefined") {
    try {
      for (let i = window.sessionStorage.length - 1; i >= 0; i--) {
        const k = window.sessionStorage.key(i);
        if (k && k.startsWith(prefix)) window.sessionStorage.removeItem(k);
      }
    } catch {
      // ignore
    }
  }
}
