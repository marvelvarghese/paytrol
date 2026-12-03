"use client";

import * as React from "react";
import { Check, X } from "lucide-react";

const TRIP_NAME_MAX_LENGTH = 60;
const TRIP_NAME_SUGGESTIONS = 6;
const FALLBACK_TRIP_NAMES = ["Office commute", "Airport drop", "Weekend ride", "Dinner run", "Highway trip"];

function collapseSpaces(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function cleanName(value: unknown): string {
  if (typeof value !== "string") return "";
  return collapseSpaces(value).slice(0, TRIP_NAME_MAX_LENGTH).trim();
}

function sameTripName(a: string, b: string): boolean {
  return cleanName(a).toLocaleLowerCase() === cleanName(b).toLocaleLowerCase();
}

export function rankTripNames(trips: Array<{ name?: string | null }>): string[] {
  const counts = new Map<string, { name: string; count: number; order: number }>();
  trips.forEach((trip, order) => {
    const name = cleanName(trip.name);
    if (!name) return;
    const key = name.toLocaleLowerCase();
    const entry = counts.get(key);
    if (entry) entry.count += 1;
    else counts.set(key, { name, count: 1, order });
  });
  const ranked = [...counts.values()]
    .sort((a, b) => b.count - a.count || a.order - b.order)
    .map((entry) => entry.name);

  for (const preset of FALLBACK_TRIP_NAMES) {
    if (ranked.length >= TRIP_NAME_SUGGESTIONS) break;
    if (!ranked.some((r) => sameTripName(r, preset))) {
      ranked.push(preset);
    }
  }
  return ranked;
}

function suggestTripNames(ranked: string[], typed: string, limit = TRIP_NAME_SUGGESTIONS): string[] {
  const text = collapseSpaces(typed).toLocaleLowerCase();
  if (!text) return ranked.slice(0, limit);
  return ranked
    .filter((name) => {
      const lower = name.toLocaleLowerCase();
      if (lower === text) return false;
      return lower.startsWith(text) || lower.split(" ").some((word) => word.startsWith(text));
    })
    .slice(0, limit);
}

interface TripNameFieldProps {
  value: string;
  onChange: (name: string) => void;
  names: string[];
}

export function TripNameField({ value, onChange, names }: TripNameFieldProps) {
  const inputId = React.useId();
  const chosen = value.trim() ? names.find((name) => sameTripName(name, value)) : undefined;
  let suggestions = chosen ? suggestTripNames(names, "") : suggestTripNames(names, value);
  if (chosen && !suggestions.includes(chosen)) {
    suggestions = [...suggestions.slice(0, TRIP_NAME_SUGGESTIONS - 1), chosen];
  }

  return (
    <div className="space-y-2 rounded-2xl bg-[var(--pt-card)] p-3 shadow-sm">
      <label htmlFor={inputId} className="block text-xs font-semibold text-[var(--pt-ink)]">
        Trip name <span className="font-normal text-[var(--pt-mut)]">(optional)</span>
      </label>
      <div className="relative">
        <input
          id={inputId}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          maxLength={TRIP_NAME_MAX_LENGTH}
          placeholder={names.length > 0 ? "Type or pick one below" : "e.g. Office commute"}
          autoComplete="off"
          autoCapitalize="sentences"
          enterKeyHint="done"
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
          className="h-10 w-full rounded-xl border border-[var(--pt-line)] bg-[var(--pt-soft)] pl-3 pr-9 text-sm text-[var(--pt-ink)] outline-none focus:border-[var(--pt-ink)]"
        />
        {value && (
          <button
            type="button"
            onClick={() => onChange("")}
            aria-label="Clear trip name"
            className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-[var(--pt-mut)] hover:text-[var(--pt-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      {suggestions.length > 0 && (
        <div
          className="-mx-3 flex gap-1.5 overflow-x-auto px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          role="group"
          aria-label="Trip name suggestions"
        >
          {suggestions.map((name) => {
            const selected = name === chosen;
            return (
              <button
                type="button"
                key={name}
                onClick={() => onChange(selected ? "" : name)}
                aria-pressed={selected}
                className={`inline-flex h-8 max-w-[14rem] shrink-0 items-center gap-1 rounded-full border px-3 text-xs font-medium transition active:scale-[0.98] ${
                  selected
                    ? "border-[var(--pt-ink)] bg-[var(--pt-soft)] text-[var(--pt-ink)]"
                    : "border-[var(--pt-line)] bg-[var(--pt-soft)] text-[var(--pt-ink)] hover:border-[var(--pt-line)]"
                }`}
              >
                {selected && <Check className="h-3.5 w-3.5 shrink-0" />}
                <span className="truncate">{name}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
