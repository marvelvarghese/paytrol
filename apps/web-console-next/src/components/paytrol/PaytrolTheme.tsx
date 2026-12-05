"use client";

import * as React from "react";

import { PT_THEME_KEY as KEY } from "@/lib/paytrol-theme";

export type ThemeMode = "light" | "dark" | "system";
type Theme = { mode: ThemeMode; dark: boolean };

const media = () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null);

function readMode(): ThemeMode {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "{}") as { mode?: ThemeMode; dark?: boolean };
    if (raw.mode === "light" || raw.mode === "dark" || raw.mode === "system") return raw.mode;
    if (raw.dark === true) return "dark";
  } catch {
    /* private mode or blocked storage: fall back to light */
  }
  return "light";
}

function resolve(mode: ThemeMode): boolean {
  return mode === "dark" || (mode === "system" && Boolean(media()?.matches));
}

export function applyTheme(t: { dark: boolean; mode?: ThemeMode }) {
  const root = document.documentElement;
  root.dataset.ptDark = t.dark ? "1" : "0";
  if (t.mode) root.dataset.ptMode = t.mode;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", t.dark ? "#000000" : "#c9d6df");
}

/** What is on screen right now (set before first paint by THEME_BOOT). */
function current(): Theme {
  if (typeof document === "undefined") return { mode: "light", dark: false };
  const mode = (document.documentElement.dataset.ptMode as ThemeMode | undefined) ?? readMode();
  return { mode, dark: document.documentElement.dataset.ptDark === "1" };
}

/** Light / dark / follow-the-phone appearance, saved on this device. */
export function usePaytrolTheme() {
  // Start from the server-safe default, then sync to what's actually painted.
  const [theme, setTheme] = React.useState<Theme>({ mode: "light", dark: false });
  React.useEffect(() => setTheme(current()), []);

  // In "system" mode THEME_BOOT repaints on every screen when the phone
  // switches; this only keeps the Profile label in step.
  React.useEffect(() => {
    if (theme.mode !== "system") return;
    const mq = media();
    if (!mq) return;
    const onChange = () => setTheme({ mode: "system", dark: mq.matches });
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [theme.mode]);

  const setMode = React.useCallback((mode: ThemeMode) => {
    const t = { mode, dark: resolve(mode) };
    try {
      localStorage.setItem(KEY, JSON.stringify({ mode }));
    } catch {
      /* storage unavailable: the look still changes for this visit */
    }
    applyTheme(t);
    setTheme(t);
  }, []);

  return { theme, setMode };
}
