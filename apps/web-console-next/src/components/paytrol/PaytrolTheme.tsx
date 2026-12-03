"use client";

import * as React from "react";

import { PT_THEME_KEY as KEY } from "@/lib/paytrol-theme";

type Theme = { dark: boolean };

function read(): Theme {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { dark: (JSON.parse(raw) as Partial<Theme>).dark === true };
  } catch {
    /* private mode or blocked storage: fall back to light */
  }
  return { dark: false };
}

export function applyTheme(t: Theme) {
  document.documentElement.dataset.ptDark = t.dark ? "1" : "0";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", t.dark ? "#0d131a" : "#c9d6df");
}

/** Light / dark appearance, saved on this device. */
export function usePaytrolTheme() {
  const [theme, setTheme] = React.useState<Theme>({ dark: false });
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
