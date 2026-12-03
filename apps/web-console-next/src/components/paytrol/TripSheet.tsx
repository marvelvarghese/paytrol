"use client";

import * as React from "react";
import { AlertTriangle, Check, ChevronDown, ChevronUp, Gauge, Plus, Users, X } from "lucide-react";
import type {
  PaytrolExtractionResult,
  PaytrolGroup,
  PaytrolProfile,
  PaytrolTrip,
  SplitMode,
} from "@saas/contracts/paytrol";
import { createPaytrolApi, currencySymbol, formatMoney } from "@/lib/paytrol-api";
import { useSession } from "@/lib/session";
import { rankTripNames, TripNameField } from "./TripNameField";
import { TripWhenField } from "./TripWhenField";

interface TripSheetProps {
  open: boolean;
  onClose: () => void;
  profile: PaytrolProfile | null;
  groups: PaytrolGroup[];
  trips?: PaytrolTrip[];
  onGroupsChanged: () => void;
  onSaved: (trip: PaytrolTrip) => void;
  extraction?: PaytrolExtractionResult | null;
  localPreviewUrl?: string | null;
  editingTrip?: PaytrolTrip | null;
}

interface PersonOption {
  sub: string;
  displayName: string;
  email: string | null;
  recentOrder: number; // lower = more recent, Infinity = never ridden with yet
}

function roundPaiseShares(totalCost: number, weights: number[]): number[] {
  const n = weights.length;
  if (n === 0 || totalCost <= 0) return weights.map(() => 0);
  const weightSum = weights.reduce((a, b) => a + b, 0);
  if (weightSum <= 0) return weights.map(() => 0);

  const totalPaise = Math.round(totalCost * 100);
  const exact = weights.map((w) => (totalPaise * w) / weightSum);
  const floors = exact.map((e) => Math.floor(e));
  let remainder = totalPaise - floors.reduce((a, b) => a + b, 0);
  const order = exact
    .map((e, i) => ({ i, frac: e - (floors[i] ?? 0) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; k < remainder; k++) {
    const idx = order[k % order.length]?.i;
    if (idx !== undefined) floors[idx] = (floors[idx] ?? 0) + 1;
  }
  return floors.map((p) => p / 100);
}

/** Find the smallest SplitEco group whose members contain every sub in `selectedSubs`. */
function findSmallestContainingGroup(groups: PaytrolGroup[], selectedSubs: string[]): PaytrolGroup | null {
  if (selectedSubs.length === 0) return null;
  let best: PaytrolGroup | null = null;
  for (const g of groups) {
    const memberSet = new Set(g.members.map((m) => m.userId));
    const containsAll = selectedSubs.every((s) => memberSet.has(s));
    if (!containsAll) continue;
    if (!best || g.members.length < best.members.length) {
      best = g;
    }
  }
  return best;
}

export function TripSheet({
  open,
  onClose,
  profile,
  groups,
  trips = [],
  onGroupsChanged,
  onSaved,
  extraction,
  localPreviewUrl,
  editingTrip,
}: TripSheetProps) {
  const { target, token } = useSession();
  const api = React.useMemo(() => createPaytrolApi(target.url, token), [target.url, token]);

  const [distanceKm, setDistanceKm] = React.useState("");
  const [avgMileageKmpl, setAvgMileageKmpl] = React.useState("");
  const [fuelPrice, setFuelPrice] = React.useState("");
  const [tripName, setTripName] = React.useState("");
  const [tripDate, setTripDate] = React.useState("");
  const [selectedReadingKey, setSelectedReadingKey] = React.useState<string | null>(null);

  const [selectedSubs, setSelectedSubs] = React.useState<string[]>([]);
  const [groupId, setGroupId] = React.useState<string | null>(null);
  const [groupOverride, setGroupOverride] = React.useState<"auto" | "manual" | "none">("auto");
  const [peopleSearch, setPeopleSearch] = React.useState("");

  const [splitMode, setSplitMode] = React.useState<SplitMode>("equal");
  const [customPct, setCustomPct] = React.useState<Record<string, string>>({});
  const [customKm, setCustomKm] = React.useState<Record<string, string>>({});
  const [photoExpanded, setPhotoExpanded] = React.useState(false);

  const [addingRider, setAddingRider] = React.useState(false);
  const [newRiderName, setNewRiderName] = React.useState("");
  const [newRiderEmail, setNewRiderEmail] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const mySub = profile?.splitecoSub ?? null;

  // Build deduplicated people list ordered by most recently ridden with first, then SplitEco group members.
  const allPeople = React.useMemo<PersonOption[]>(() => {
    const map = new Map<string, PersonOption>();
    let recencyIndex = 0;

    for (const trip of trips) {
      for (const p of trip.participants) {
        if (!map.has(p.sub)) {
          map.set(p.sub, {
            sub: p.sub,
            displayName: p.displayName || p.email || "Rider",
            email: p.email ?? null,
            recentOrder: recencyIndex++,
          });
        }
      }
    }

    for (const g of groups) {
      for (const m of g.members) {
        const existing = map.get(m.userId);
        if (existing) {
          if (m.displayName && existing.displayName === "Rider") {
            existing.displayName = m.displayName;
          }
          if (!existing.email && m.email) existing.email = m.email;
        } else {
          map.set(m.userId, {
            sub: m.userId,
            displayName: m.displayName || m.email || "Rider",
            email: m.email ?? null,
            recentOrder: Number.POSITIVE_INFINITY,
          });
        }
      }
    }

    if (mySub && !map.has(mySub)) {
      map.set(mySub, {
        sub: mySub,
        displayName: profile?.displayName || "You",
        email: null,
        recentOrder: -1,
      });
    }

    return [...map.values()].sort(
      (a, b) => a.recentOrder - b.recentOrder || a.displayName.localeCompare(b.displayName),
    );
  }, [trips, groups, mySub, profile?.displayName]);

  const peopleBySub = React.useMemo(() => {
    const m = new Map<string, PersonOption>();
    for (const p of allPeople) m.set(p.sub, p);
    return m;
  }, [allPeople]);

  const otherPeople = React.useMemo(
    () => allPeople.filter((p) => p.sub !== mySub),
    [allPeople, mySub],
  );

  const rankedTripNames = React.useMemo(() => rankTripNames(trips), [trips]);

  // Initialize form state when sheet opens.
  React.useEffect(() => {
    if (!open) return;
    setError(null);
    setAddingRider(false);
    setPhotoExpanded(false);
    setPeopleSearch("");

    if (editingTrip) {
      setDistanceKm(String(editingTrip.distanceKm));
      setAvgMileageKmpl(String(editingTrip.avgMileageKmpl));
      setFuelPrice(String(editingTrip.fuelPricePerLiter));
      setTripName(editingTrip.name ?? "");
      setTripDate(editingTrip.tripDate ?? "");
      setGroupId(editingTrip.splitecoGroupId || null);
      setGroupOverride("manual");
      setSplitMode(editingTrip.splitMode);
      setSelectedSubs(editingTrip.participants.map((p) => p.sub));
      const pctMap: Record<string, string> = {};
      const kmMap: Record<string, string> = {};
      for (const p of editingTrip.participants) {
        if (p.customPercentage !== null && p.customPercentage !== undefined) {
          pctMap[p.sub] = String(p.customPercentage);
        }
        if (p.customKm !== null && p.customKm !== undefined) {
          kmMap[p.sub] = String(p.customKm);
        }
      }
      setCustomPct(pctMap);
      setCustomKm(kmMap);
      setSelectedReadingKey(null);
      return;
    }

    const detected = extraction?.detectedTrips ?? [];
    if (detected.length > 0 && detected[0]) {
      setDistanceKm(String(detected[0].distanceKm));
      setSelectedReadingKey(`trip-0`);
    } else {
      setDistanceKm(extraction && extraction.distanceKm > 0 ? String(extraction.distanceKm) : "");
      setSelectedReadingKey(null);
    }

    setAvgMileageKmpl(extraction && extraction.avgMileageKmpl > 0 ? String(extraction.avgMileageKmpl) : "");
    setFuelPrice(profile && profile.lastFuelPrice > 0 ? String(profile.lastFuelPrice) : "105");
    setTripName("");
    setTripDate("");
    setSplitMode("equal");
    setCustomPct({});
    setCustomKm({});
    setGroupOverride("auto");

    // Default selection: include "me" (plus recent riders from the most recent trip if any, otherwise just me)
    if (mySub) {
      setSelectedSubs([mySub]);
    } else if (groups[0]?.members[0]) {
      setSelectedSubs([groups[0].members[0].userId]);
    } else {
      setSelectedSubs([]);
    }
  }, [open, editingTrip, extraction, profile, mySub, groups]);

  // Smart smallest-group auto-selection whenever selectedSubs changes (unless user manually overrode or unselected).
  React.useEffect(() => {
    if (!open || editingTrip) return;
    if (groupOverride !== "auto") return;
    const best = findSmallestContainingGroup(groups, selectedSubs);
    setGroupId(best ? best.id : null);
  }, [open, editingTrip, groupOverride, groups, selectedSubs]);

  const activeGroup = React.useMemo(
    () => (groupId ? groups.find((g) => g.id === groupId) ?? null : null),
    [groups, groupId],
  );

  // When switching to Custom km mode, pre-fill blank riders with the trip distance.
  const handleSelectSplitMode = (mode: SplitMode) => {
    setSplitMode(mode);
    if (mode === "distance") {
      setCustomKm((prev) => {
        const next = { ...prev };
        for (const sub of selectedSubs) {
          if (!next[sub] && distanceKm) next[sub] = distanceKm;
        }
        return next;
      });
    } else if (mode === "custom" && selectedSubs.length > 0) {
      setCustomPct((prev) => {
        const hasAny = selectedSubs.some((s) => prev[s] && Number(prev[s]) > 0);
        if (hasAny) return prev;
        const even = Math.floor((100 / selectedSubs.length) * 10) / 10;
        const next = { ...prev };
        selectedSubs.forEach((s, idx) => {
          next[s] =
            idx === 0
              ? String(Math.round((100 - even * (selectedSubs.length - 1)) * 10) / 10)
              : String(even);
        });
        return next;
      });
    }
  };

  if (!open) return null;

  const dist = Number(distanceKm) || 0;
  const mil = Number(avgMileageKmpl) || 0;
  const price = Number(fuelPrice) || 0;
  const fuelUsedLiters = dist > 0 && mil > 0 ? Math.round((dist / mil) * 1000) / 1000 : 0;
  const totalCost = Math.round(fuelUsedLiters * price * 100) / 100;
  const currency = profile?.currency || "INR";
  const sym = currencySymbol(currency);

  // Live computed share per selected rider
  const liveSharesBySub: Record<string, number> = {};
  if (selectedSubs.length > 0 && totalCost > 0) {
    let weights: number[];
    if (splitMode === "custom") {
      weights = selectedSubs.map((s) => Math.max(0, Number(customPct[s]) || 0));
    } else if (splitMode === "distance") {
      weights = selectedSubs.map((s) => Math.max(0, Number(customKm[s]) || 0));
    } else {
      weights = selectedSubs.map(() => 1);
    }
    const computed = roundPaiseShares(totalCost, weights);
    selectedSubs.forEach((s, i) => {
      liveSharesBySub[s] = computed[i] ?? 0;
    });
  }

  const previewUrl = localPreviewUrl || extraction?.photoUrl || editingTrip?.photoUrl || null;
  const lowConfidence =
    !editingTrip &&
    extraction &&
    (extraction.manualFallback ||
      extraction.confidenceDistance === "low" ||
      extraction.confidenceMileage === "low");

  const detectedTrips = !editingTrip ? extraction?.detectedTrips ?? [] : [];
  const odometerKm = !editingTrip ? extraction?.odometerKm ?? null : null;

  const toggleSub = (sub: string) => {
    setSelectedSubs((prev) => {
      const exists = prev.includes(sub);
      const next = exists ? prev.filter((s) => s !== sub) : [...prev, sub];
      if (!exists && splitMode === "distance" && distanceKm) {
        setCustomKm((kmPrev) => (kmPrev[sub] ? kmPrev : { ...kmPrev, [sub]: distanceKm }));
      }
      return next;
    });
    // Re-enable auto smallest-group matching when the user changes riders (unless they explicitly chose no-group).
    if (groupOverride === "manual") {
      setGroupOverride("auto");
    }
  };

  const handleManualGroupChange = (val: string) => {
    if (!val) {
      setGroupId(null);
      setGroupOverride("none");
    } else {
      setGroupId(val);
      setGroupOverride("manual");
      // If switching to a group manually and selected riders aren't all in it, offer all members of that group
      const targetGroup = groups.find((g) => g.id === val);
      if (targetGroup) {
        const memberIds = new Set(targetGroup.members.map((m) => m.userId));
        setSelectedSubs((prev) => {
          const kept = prev.filter((s) => memberIds.has(s));
          return kept.length > 0 ? kept : targetGroup.members.map((m) => m.userId);
        });
      }
    }
  };

  const handleAddRider = async () => {
    if (!activeGroup || (!newRiderName.trim() && !newRiderEmail.trim())) return;
    try {
      const payload: { displayName?: string; email?: string } = {};
      if (newRiderName.trim()) payload.displayName = newRiderName.trim();
      if (newRiderEmail.trim()) payload.email = newRiderEmail.trim();
      const updated = await api.addGroupMember(activeGroup.id, payload);
      setNewRiderName("");
      setNewRiderEmail("");
      setAddingRider(false);
      onGroupsChanged();
      const added = updated.members.find((m) => !selectedSubs.includes(m.userId));
      if (added) {
        setSelectedSubs((prev) => [...prev, added.userId]);
        if (splitMode === "distance" && distanceKm) {
          setCustomKm((prev) => ({ ...prev, [added.userId]: distanceKm }));
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add rider to SplitEco group.");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (dist <= 0 || mil <= 0 || price <= 0) {
      setError("Enter valid distance, mileage, and fuel price.");
      return;
    }
    if (selectedSubs.length === 0) {
      setError("Select at least one rider.");
      return;
    }

    // If a group is selected, verify every selected rider belongs to that group; otherwise switch to direct split.
    let effectiveGroupId = groupId;
    if (effectiveGroupId && activeGroup) {
      const memberSet = new Set(activeGroup.members.map((m) => m.userId));
      if (!selectedSubs.every((s) => memberSet.has(s))) {
        effectiveGroupId = null;
      }
    }

    let participantsPayload: Array<{
      sub: string;
      displayName?: string;
      customPercentage?: number | null;
      customKm?: number | null;
    }>;

    if (splitMode === "custom") {
      const pcts = selectedSubs.map((sub) => Number(customPct[sub] || 0));
      const sum = pcts.reduce((a, b) => a + b, 0);
      if (Math.abs(sum - 100) > 0.01) {
        setError(`Custom split percentages must total 100% (currently ${sum.toFixed(1)}%).`);
        return;
      }
      participantsPayload = selectedSubs.map((sub, i) => ({
        sub,
        displayName: peopleBySub.get(sub)?.displayName ?? "Rider",
        customPercentage: pcts[i] ?? 0,
      }));
    } else if (splitMode === "distance") {
      const kms = selectedSubs.map((sub) => Number(customKm[sub] || 0));
      const sum = kms.reduce((a, b) => a + b, 0);
      if (kms.some((k) => !Number.isFinite(k) || k < 0) || sum <= 0) {
        setError("Enter valid km for each rider (at least one rider > 0 km).");
        return;
      }
      participantsPayload = selectedSubs.map((sub, i) => ({
        sub,
        displayName: peopleBySub.get(sub)?.displayName ?? "Rider",
        customKm: kms[i] ?? 0,
      }));
    } else {
      participantsPayload = selectedSubs.map((sub) => ({
        sub,
        displayName: peopleBySub.get(sub)?.displayName ?? "Rider",
      }));
    }

    setSaving(true);
    try {
      const saved = editingTrip
        ? await api.updateTrip(editingTrip.id, {
            distanceKm: dist,
            avgMileageKmpl: mil,
            fuelPricePerLiter: price,
            splitMode,
            participants: participantsPayload,
            name: tripName.trim() || null,
            tripDate: tripDate || null,
          })
        : await api.createTrip({
            splitecoGroupId: effectiveGroupId,
            photoId: extraction?.photoId ?? null,
            distanceKm: dist,
            avgMileageKmpl: mil,
            fuelPricePerLiter: price,
            splitMode,
            participants: participantsPayload,
            name: tripName.trim() || null,
            tripDate: tripDate || null,
          });
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save trip to SplitEco.");
    } finally {
      setSaving(false);
    }
  };

  const filteredOtherPeople = peopleSearch.trim()
    ? otherPeople.filter((p) =>
        `${p.displayName} ${p.email ?? ""}`.toLowerCase().includes(peopleSearch.trim().toLowerCase()),
      )
    : otherPeople;

  const isMeSelected = mySub ? selectedSubs.includes(mySub) : false;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-xs">
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-[#f4f6f1] px-4 pt-4 pb-8 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-slate-900">{editingTrip ? "Edit trip" : "Verify & split fuel"}</h2>
            <p className="text-xs text-slate-500">Synced directly to SplitEco</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sheet"
            className="rounded-full bg-white p-2 text-slate-600 shadow-sm"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {previewUrl && (
          <div className="mb-3 overflow-hidden rounded-2xl bg-black">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewUrl}
              alt="Dashboard cluster preview"
              className={`w-full object-cover transition-all ${photoExpanded ? "max-h-80" : "h-28"}`}
            />
            <button
              type="button"
              onClick={() => setPhotoExpanded((v) => !v)}
              className="flex w-full items-center justify-center gap-1 bg-black/80 py-1.5 text-xs font-medium text-white"
            >
              {photoExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              {photoExpanded ? "Collapse photo" : "Expand dashboard photo"}
            </button>
          </div>
        )}

        {lowConfidence && (
          <div className="mb-3 flex items-start gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>
              {extraction?.message || "Double-check the highlighted readings — glare or blur lowered confidence."}
            </span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          {/* Detected dashboard readings switcher (From start / Trip A / ODO) */}
          {(detectedTrips.length > 0 || (odometerKm !== null && odometerKm > 0)) && (
            <div className="rounded-2xl bg-white p-3 shadow-sm space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <Gauge className="h-3.5 w-3.5 text-[#166534]" />
                <span>Detected on dashboard</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {detectedTrips.map((item, idx) => {
                  const key = `trip-${idx}`;
                  const active = selectedReadingKey === key || Number(distanceKm) === item.distanceKm;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setDistanceKm(String(item.distanceKm));
                        setSelectedReadingKey(key);
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition active:scale-[0.98] ${
                        active
                          ? "border-[#166534] bg-emerald-50 text-[#166534]"
                          : "border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300"
                      }`}
                    >
                      {active && <Check className="h-3.5 w-3.5" />}
                      <span>{item.label}</span>
                      <span className="font-bold">{item.distanceKm} km</span>
                    </button>
                  );
                })}
                {odometerKm !== null && odometerKm > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setDistanceKm(String(odometerKm));
                      setSelectedReadingKey("odo");
                    }}
                    title="Current odometer reading"
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition active:scale-[0.98] ${
                      selectedReadingKey === "odo"
                        ? "border-[#166534] bg-emerald-50 text-[#166534]"
                        : "border-slate-200 bg-slate-50 text-slate-500 hover:border-slate-300"
                    }`}
                  >
                    {selectedReadingKey === "odo" && <Check className="h-3.5 w-3.5" />}
                    <span>ODO</span>
                    <span className="font-semibold">{odometerKm.toLocaleString("en-IN")} km</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Readings */}
          <div className="grid grid-cols-3 gap-2 rounded-2xl bg-white p-3 shadow-sm">
            <label className="block">
              <span className="text-[11px] font-medium text-slate-500">Distance (km)</span>
              <input
                type="number"
                step="0.1"
                min="0.1"
                required
                value={distanceKm}
                onChange={(e) => {
                  setDistanceKm(e.target.value);
                  setSelectedReadingKey(null);
                }}
                placeholder="12.4"
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-base font-bold text-slate-900"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-medium text-slate-500">Mileage (km/L)</span>
              <input
                type="number"
                step="0.1"
                min="0.1"
                required
                value={avgMileageKmpl}
                onChange={(e) => setAvgMileageKmpl(e.target.value)}
                placeholder="14.5"
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-base font-bold text-slate-900"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-medium text-slate-500">Price ({sym}/L)</span>
              <input
                type="number"
                step="0.01"
                min="0.1"
                required
                value={fuelPrice}
                onChange={(e) => setFuelPrice(e.target.value)}
                placeholder="105"
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-base font-bold text-slate-900"
              />
            </label>
          </div>

          {/* Live formula card */}
          <div className="flex items-center justify-between rounded-2xl bg-[#166534] px-4 py-3 text-white shadow-sm">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-emerald-200">Total fuel cost</p>
              <p className="text-2xl font-bold">{formatMoney(totalCost, currency)}</p>
            </div>
            <div className="text-right text-xs text-emerald-100">
              <p>{fuelUsedLiters.toFixed(3)} L used</p>
              <p>
                {selectedSubs.length > 0
                  ? splitMode === "equal"
                    ? `${formatMoney(totalCost / selectedSubs.length, currency)} / person`
                    : `${selectedSubs.length} riders (${splitMode === "distance" ? "by km" : "custom %"})`
                  : "Pick riders"}
              </p>
            </div>
          </div>

          {/* Recent people & rider picker */}
          <div className="rounded-2xl bg-white p-3 shadow-sm space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700">Who rode with you?</span>
              {mySub && (
                <button
                  type="button"
                  onClick={() => toggleSub(mySub)}
                  aria-pressed={isMeSelected}
                  className={`inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11px] font-semibold transition ${
                    isMeSelected
                      ? "border-[#166534] bg-emerald-50 text-[#166534]"
                      : "border-slate-200 bg-slate-50 text-slate-600"
                  }`}
                >
                  {isMeSelected && <Check className="h-3 w-3" />}
                  Include me
                </button>
              )}
            </div>

            {otherPeople.length > 6 && (
              <input
                type="search"
                value={peopleSearch}
                onChange={(e) => setPeopleSearch(e.target.value)}
                placeholder="Search recent people..."
                className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 outline-none focus:border-[#166534]"
              />
            )}

            {/* Quick-pick recent people chips */}
            {filteredOtherPeople.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {filteredOtherPeople.map((person) => {
                  const checked = selectedSubs.includes(person.sub);
                  return (
                    <button
                      key={person.sub}
                      type="button"
                      onClick={() => toggleSub(person.sub)}
                      aria-pressed={checked}
                      className={`inline-flex h-8 items-center gap-1 rounded-full border px-3 text-xs font-medium transition active:scale-[0.98] ${
                        checked
                          ? "border-[#166534] bg-emerald-50 text-[#166534]"
                          : "border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300"
                      }`}
                    >
                      {checked && <Check className="h-3.5 w-3.5" />}
                      <span>{person.displayName}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                No recent riders yet. Add riders to a SplitEco group on the <strong>Groups</strong> tab or below.
              </p>
            )}

            {/* Split mode selector: Equal | Custom % | Custom km */}
            <div className="flex items-center justify-between border-t border-slate-100 pt-2.5">
              <span className="text-xs font-semibold text-slate-700">Split mode</span>
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => handleSelectSplitMode("equal")}
                  className={`rounded-md px-2.5 py-1 font-medium ${splitMode === "equal" ? "bg-white text-[#166534] shadow-sm" : "text-slate-500"}`}
                >
                  Equal
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectSplitMode("distance")}
                  className={`rounded-md px-2.5 py-1 font-medium ${splitMode === "distance" ? "bg-white text-[#166534] shadow-sm" : "text-slate-500"}`}
                >
                  Custom km
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectSplitMode("custom")}
                  className={`rounded-md px-2.5 py-1 font-medium ${splitMode === "custom" ? "bg-white text-[#166534] shadow-sm" : "text-slate-500"}`}
                >
                  Custom %
                </button>
              </div>
            </div>

            {/* Selected riders breakdown with per-person km / % inputs and live ₹ shares */}
            {selectedSubs.length > 0 && (
              <div className="space-y-1.5">
                {selectedSubs.map((sub) => {
                  const person = peopleBySub.get(sub);
                  const isMe = sub === mySub;
                  const share = liveSharesBySub[sub] ?? 0;
                  return (
                    <div
                      key={sub}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[#166534]/30 bg-emerald-50/50 px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-slate-900">
                          {person?.displayName || "Rider"}{" "}
                          {isMe && <span className="text-xs text-[#166534]">(You)</span>}
                        </p>
                        <p className="text-[11px] font-semibold text-[#166534]">{formatMoney(share, currency)}</p>
                      </div>

                      {splitMode === "distance" && (
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min="0"
                            step="0.1"
                            value={customKm[sub] ?? ""}
                            onChange={(e) => setCustomKm((prev) => ({ ...prev, [sub]: e.target.value }))}
                            placeholder={distanceKm || "km"}
                            aria-label={`Distance in km for ${person?.displayName || "rider"}`}
                            className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1 text-right text-xs font-semibold text-slate-900"
                          />
                          <span className="text-[11px] font-medium text-slate-500">km</span>
                        </div>
                      )}

                      {splitMode === "custom" && (
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="1"
                            value={customPct[sub] ?? ""}
                            onChange={(e) => setCustomPct((prev) => ({ ...prev, [sub]: e.target.value }))}
                            placeholder="%"
                            aria-label={`Percentage for ${person?.displayName || "rider"}`}
                            className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-right text-xs font-semibold text-slate-900"
                          />
                          <span className="text-[11px] font-medium text-slate-500">%</span>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => toggleSub(sub)}
                        aria-label={`Remove ${person?.displayName || "rider"}`}
                        className="rounded-full p-1 text-slate-400 hover:bg-white hover:text-slate-700"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Smart SplitEco group selector (smallest matching group auto-selected, or unselect for direct split) */}
          <div className="rounded-2xl bg-white p-3 shadow-sm space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <Users className="h-3.5 w-3.5 text-[#166534]" />
                <span>SplitEco group</span>
                {activeGroup && groupOverride === "auto" && (
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-[#166534]">
                    Auto-matched
                  </span>
                )}
              </div>
              {!editingTrip && activeGroup && (
                <button
                  type="button"
                  onClick={() => {
                    setGroupId(null);
                    setGroupOverride("none");
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:border-slate-300 hover:text-slate-900"
                >
                  <X className="h-3 w-3" /> Split without group
                </button>
              )}
            </div>

            <select
              value={groupId ?? ""}
              disabled={Boolean(editingTrip)}
              onChange={(e) => handleManualGroupChange(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-900"
            >
              <option value="">Direct split (no group)</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({g.members.length} members)
                </option>
              ))}
            </select>

            {!activeGroup && (
              <p className="text-[11px] text-slate-500">
                Will be sent to SplitEco as a direct split without attaching a group.
              </p>
            )}

            {activeGroup && !editingTrip && (
              <div>
                {!addingRider ? (
                  <button
                    type="button"
                    onClick={() => setAddingRider(true)}
                    className="inline-flex items-center gap-1.5 pt-0.5 text-xs font-semibold text-[#166534]"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add new rider to {activeGroup.name}
                  </button>
                ) : (
                  <div className="mt-1.5 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                    <input
                      type="text"
                      value={newRiderName}
                      onChange={(e) => setNewRiderName(e.target.value)}
                      placeholder="Rider name"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="email"
                      value={newRiderEmail}
                      onChange={(e) => setNewRiderEmail(e.target.value)}
                      placeholder="Email (optional — links SplitEco account)"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => void handleAddRider()}
                        className="rounded-lg bg-[#166534] px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        Add to SplitEco
                      </button>
                      <button
                        type="button"
                        onClick={() => setAddingRider(false)}
                        className="rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-slate-600"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Trip name with one-tap suggestions */}
          <TripNameField value={tripName} onChange={setTripName} names={rankedTripNames} />

          {/* When (Today / Yesterday / Pick a date) */}
          <TripWhenField value={tripDate} onChange={setTripDate} />

          {error && (
            <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>
          )}

          <button
            type="submit"
            disabled={saving || selectedSubs.length === 0}
            className="w-full rounded-2xl bg-[#166534] py-3.5 text-sm font-bold text-white shadow-md transition active:scale-[0.99] disabled:opacity-50"
          >
            {saving
              ? "Saving to SplitEco..."
              : editingTrip
                ? "Update trip in SplitEco"
                : activeGroup
                  ? `Split in ${activeGroup.name} · ${formatMoney(totalCost, currency)}`
                  : `Direct split · ${formatMoney(totalCost, currency)}`}
          </button>
        </form>
      </div>
    </div>
  );
}
