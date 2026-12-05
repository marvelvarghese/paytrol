import * as React from "react";

/** Placeholder rows shaped like the list rows, shown until data arrives. */
export function SkeletonRows({ rows = 4, avatar = true, label = "Loading" }: { rows?: number; avatar?: boolean; label?: string }) {
  return (
    <div role="status" aria-label={label} className="divide-y divide-[var(--pt-line)]">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 py-3.5" style={{ opacity: 1 - i * 0.16 }}>
          {avatar && <span className="pt-skel h-10 w-10 shrink-0 rounded-full" />}
          <span className="min-w-0 flex-1 space-y-2">
            <span className="pt-skel block h-3.5 w-2/5 rounded-md" />
            <span className="pt-skel block h-3 w-3/5 rounded-md" />
          </span>
          <span className="space-y-2">
            <span className="pt-skel block h-3.5 w-14 rounded-md" />
            <span className="pt-skel ml-auto block h-3 w-10 rounded-md" />
          </span>
        </div>
      ))}
    </div>
  );
}

/** A block placeholder, e.g. for a total or a card. */
export function SkeletonBlock({ className = "" }: { className?: string }) {
  return <span aria-hidden="true" className={`pt-skel block rounded-lg ${className}`} />;
}
