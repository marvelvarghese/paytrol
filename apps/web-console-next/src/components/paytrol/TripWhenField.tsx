"use client";

import * as React from "react";
import { Calendar, Check } from "lucide-react";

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

const CHIP =
  "relative inline-flex h-8 shrink-0 items-center gap-1 rounded-full border px-3 text-xs font-medium transition active:scale-[0.98]";
const ON = "border-[var(--pt-ink)] bg-[var(--pt-soft)] text-[var(--pt-ink)]";
const OFF = "border-[var(--pt-line)] bg-[var(--pt-soft)] text-[var(--pt-ink)] hover:border-[var(--pt-line)]";

export function TripWhenField({ value, onChange }: TripWhenFieldProps) {
  const labelId = React.useId();
  const now = new Date();
  const today = toDayString(now);
  const yesterday = toDayString(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const isToday = !value || value === today;
  const isYesterday = value === yesterday;
  const isOther = !isToday && !isYesterday;

  return (
    <div className="space-y-2 rounded-2xl bg-[var(--pt-card)] p-3 shadow-sm">
      <p id={labelId} className="text-xs font-semibold text-[var(--pt-ink)]">
        When
      </p>
      <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby={labelId}>
        <button
          type="button"
          onClick={() => onChange("")}
          aria-pressed={isToday}
          className={`${CHIP} ${isToday ? ON : OFF}`}
        >
          {isToday && <Check className="h-3.5 w-3.5" />}
          Today
        </button>
        <button
          type="button"
          onClick={() => onChange(yesterday)}
          aria-pressed={isYesterday}
          className={`${CHIP} ${isYesterday ? ON : OFF}`}
        >
          {isYesterday && <Check className="h-3.5 w-3.5" />}
          Yesterday
        </button>
        <label className={`${CHIP} cursor-pointer ${isOther ? ON : OFF}`}>
          {isOther ? <Check className="h-3.5 w-3.5" /> : <Calendar className="h-3.5 w-3.5" />}
          {isOther
            ? parseTripDate(value).toLocaleDateString("en-IN", {
                weekday: "short",
                day: "numeric",
                month: "short",
              })
            : "Pick a date"}
          <input
            type="date"
            value={isOther ? value : ""}
            max={today}
            min="2000-01-01"
            onChange={(e) => onChange(e.target.value === today ? "" : e.target.value)}
            aria-label="Pick the day of the trip"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </label>
      </div>
    </div>
  );
}
