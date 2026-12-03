"use client";

import * as React from "react";
import { Download, Share, X } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DISMISS_KEY = "paytrol.installPrompt.dismissedAt";
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

export function InstallPrompt() {
  const [deferred, setDeferred] = React.useState<BeforeInstallPromptEvent | null>(null);
  const [iosHint, setIosHint] = React.useState(false);
  const [visible, setVisible] = React.useState(false);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as { standalone?: boolean }).standalone === true;
    if (standalone) return;

    try {
      const dismissedAt = Number(window.localStorage.getItem(DISMISS_KEY) || 0);
      if (dismissedAt && Date.now() - dismissedAt < SNOOZE_MS) return;
    } catch {
      /* ignore */
    }

    const ua = window.navigator.userAgent;
    const isIos = /iphone|ipad|ipod/i.test(ua) && /safari/i.test(ua) && !/crios|fxios/i.test(ua);
    if (isIos) {
      setIosHint(true);
      setVisible(true);
      return;
    }

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
      setVisible(true);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  const dismiss = () => {
    setVisible(false);
    try {
      window.localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      /* ignore */
    }
  };

  const install = async () => {
    if (!deferred) return;
    await deferred.prompt();
    const { outcome } = await deferred.userChoice;
    if (outcome === "accepted") setVisible(false);
    setDeferred(null);
  };

  if (!visible) return null;

  return (
    <div className="fixed top-3 left-0 right-0 z-50 px-4">
      <div className="mx-auto max-w-md flex items-center gap-3 rounded-2xl bg-[var(--pt-p)] text-[var(--pt-onp)] px-4 py-3 shadow-lg">
        <div className="flex-1 text-xs leading-snug">
          <p className="font-semibold">Install Paytrol</p>
          {iosHint ? (
            <p className="text-white/85 flex items-center gap-1 mt-0.5">
              Tap <Share className="inline h-3.5 w-3.5" /> then &ldquo;Add to Home Screen&rdquo;
            </p>
          ) : (
            <p className="text-white/85 mt-0.5">Snap fuel clusters right from your home screen.</p>
          )}
        </div>
        {!iosHint && deferred && (
          <button
            type="button"
            onClick={install}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--pt-card)] px-3 py-1.5 text-xs font-semibold text-[var(--pt-ink)] active:scale-95"
          >
            <Download className="h-3.5 w-3.5" /> Install
          </button>
        )}
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss install banner"
          className="rounded-full p-1 text-white/80 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
