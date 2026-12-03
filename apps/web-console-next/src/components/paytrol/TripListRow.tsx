"use client";

import { History } from "lucide-react";
import type { PaytrolTrip } from "@saas/contracts/paytrol";
import { shortWhen } from "@/lib/paytrol-people";
import { Avatar } from "./Avatar";
import { money } from "./Money";
import { SwipeRow } from "./SwipeRow";

interface TripListRowProps {
  trip: PaytrolTrip;
  mySub: string | null;
  currency: string;
  index?: number;
  /** Trips tab style: km and date under the name, total on the right. */
  showKm?: boolean;
  flash?: boolean;
  onOpen?: () => void;
  onRepeat?: () => void;
}

/** One trip in a list: rider faces, name, who paid, amount. Swipe left to repeat. */
export function TripListRow({ trip, mySub, currency, index = 0, showKm = false, flash, onOpen, onRepeat }: TripListRowProps) {
  const isPayer = Boolean(mySub) && trip.creatorSub === mySub;
  const mine = trip.participants.find((p) => p.sub === mySub)?.shareAmount ?? 0;
  const riders = trip.participants;
  const others = riders.filter((p) => p.sub !== mySub);
  const names =
    others
      .slice(0, 3)
      .map((p) => p.displayName.split(" ")[0])
      .join(", ") + (others.length > 3 ? ` +${others.length - 3}` : "");
  const when = shortWhen(trip);
  const title = trip.name || `${trip.distanceKm} km trip`;

  return (
    <SwipeRow index={index} flash={flash} onOpen={onOpen} onRepeat={onRepeat}>
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex shrink-0 items-center -space-x-2">
          {riders.slice(0, 3).map((p) => (
            <Avatar key={p.sub} name={p.displayName} seed={p.sub} size="sm" highlight={p.sub === mySub} className="ring-2 ring-[var(--pt-card)]" />
          ))}
        </div>
        <div className="min-w-0">
          <p className="truncate text-[15px] font-semibold text-[var(--pt-ink)]">{title}</p>
          <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-[var(--pt-mut)]">
            {showKm ? (
              <>
                <History className="h-3 w-3 shrink-0 text-[var(--pt-faint)]" />
                {trip.distanceKm} km · {when}
              </>
            ) : (
              `${when} · ${isPayer ? names || "Just you" : `by ${trip.creatorName.split(" ")[0]}`}`
            )}
          </p>
        </div>
      </div>
      <div className="shrink-0 text-right">
        <p className="pt-display text-[15px] font-bold tabular-nums text-[var(--pt-ink)]">
          {money(isPayer || showKm ? trip.totalCost : mine, currency)}
        </p>
        <p className={`text-[11px] font-semibold ${isPayer ? "text-[var(--pt-pos)]" : "text-[var(--pt-neg)]"}`}>
          {isPayer ? "You paid" : showKm ? `Your share ${money(mine, currency, true)}` : "Your share"}
        </p>
      </div>
    </SwipeRow>
  );
}
