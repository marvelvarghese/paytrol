"use client";

import * as React from "react";
import { Repeat2 } from "lucide-react";

interface SwipeRowProps {
  /** Position in the list, for the staggered entrance. */
  index?: number;
  onOpen?: (() => void) | undefined;
  /** Swipe left past the threshold (or tap the revealed button) to repeat. */
  onRepeat?: (() => void) | undefined;
  repeatLabel?: string;
  /** Briefly flash green (e.g. the row that was just added). */
  flash?: boolean | undefined;
  children: React.ReactNode;
}

/** A list row you can swipe left to reveal "Repeat"; a long swipe repeats at once. */
export function SwipeRow({ index = 0, onOpen, onRepeat, repeatLabel = "Repeat", flash = false, children }: SwipeRowProps) {
  const cardRef = React.useRef<HTMLDivElement>(null);
  const bgRef = React.useRef<HTMLDivElement>(null);
  const dxRef = React.useRef(0);

  React.useEffect(() => {
    const card = cardRef.current;
    const bg = bgRef.current;
    if (!card || !onRepeat) return;
    let startX = 0;
    let startY = 0;
    let swiping = false;
    let locked = false;
    const setBg = (p: number) => {
      if (!bg) return;
      bg.style.opacity = String(p);
      bg.style.transform = `scale(${0.82 + 0.18 * p})`;
    };
    const down = (e: PointerEvent) => {
      startX = e.clientX;
      startY = e.clientY;
      dxRef.current = 0;
      swiping = true;
      locked = false;
      card.style.transition = "none";
      if (bg) bg.style.transition = "none";
    };
    const moveH = (e: PointerEvent) => {
      if (!swiping) return;
      const mx = e.clientX - startX;
      const my = e.clientY - startY;
      if (!locked && Math.abs(my) > 10 && Math.abs(my) > Math.abs(mx)) {
        swiping = false;
        return;
      }
      if (mx < -4) {
        if (!locked) {
          locked = true;
          try {
            card.setPointerCapture(e.pointerId);
          } catch {
            /* pointer already released */
          }
        }
        dxRef.current = Math.max(-112, mx);
        card.style.transform = `translate3d(${dxRef.current}px,0,0)`;
        setBg(Math.min(1, Math.abs(dxRef.current) / 96));
      } else if (locked) {
        dxRef.current = 0;
        card.style.transform = "translate3d(0,0,0)";
        setBg(0);
      }
    };
    const finish = () => {
      if (!swiping) return;
      swiping = false;
      card.style.transition = "transform .36s cubic-bezier(0.22, 1, 0.36, 1)";
      if (bg) bg.style.transition = "all .3s cubic-bezier(0.22, 1, 0.36, 1)";
      const dx = dxRef.current;
      if (dx <= -74) {
        card.style.transform = "translate3d(-104px,0,0)";
        setBg(1);
        setTimeout(() => {
          onRepeat();
          card.style.transform = "translate3d(0,0,0)";
          setBg(0);
          dxRef.current = 0;
        }, 180);
      } else if (dx <= -34) {
        card.style.transform = "translate3d(-96px,0,0)";
        setBg(1);
      } else {
        card.style.transform = "translate3d(0,0,0)";
        setBg(0);
      }
    };
    const blockClick = (e: MouseEvent) => {
      if (Math.abs(dxRef.current) > 10) {
        e.stopPropagation();
        e.preventDefault();
        card.style.transition = "transform .36s cubic-bezier(0.22, 1, 0.36, 1)";
        card.style.transform = "translate3d(0,0,0)";
        setBg(0);
        dxRef.current = 0;
      }
    };
    card.addEventListener("pointerdown", down);
    card.addEventListener("pointermove", moveH);
    card.addEventListener("pointerup", finish);
    card.addEventListener("pointercancel", finish);
    card.addEventListener("click", blockClick, true);
    return () => {
      card.removeEventListener("pointerdown", down);
      card.removeEventListener("pointermove", moveH);
      card.removeEventListener("pointerup", finish);
      card.removeEventListener("pointercancel", finish);
      card.removeEventListener("click", blockClick, true);
    };
  }, [onRepeat]);

  return (
    <div data-swipe-row style={{ "--i": index } as React.CSSProperties} className="pt-stagger relative overflow-hidden rounded-xl">
      {onRepeat && (
        <div ref={bgRef} className="absolute inset-y-1 right-0 flex items-center pr-0.5" style={{ opacity: 0, transform: "scale(.85)" }}>
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation();
              onRepeat();
            }}
            className="flex h-full items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white shadow-sm"
          >
            <Repeat2 className="h-4 w-4" />
            {repeatLabel}
          </button>
        </div>
      )}
      <div
        ref={cardRef}
        role={onOpen ? "button" : undefined}
        tabIndex={onOpen ? 0 : undefined}
        onClick={onOpen}
        onKeyDown={(e) => {
          if (onOpen && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            onOpen();
          }
        }}
        className={`relative flex touch-pan-y items-center justify-between gap-3 bg-[var(--pt-card)] px-1 py-3.5 ${onOpen ? "cursor-pointer" : ""} ${
          flash ? "pt-repeat-flash" : ""
        }`}
      >
        {children}
      </div>
    </div>
  );
}
