"use client";

import * as React from "react";

// Solid initials colours from the Paytrol native redesign.
const PALETTES = [
  "bg-[#DF8F5F] text-white border-transparent",
  "bg-[#6482A6] text-white border-transparent",
  "bg-[#949CA6] text-white border-transparent",
  "bg-[#A17E55] text-white border-transparent",
  "bg-[#8E7AB5] text-white border-transparent",
  "bg-[#3F8F86] text-white border-transparent",
  "bg-[#C2697A] text-white border-transparent",
  "bg-[#5E8C6A] text-white border-transparent",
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
  xs: "h-6 w-6 text-[9px]",
  sm: "h-8 w-8 text-[11px]",
  md: "h-10 w-10 text-sm",
  lg: "h-11 w-11 text-sm",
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
    ? "bg-[var(--pt-chip)] text-white border-transparent"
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
