"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

interface SheetProps {
  open: boolean;
  onClose: () => void;
  /** Accessible name; also shown as the heading unless `header` is given. */
  title: string;
  /** Replaces the default title row (title + close button). */
  header?: React.ReactNode;
  children: React.ReactNode;
  /** Extra classes for the scrolling body. */
  className?: string;
}

/**
 * Native bottom sheet: springs up over a blurred backdrop, slides away on
 * close, and follows your finger when dragged down (a quick flick or a pull
 * past 85px dismisses it; anything less snaps back).
 */
export function Sheet({ open, onClose, title, header, children, className = "" }: SheetProps): React.ReactElement | null {
  const [mounted, setMounted] = React.useState(open);
  const [leaving, setLeaving] = React.useState(false);
  const sheetRef = React.useRef<HTMLDivElement>(null);
  const backdropRef = React.useRef<HTMLDivElement>(null);
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;

  React.useEffect(() => {
    if (open) {
      setMounted(true);
      setLeaving(false);
      return;
    }
    if (!mounted) return;
    setLeaving(true);
    const t = setTimeout(() => {
      setMounted(false);
      setLeaving(false);
    }, 240);
    return () => clearTimeout(t);
  }, [open, mounted]);

  // Move focus into the sheet, keep Tab inside it, close on Escape, and hand
  // focus back to whatever opened it. Only an open (not leaving) sheet listens,
  // and only the top-most one reacts, so one Escape closes one sheet.
  React.useEffect(() => {
    if (!open || !mounted) return;
    const sheet = sheetRef.current;
    const previous = document.activeElement as HTMLElement | null;
    sheet?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (!sheet) return;
      const dialogs = document.querySelectorAll('[data-pt-sheet="open"]');
      if (dialogs[dialogs.length - 1] !== sheet) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = Array.from(
        sheet.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null);
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) {
        e.preventDefault();
        sheet.focus();
      } else if (e.shiftKey && (document.activeElement === first || document.activeElement === sheet)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true });
    };
  }, [open, mounted]);

  // Drag down to dismiss.
  React.useEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet || !mounted) return;
    let startY = 0;
    let startT = 0;
    let current = 0;
    let dragging = false;
    let active = false;

    const begin = (y: number, target: EventTarget | null) => {
      if ((target as HTMLElement | null)?.closest("input, textarea, select, [data-no-drag]")) return;
      dragging = true;
      active = false;
      startY = y;
      startT = Date.now();
      current = 0;
    };
    const move = (y: number) => {
      if (!dragging) return;
      const dy = y - startY;
      if (!active) {
        if (dy > 8 && sheet.scrollTop <= 1) {
          active = true;
          sheet.style.transition = "none";
          if (backdropRef.current) backdropRef.current.style.transition = "none";
        } else if (dy < -12) {
          dragging = false;
          return;
        } else return;
      }
      current = Math.max(0, dy);
      sheet.style.transform = `translate3d(0, ${current}px, 0)`;
      if (backdropRef.current) backdropRef.current.style.opacity = String(Math.max(0.15, 1 - current / 360));
    };
    const end = () => {
      if (!dragging) return;
      dragging = false;
      if (!active) return;
      active = false;
      const velocity = current / Math.max(1, Date.now() - startT);
      if (current > 85 || (current > 35 && velocity > 0.45)) {
        onCloseRef.current();
        return;
      }
      sheet.style.transition = "transform .36s cubic-bezier(0.22, 1, 0.36, 1)";
      sheet.style.transform = "translate3d(0, 0, 0)";
      if (backdropRef.current) {
        backdropRef.current.style.transition = "opacity .28s ease";
        backdropRef.current.style.opacity = "1";
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      begin(e.clientY, e.target);
      const onMove = (ev: PointerEvent) => move(ev.clientY);
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        end();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    };
    const onTouchStart = (e: TouchEvent) => begin(e.touches[0]?.clientY ?? 0, e.target);
    const onTouchMove = (e: TouchEvent) => move(e.touches[0]?.clientY ?? 0);
    sheet.addEventListener("pointerdown", onPointerDown);
    sheet.addEventListener("touchstart", onTouchStart, { passive: true });
    sheet.addEventListener("touchmove", onTouchMove, { passive: true });
    sheet.addEventListener("touchend", end, { passive: true });
    return () => {
      sheet.removeEventListener("pointerdown", onPointerDown);
      sheet.removeEventListener("touchstart", onTouchStart);
      sheet.removeEventListener("touchmove", onTouchMove);
      sheet.removeEventListener("touchend", end);
    };
  }, [mounted]);

  if (!mounted || typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-center">
      <div
        ref={backdropRef}
        className={`absolute inset-0 bg-slate-950/55 backdrop-blur-sm ${leaving ? "pt-fade-out" : "pt-fade-in"}`}
        onClick={onClose}
      />
      <div className="pointer-events-none relative flex h-full w-full max-w-[412px] items-end">
        <div
          ref={sheetRef}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          tabIndex={-1}
          data-pt-sheet={leaving ? "leaving" : "open"}
          className={`pt-canvas pointer-events-auto max-h-[90%] outline-none w-full overflow-y-auto overscroll-contain scrollbar-none rounded-t-[26px] !bg-none bg-[var(--pt-card)] pb-[env(safe-area-inset-bottom)] shadow-2xl ${
            leaving ? "pt-sheet-out" : "pt-sheet-in"
          }`}
        >
          <div className="flex cursor-grab justify-center py-2.5 active:cursor-grabbing">
            <div className="h-1.5 w-10 rounded-full bg-slate-200 ptdark:bg-white/15" />
          </div>
          <div className={`space-y-4 px-5 pb-6 pt-1 ${className}`}>
            {header ?? (
              <div className="flex items-center justify-between gap-3">
                <h2 className="pt-display truncate text-lg font-bold text-[var(--pt-ink)]">{title}</h2>
                <button type="button" onClick={onClose} aria-label="Close" className="pt-rb pt-tint">
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}
            {children}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  ) as unknown as React.ReactElement;
}
