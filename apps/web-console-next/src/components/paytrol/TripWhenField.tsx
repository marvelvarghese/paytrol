"use client";

import * as React from "react";
import { Calendar } from "lucide-react";

function toDayString(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseTripDate(value: string): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split("-").map(Number);
    return new Date(y ?? 2026, (m ?? 1) - 1, d ?? 1, 12);
  }
  return new Date(value);
}

interface TripWhenFieldProps {
  /** "" for today, or "YYYY-MM-DD" for an earlier day. */
  value: string;
  onChange: (value: string) => void;
}

/**
 * Compact "when" control that sits at the end of the trip-name row:
 * shows Today / Yesterday / a date; tap to choose Today, Yesterday or any
 * earlier day.
 */
export function TripWhenField({ value, onChange }: TripWhenFieldProps) {
  const dateRef = React.useRef<HTMLInputElement>(null);
  /** Browsers without showPicker(): show the date input itself over the label. */
  const [fallback, setFallback] = React.useState(false);
  const now = new Date();
  const today = toDayString(now);
  const yesterday = toDayString(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const isToday = !value || value === today;
  const isYesterday = value === yesterday;
  const label = isToday
    ? "Today"
    : isYesterday
      ? "Yesterday"
      : parseTripDate(value).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  const choice = isToday ? "today" : isYesterday ? "yesterday" : "custom";

  const openPicker = () => {
    const el = dateRef.current;
    if (!el) return;
    if (typeof el.showPicker === "function") {
      try {
        el.showPicker();
        return;
      } catch {
        /* not allowed here; fall back below */
      }
    }
    setFallback(true);
    requestAnimationFrame(() => {
      el.focus();
      el.click();
    });
  };

  return (
    <span className="relative flex shrink-0 items-center gap-1 text-xs font-medium text-[var(--pt-mut)]">
      <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
      <span aria-hidden="true">{label}</span>
      <select
        value={choice}
        aria-label={`Trip day: ${label}`}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "today") onChange("");
          else if (v === "yesterday") onChange(yesterday);
          else if (v === "pick") openPicker();
        }}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      >
        <option value="today">Today</option>
        <option value="yesterday">Yesterday</option>
        {choice === "custom" && <option value="custom">{label}</option>}
        {/* Never the selected value, so choosing it always fires onChange. */}
        <option value="pick">Pick a day…</option>
      </select>
      <input
        ref={dateRef}
        type="date"
        tabIndex={fallback ? 0 : -1}
        aria-hidden={fallback ? undefined : true}
        aria-label="Trip day"
        value={!isToday && !isYesterday ? value : ""}
        max={today}
        min="2000-01-01"
        onChange={(e) => {
          onChange(e.target.value === today ? "" : e.target.value);
          if (e.target.value) setFallback(false);
        }}
        onBlur={() => setFallback(false)}
        className={
          fallback
            ? "absolute right-0 top-1/2 z-10 w-36 -translate-y-1/2 rounded-lg bg-[var(--pt-card)] px-2 py-1 text-xs text-[var(--pt-ink)] shadow"
            : "pointer-events-none absolute bottom-0 right-0 h-px w-px opacity-0"
        }
      />
    </span>
  );
}
