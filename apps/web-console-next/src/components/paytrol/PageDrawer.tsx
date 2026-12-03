"use client";

import * as React from "react";

/**
 * The native screen layout from the Paytrol redesign:
 *
 *   resting top bar  ─┐
 *   hero (bg stage)   │  sits behind the sheet
 *   ┌───────────────┐ │
 *   │ white sheet   │ ← rests under the hero; drag the handle, scroll the
 *   │ (list)        │   list or wheel to expand it to full screen. As it
 *   └───────────────┘   rises the hero shrinks and fades, the resting bar
 *                       lifts away and a compact expanded bar settles in.
 *
 * Everything is GPU-composited transforms written straight to the DOM, so a
 * drag runs at frame rate without React re-renders.
 */

type DrawerCtx = { expanded: boolean; setExpanded: (v: boolean) => void };
const Ctx = React.createContext<DrawerCtx>({ expanded: false, setExpanded: () => {} });

/** Read or change the sheet state from inside any slot (e.g. a collapse button). */
export function usePageDrawer() {
  return React.useContext(Ctx);
}

const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

interface PageDrawerProps {
  /** Top bar while resting (title, round buttons). */
  resting: React.ReactNode;
  /** Compact bar shown once the sheet covers the screen. */
  expandedBar: React.ReactNode;
  /** Content behind the sheet: totals, chart, camera… */
  hero: React.ReactNode;
  /** Sheet header under the grip: title, segmented control, round buttons. */
  handle?: React.ReactNode;
  /** The sheet's scrolling list. */
  children: React.ReactNode;
  /** Gap in px between the hero's bottom and the resting sheet. */
  gap?: number;
}

export function PageDrawer({ resting, expandedBar, hero, handle, children, gap = 4 }: PageDrawerProps) {
  const drawerRef = React.useRef<HTMLDivElement>(null);
  const heroRef = React.useRef<HTMLDivElement>(null);
  const restingRef = React.useRef<HTMLDivElement>(null);
  const expandedRef = React.useRef<HTMLDivElement>(null);
  const gripRef = React.useRef<HTMLDivElement>(null);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const restPx = React.useRef(420);
  const expandedRefState = React.useRef(false);
  const [expanded, setExpandedState] = React.useState(false);

  const apply = React.useCallback((progress: number, animate: boolean) => {
    const drawer = drawerRef.current;
    if (!drawer) return;
    const p = Math.min(1, Math.max(0, progress));
    const y = Math.round(restPx.current * (1 - p));
    const radius = Math.round(26 * (1 - p));
    drawer.style.transition = animate ? `transform .44s ${EASE}, border-radius .38s ${EASE}` : "none";
    drawer.style.transform = `translate3d(0, ${y}px, 0)`;
    drawer.style.borderTopLeftRadius = `${radius}px`;
    drawer.style.borderTopRightRadius = `${radius}px`;

    const heroEl = heroRef.current;
    if (heroEl) {
      heroEl.style.transition = animate ? `transform .44s ${EASE}, opacity .32s ease` : "none";
      heroEl.style.transform = `translate3d(0, ${-44 * p}px, 0) scale(${1 - 0.1 * p})`;
      heroEl.style.opacity = String(Math.max(0, 1 - p * 1.4));
      heroEl.style.pointerEvents = p > 0.25 ? "none" : "auto";
    }
    const rest = restingRef.current;
    if (rest) {
      rest.style.transition = animate ? `transform .4s ${EASE}, opacity .28s ease` : "none";
      rest.style.transform = `translate3d(0, ${-20 * p}px, 0)`;
      rest.style.opacity = String(Math.max(0, 1 - p * 1.8));
      rest.style.pointerEvents = p > 0.25 ? "none" : "auto";
    }
    const grip = gripRef.current;
    if (grip) {
      grip.style.transition = animate ? `padding-top .44s ${EASE}` : "none";
      grip.style.paddingTop = `${Math.round(10 + 54 * p)}px`;
    }
    const bar = expandedRef.current;
    if (bar) {
      const settle = Math.max(0, (p - 0.45) / 0.55);
      bar.style.transition = animate ? `transform .38s ${EASE}, opacity .3s ease` : "none";
      bar.style.opacity = String(settle);
      bar.style.transform = `translate3d(0, ${(1 - settle) * 10}px, 0)`;
      bar.style.pointerEvents = p > 0.6 ? "auto" : "none";
    }
  }, []);

  const setExpanded = React.useCallback(
    (v: boolean) => {
      expandedRefState.current = v;
      setExpandedState(v);
      apply(v ? 1 : 0, true);
      if (!v) scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    },
    [apply],
  );

  // Rest the sheet just under the hero, and follow the hero when it resizes.
  React.useLayoutEffect(() => {
    const heroEl = heroRef.current;
    if (!heroEl) return;
    const measure = () => {
      restPx.current = Math.round(heroEl.offsetTop + heroEl.offsetHeight + gap);
      apply(expandedRefState.current ? 1 : 0, false);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(heroEl);
    return () => ro.disconnect();
  }, [apply, gap]);

  // Drag on the handle; pull with touch from anywhere on the sheet; wheel; scroll.
  React.useEffect(() => {
    const drawer = drawerRef.current;
    const grip = gripRef.current;
    const scroller = scrollRef.current;
    if (!drawer || !grip) return;

    let startY = 0;
    let startP = 0;
    let dragging = false;
    let moved = false;
    const range = () => Math.max(1, restPx.current);
    const begin = (y: number) => {
      dragging = true;
      moved = false;
      startY = y;
      startP = expandedRefState.current ? 1 : 0;
    };
    const move = (y: number) => {
      if (!dragging) return;
      const dy = y - startY;
      if (Math.abs(dy) > 4) moved = true;
      apply(startP - dy / range(), false);
    };
    const end = (y: number, tap: boolean) => {
      if (!dragging) return;
      dragging = false;
      const dy = y - startY;
      if (!moved) {
        if (tap) setExpanded(!expandedRefState.current);
        else apply(startP, true);
      } else if (dy < -24) setExpanded(true);
      else if (dy > 24) setExpanded(false);
      else setExpanded(startP - dy / range() > 0.5);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === "touch") return; // touch is handled below for the whole sheet
      if ((e.target as HTMLElement).closest("button, a, input, select, textarea")) return;
      begin(e.clientY);
      const onMove = (ev: PointerEvent) => move(ev.clientY);
      const onUp = (ev: PointerEvent) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        end(ev.clientY, true);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    };

    let tStart = 0;
    let tStartX = 0;
    let tGrip = false;
    let pulling = false;
    const onTouchStart = (e: TouchEvent) => {
      tStart = e.touches[0]?.clientY ?? 0;
      tStartX = e.touches[0]?.clientX ?? 0;
      tGrip = grip.contains(e.target as Node) && !(e.target as HTMLElement).closest("button, a, input");
      pulling = false;
    };
    const onTouchMove = (e: TouchEvent) => {
      const y = e.touches[0]?.clientY ?? 0;
      const dy = y - tStart;
      const dx = (e.touches[0]?.clientX ?? 0) - tStartX;
      // A sideways gesture on a trip row is its swipe-to-repeat; leave it alone.
      if (!pulling && !tGrip && Math.abs(dx) > Math.abs(dy) && (e.target as HTMLElement).closest("[data-swipe-row]")) return;
      const atTop = !scroller || scroller.scrollTop <= 1;
      const open = expandedRefState.current;
      if (tGrip || (!open && dy < -10) || (open && atTop && dy > 10)) {
        if (!pulling) {
          pulling = true;
          begin(tStart);
        }
        move(y);
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (!pulling) {
        if (tGrip) {
          begin(tStart);
          end(tStart, true);
        }
        return;
      }
      pulling = false;
      end(e.changedTouches[0]?.clientY ?? tStart, false);
    };
    const onWheel = (e: WheelEvent) => {
      const atTop = !scroller || scroller.scrollTop <= 1;
      const open = expandedRefState.current;
      if (!open && e.deltaY > 5) {
        e.preventDefault();
        setExpanded(true);
      } else if (open && atTop && e.deltaY < -5) {
        e.preventDefault();
        setExpanded(false);
      }
    };
    const onScroll = () => {
      if (!expandedRefState.current && scroller && scroller.scrollTop > 4) setExpanded(true);
    };
    // Tabbing to a row below the fold: open the sheet so the row is visible.
    // Only for keyboard focus (:focus-visible), not a tap that focuses a row.
    const onFocusIn = (e: FocusEvent) => {
      const el = e.target as HTMLElement;
      if (!expandedRefState.current && el.matches?.(":focus-visible")) setExpanded(true);
    };
    // The frame clips a translated sheet; focusing into it can scroll the
    // frame itself, which would shift every layer. Keep it pinned.
    const root = rootRef.current;
    const pin = () => {
      if (root && (root.scrollTop || root.scrollLeft)) {
        root.scrollTop = 0;
        root.scrollLeft = 0;
      }
    };

    grip.addEventListener("pointerdown", onPointerDown);
    drawer.addEventListener("touchstart", onTouchStart, { passive: true });
    drawer.addEventListener("touchmove", onTouchMove, { passive: true });
    drawer.addEventListener("touchend", onTouchEnd, { passive: true });
    drawer.addEventListener("wheel", onWheel, { passive: false });
    scroller?.addEventListener("scroll", onScroll, { passive: true });
    scroller?.addEventListener("focusin", onFocusIn);
    root?.addEventListener("scroll", pin, { passive: true });
    return () => {
      scroller?.removeEventListener("focusin", onFocusIn);
      root?.removeEventListener("scroll", pin);
      grip.removeEventListener("pointerdown", onPointerDown);
      drawer.removeEventListener("touchstart", onTouchStart);
      drawer.removeEventListener("touchmove", onTouchMove);
      drawer.removeEventListener("touchend", onTouchEnd);
      drawer.removeEventListener("wheel", onWheel);
      scroller?.removeEventListener("scroll", onScroll);
    };
  }, [apply, setExpanded]);

  const ctx = React.useMemo(() => ({ expanded, setExpanded }), [expanded, setExpanded]);

  return (
    <Ctx.Provider value={ctx}>
      <div ref={rootRef} className="pt-enter relative flex-1 overflow-hidden">
        <div ref={restingRef} className="absolute inset-x-0 top-0 z-20 flex items-center justify-between px-5 pb-2 pt-4">
          {resting}
        </div>

        <div
          ref={expandedRef}
          aria-hidden={!expanded}
          style={{ opacity: 0, pointerEvents: "none", transform: "translate3d(0,10px,0)" }}
          className="absolute inset-x-0 top-0 z-30 flex h-16 items-center justify-between gap-2 bg-[var(--pt-card)]/95 px-4 backdrop-blur-md"
        >
          {expandedBar}
        </div>

        <div ref={heroRef} className="relative z-10 pt-16">
          {hero}
        </div>

        <section
          ref={drawerRef}
          aria-label="List"
          style={{ transform: "translate3d(0,420px,0)", willChange: "transform, border-radius" }}
          className="absolute inset-x-0 bottom-0 top-0 z-[25] flex flex-col rounded-t-[26px] bg-[var(--pt-card)] shadow-[0_-10px_35px_rgba(15,23,42,0.10)]"
        >
          <div ref={gripRef} className="shrink-0 cursor-grab select-none px-5 pb-3 pt-2.5 active:cursor-grabbing">
            <button
              type="button"
              aria-label={expanded ? "Collapse list" : "Expand list"}
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
              className="mx-auto mb-3 block h-1.5 w-10 rounded-full bg-slate-200 ptdark:bg-white/15"
            />
            {handle}
          </div>
          <div ref={scrollRef} className="flex-1 divide-y divide-[var(--pt-line)] overflow-y-auto scrollbar-none px-5 pb-6">
            {children}
          </div>
        </section>
      </div>
    </Ctx.Provider>
  );
}
