"use client";

import * as React from "react";

const PALETTES = [
  "bg-emerald-100 text-emerald-800 border-emerald-200/80",
  "bg-sky-100 text-sky-800 border-sky-200/80",
  "bg-amber-100 text-amber-800 border-amber-200/80",
  "bg-violet-100 text-violet-800 border-violet-200/80",
  "bg-rose-100 text-rose-800 border-rose-200/80",
  "bg-teal-100 text-teal-800 border-teal-200/80",
  "bg-indigo-100 text-indigo-800 border-indigo-200/80",
  "bg-orange-100 text-orange-800 border-orange-200/80",
] as const;

function hashString(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = (h * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

interface AvatarProps {
  name: string;
  seed?: string;
  src?: string | null;
  size?: "xs" | "sm" | "md" | "lg";
  highlight?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps["size"]>, string> = {
  xs: "h-5 w-5 text-[9px]",
  sm: "h-7 w-7 text-[11px]",
  md: "h-9 w-9 text-xs",
  lg: "h-12 w-12 text-sm",
};

export function Avatar({ name, seed, src, size = "sm", highlight = false, className = "" }: AvatarProps) {
  const [imgErr, setImgErr] = React.useState(false);

  if (src && !imgErr) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt={name}
        onError={() => setImgErr(true)}
        className={`inline-block shrink-0 rounded-full object-cover border ${
          highlight ? "border-[var(--pt-ink)] ring-1 ring-[var(--pt-ink)]" : "border-[var(--pt-line)]"
        } ${SIZE_CLASSES[size]} ${className}`}
      />
    );
  }

  const palette = highlight
    ? "bg-[var(--pt-p)] text-[var(--pt-onp)] border-[var(--pt-ink)]"
    : PALETTES[hashString(seed || name || "rider") % PALETTES.length];
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full border font-bold tracking-tight select-none ${SIZE_CLASSES[size]} ${palette} ${className}`}
    >
      {getInitials(name)}
    </span>
  );
}
