"use client";

import * as React from "react";
import { CheckCircle2 } from "lucide-react";

interface ToastProps {
  message: string | null;
  onDismiss: () => void;
}

/** Bottom toast that pops in above the tab bar and fades away. */
export function Toast({ message, onDismiss }: ToastProps) {
  const [leaving, setLeaving] = React.useState(false);

  React.useEffect(() => {
    if (!message) return;
    setLeaving(false);
    const fade = setTimeout(() => setLeaving(true), 2200);
    const done = setTimeout(onDismiss, 2420);
    return () => {
      clearTimeout(fade);
      clearTimeout(done);
    };
  }, [message, onDismiss]);

  if (!message) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(6rem+env(safe-area-inset-bottom))] z-[60] mx-auto flex max-w-[412px] justify-center px-4">
      <button
        type="button"
        role="status"
        aria-live="polite"
        onClick={onDismiss}
        className={`pointer-events-auto flex w-full items-center gap-2 rounded-xl bg-[#0F1419] px-4 py-3 text-left text-xs font-semibold text-white shadow-xl transition-all duration-200 ptdark:bg-white ptdark:text-slate-950 ${
          leaving ? "translate-y-1.5 opacity-0" : "pt-pop"
        }`}
      >
        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
        <span className="flex-1 truncate">{message}</span>
      </button>
    </div>
  );
}
