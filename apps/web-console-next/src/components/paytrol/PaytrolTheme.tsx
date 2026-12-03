"use client";

import * as React from "react";

import { PT_ACCENTS, PT_THEME_KEY as KEY } from "@/lib/paytrol-theme";

export { PT_ACCENTS };

type Theme = { accent: string; dark: boolean };

function read(): Theme {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const t = JSON.parse(raw) as Partial<Theme>;
      return { accent: typeof t.accent === "string" ? t.accent : PT_ACCENTS[0], dark: t.dark === true };
    }
  } catch {
    /* private mode or blocked storage: fall back to the default look */
  }
  return { accent: PT_ACCENTS[0], dark: false };
}

export function applyTheme(t: Theme) {
  const el = document.documentElement;
  el.dataset.ptDark = t.dark ? "1" : "0";
  // In dark mode the default (near-black) primary flips to near-white.
  const defaultAccent = t.accent.toLowerCase() === PT_ACCENTS[0];
  el.style.setProperty("--pt-p", t.dark && defaultAccent ? "#eef2f7" : t.accent);
  el.style.setProperty("--pt-onp", t.dark && defaultAccent ? "#0e1116" : "#ffffff");
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", t.dark ? "#101c2b" : "#a9c3d1");
}

export function usePaytrolTheme() {
  const [theme, setTheme] = React.useState<Theme>({ accent: PT_ACCENTS[0], dark: false });
  React.useEffect(() => setTheme(read()), []);
  const update = React.useCallback((next: Partial<Theme>) => {
    setTheme((prev) => {
      const t = { ...prev, ...next };
      try {
        localStorage.setItem(KEY, JSON.stringify(t));
      } catch {
        /* storage unavailable: the look still changes for this visit */
      }
      applyTheme(t);
      return t;
    });
  }, []);
  return { theme, update };
}

