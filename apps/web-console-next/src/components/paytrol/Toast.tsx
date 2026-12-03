"use client";

import * as React from "react";
import { CheckCircle2, X } from "lucide-react";

interface ToastProps {
  message: string | null;
  onDismiss: () => void;
}

export function Toast({ message, onDismiss }: ToastProps) {
  React.useEffect(() => {
    if (!message) return;
    const t = setTimeout(onDismiss, 3600);
    return () => clearTimeout(t);
  }, [message, onDismiss]);

  if (!message) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-4 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 items-center justify-between gap-2.5 rounded-2xl bg-[#14532d] px-4 py-3 text-white shadow-xl shadow-black/10 ring-1 ring-white/15"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-300" />
        <p className="truncate text-xs font-semibold">{message}</p>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="rounded-full p-1 text-emerald-200 hover:bg-[var(--pt-card)]/10 hover:text-white"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
