"use client";

import * as React from "react";
import type { PaytrolRealtimeEvent } from "@saas/contracts/paytrol";

/**
 * Paytrol's live channel (TSK-10, cloned from SplitEco's realtime-sync). One
 * WebSocket per open app to the user's RealtimeHub (GET /v1/realtime with
 * subprotocols ["paytrol", token]): reconnects with backoff, wakes up when the device
 * comes back online or the app comes back into view, and sends a heartbeat so
 * mobile networks don't drop it quietly.
 */
export type RealtimeStatus = "connecting" | "live" | "offline";

/** trip.added | trip.updated | trip.deleted | payment.added | group.changed | notification.new | reset */
export type RealtimeMessage = PaytrolRealtimeEvent;

const HEARTBEAT_MS = 25_000;
const SEQ_KEY = "paytrol.rtSeq";

/** Per session, so a different account in the same tab never resumes another's events. */
function seqKey(token: string): string {
  let h = 0;
  for (let i = 0; i < token.length; i++) h = (Math.imul(31, h) + token.charCodeAt(i)) | 0;
  return `${SEQ_KEY}.${(h >>> 0).toString(36)}`;
}

/** The last event this app has seen, so a reconnect asks only for what it missed (RT-4). */
function readSeq(token: string): number | null {
  try {
    const v = window.sessionStorage.getItem(seqKey(token));
    return v === null ? null : Number(v);
  } catch {
    return null;
  }
}
function writeSeq(token: string, seq: number): void {
  try {
    window.sessionStorage.setItem(seqKey(token), String(seq));
  } catch {
    /* memory only */
  }
}

function socketUrl(apiBase: string): string {
  const u = new URL("/v1/realtime", apiBase);
  u.protocol = u.protocol === "http:" ? "ws:" : "wss:";
  return u.toString();
}

export function useRealtime(
  apiBase: string,
  token: string | null,
  onMessage: (m: RealtimeMessage) => void,
): RealtimeStatus {
  const [status, setStatus] = React.useState<RealtimeStatus>("connecting");
  const handler = React.useRef(onMessage);
  handler.current = onMessage;

  React.useEffect(() => {
    if (!token || typeof WebSocket === "undefined") return;
    let ws: WebSocket | null = null;
    let attempt = 0;
    let retry: number | undefined;
    let beat: number | undefined;
    let stopped = false;
    let lastSeq = readSeq(token);
    const seen = (seq: number) => {
      if (lastSeq === null || seq > lastSeq) {
        lastSeq = seq;
        writeSeq(token, seq);
      }
    };

    const schedule = () => {
      if (stopped) return;
      window.clearTimeout(retry);
      // 1s, 2s, 4s … capped at 30s, with jitter so a deploy doesn't stampede.
      const wait = Math.min(30_000, 1000 * 2 ** attempt) * (0.5 + Math.random() / 2);
      attempt += 1;
      retry = window.setTimeout(connect, wait);
    };

    const connect = () => {
      if (stopped || (ws && ws.readyState <= WebSocket.OPEN)) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setStatus("offline");
        return;
      }
      setStatus("connecting");
      try {
        ws = new WebSocket(socketUrl(apiBase), ["paytrol", token]);
      } catch {
        schedule();
        return;
      }
      ws.onopen = () => {
        attempt = 0;
        setStatus("live");
        window.clearInterval(beat);
        beat = window.setInterval(() => ws?.readyState === WebSocket.OPEN && ws.send("ping"), HEARTBEAT_MS);
      };
      ws.onmessage = (e) => {
        if (typeof e.data !== "string" || e.data === "pong") return;
        let m: RealtimeMessage;
        try {
          m = JSON.parse(e.data) as RealtimeMessage;
        } catch {
          return;
        }
        if (m.type === "hello") {
          // Missed something while away? Ask for it; first connect just starts here.
          if (lastSeq !== null && typeof m.seq === "number" && m.seq > lastSeq) ws?.send(JSON.stringify({ resume: lastSeq }));
          else if (typeof m.seq === "number" && (lastSeq === null || m.seq < lastSeq)) {
            lastSeq = m.seq;
            writeSeq(token, m.seq);
          }
          return;
        }
        if (m.type === "reset" && typeof m.seq === "number") {
          lastSeq = m.seq;
          writeSeq(token, m.seq);
        } else if (typeof m.seq === "number") {
          if (lastSeq !== null && m.seq <= lastSeq) return; // already handled
          seen(m.seq);
        }
        handler.current(m);
      };
      ws.onclose = (e) => {
        window.clearInterval(beat);
        ws = null;
        if (stopped) return;
        // 4401/4403: the edge refused this session; 4409: too many open apps
        // (a newer one took this slot). Don't reconnect on our own — that
        // would hammer the edge or evict another tab. The channel retries
        // when the app comes back into view or online. 45xx (try later)
        // falls through to the backoff below.
        if (e.code === 4401 || e.code === 4403 || e.code === 4409) {
          setStatus("offline");
          return;
        }
        setStatus(navigator.onLine === false ? "offline" : "connecting");
        schedule();
      };
      ws.onerror = () => ws?.close();
    };

    const wake = () => {
      if (document.visibilityState === "visible" && (!ws || ws.readyState > WebSocket.OPEN)) {
        attempt = 0;
        window.clearTimeout(retry);
        connect();
      }
    };
    const goneOffline = () => setStatus("offline");

    connect();
    window.addEventListener("online", wake);
    window.addEventListener("offline", goneOffline);
    document.addEventListener("visibilitychange", wake);
    return () => {
      stopped = true;
      window.clearTimeout(retry);
      window.clearInterval(beat);
      window.removeEventListener("online", wake);
      window.removeEventListener("offline", goneOffline);
      document.removeEventListener("visibilitychange", wake);
      ws?.close(1000, "bye");
    };
  }, [apiBase, token]);

  return status;
}
