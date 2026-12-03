"use client";

import * as React from "react";
import { Pencil, Repeat2, X } from "lucide-react";
import type { PaytrolTrip } from "@saas/contracts/paytrol";
import { shortWhen } from "@/lib/paytrol-people";
import { AuthPhoto } from "./AuthPhoto";
import { Avatar } from "./Avatar";
import { money } from "./Money";
import { Sheet } from "./Sheet";

interface TripDetailSheetProps {
  trip: PaytrolTrip | null;
  open: boolean;
  onClose: () => void;
  mySub: string | null;
  currency: string;
  onEdit: (t: PaytrolTrip) => void;
  onRepeat: (t: PaytrolTrip) => void;
  onDelete: (t: PaytrolTrip) => void | Promise<void>;
}

/** Trip detail bottom sheet: totals, who paid, each rider's share, photo proof. */
export function TripDetailSheet({ trip, open, onClose, mySub, currency, onEdit, onRepeat, onDelete }: TripDetailSheetProps) {
  const [deleting, setDeleting] = React.useState(false);
  // Keep the last trip on screen while the sheet slides away.
  const [shown, setShown] = React.useState<PaytrolTrip | null>(trip);
  React.useEffect(() => {
    if (trip) setShown(trip);
  }, [trip]);

  const t = trip ?? shown;
  if (!t) return null;

  const title = t.name || `${t.distanceKm} km trip`;
  const payer = t.creatorSub === mySub ? "You" : t.creatorName.split(" ")[0] || t.creatorName;
  const fuelLabel = t.fuelUsedLiters > 0 ? `${t.fuelUsedLiters.toFixed(2)} L` : null;

  const header = (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <span className="text-xs font-semibold text-[var(--pt-pos)]">
          {shortWhen(t)}
          {t.splitecoGroupName ? ` · ${t.splitecoGroupName}` : " · Direct split"}
        </span>
        <h2 className="pt-display truncate text-lg font-bold text-[var(--pt-ink)]">{title}</h2>
      </div>
      <button type="button" onClick={onClose} aria-label="Close" className="pt-rb pt-tint">
        <X className="h-4 w-4" />
      </button>
    </div>
  );

  return (
    <Sheet open={open && Boolean(trip)} onClose={onClose} title={title} header={header}>
      <div className="grid grid-cols-3 gap-2 rounded-xl bg-[var(--pt-soft)] p-3 text-center">
        <div>
          <span className="block text-[10px] text-[var(--pt-mut)]">Total</span>
          <span className="text-sm font-bold tabular-nums text-[var(--pt-ink)]">{money(t.totalCost, currency)}</span>
        </div>
        <div>
          <span className="block text-[10px] text-[var(--pt-mut)]">Distance</span>
          <span className="text-sm font-bold tabular-nums text-[var(--pt-ink)]">{t.distanceKm} km</span>
        </div>
        <div>
          <span className="block text-[10px] text-[var(--pt-mut)]">Paid by</span>
          <span className="truncate text-sm font-bold text-[var(--pt-ink)]">{payer}</span>
        </div>
      </div>

      <p className="text-[11px] tabular-nums text-[var(--pt-mut)]">
        {t.avgMileageKmpl} km/L · {money(t.fuelPricePerLiter, currency)}/L{fuelLabel ? ` · ${fuelLabel} used` : ""}
        {t.splitMode !== "equal" ? ` · split ${t.splitMode === "distance" ? "by km" : "by %"}` : ""}
      </p>

      <div className="divide-y divide-[var(--pt-line)]">
        {t.participants.map((p, i) => (
          <div key={p.sub} style={{ "--i": i } as React.CSSProperties} className="pt-stagger flex items-center justify-between py-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <Avatar name={p.displayName} seed={p.sub} size="sm" highlight={p.sub === mySub} />
              <span className="truncate text-xs font-semibold text-[var(--pt-ink)]">
                {p.sub === mySub ? "You" : p.displayName}
              </span>
              {p.customKm != null && t.splitMode === "distance" && (
                <span className="text-[10px] tabular-nums text-[var(--pt-faint)]">{p.customKm} km</span>
              )}
            </div>
            <span className="text-xs font-bold tabular-nums text-[var(--pt-ink)]">{money(p.shareAmount, currency)}</span>
          </div>
        ))}
      </div>

      {t.photoUrl && (
        <div className="overflow-hidden rounded-xl bg-black">
          <AuthPhoto src={t.photoUrl} alt="Dashboard photo proof" className="max-h-56 w-full object-contain" />
        </div>
      )}

      {t.changedInSpliteco && (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-800 ptdark:bg-amber-500/15 ptdark:text-amber-200">
          This expense was changed in SplitEco.
        </p>
      )}

      <div className="flex gap-2.5">
        <button
          type="button"
          disabled={deleting}
          onClick={async () => {
            if (!window.confirm(`Delete "${title}"? This also removes it from SplitEco.`)) return;
            setDeleting(true);
            try {
              await onDelete(t);
            } finally {
              setDeleting(false);
            }
          }}
          className="pt-press rounded-xl bg-rose-50 px-4 py-3.5 text-sm font-semibold text-rose-700 disabled:opacity-60 ptdark:bg-rose-500/15 ptdark:text-rose-400"
        >
          {deleting ? "Deleting…" : "Delete"}
        </button>
        <button
          type="button"
          onClick={() => onRepeat(t)}
          className="pt-press flex items-center gap-1.5 rounded-xl bg-emerald-50 px-4 py-3.5 text-sm font-semibold text-emerald-700 ptdark:bg-emerald-500/15 ptdark:text-emerald-400"
        >
          <Repeat2 className="h-4 w-4" /> Repeat
        </button>
        <button
          type="button"
          onClick={() => onEdit(t)}
          aria-label="Edit trip"
          className="pt-press flex w-12 shrink-0 items-center justify-center rounded-xl bg-[var(--pt-soft)] text-[var(--pt-ink)]"
        >
          <Pencil className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onClose}
          className="pt-press flex-1 rounded-xl bg-[var(--pt-p)] py-3.5 text-sm font-semibold text-[var(--pt-onp)]"
        >
          Done
        </button>
      </div>
    </Sheet>
  );
}
