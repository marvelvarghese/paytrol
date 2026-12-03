"use client";

import * as React from "react";
import { AlertTriangle, Car, Check, ChevronDown, ChevronUp, Gauge, History, Plus, Search, Users, X, Zap } from "lucide-react";
import type {
  FuelType,
  PaytrolExtractionResult,
  PaytrolGroup,
  PaytrolProfile,
  PaytrolTrip,
  PaytrolVehicle,
  SplitMode,
} from "@saas/contracts/paytrol";
import { createPaytrolApi, currencySymbol, formatMoney } from "@/lib/paytrol-api";
import { useSession } from "@/lib/session";
import { AuthPhoto } from "./AuthPhoto";
import { Avatar } from "./Avatar";
import { rankTripNames, TripNameField } from "./TripNameField";
import { TripWhenField } from "./TripWhenField";

interface TripSheetProps {
  open: boolean;
  onClose: () => void;
  profile: PaytrolProfile | null;
  /** Paytrol-tracked (imported) SplitEco groups used for group dropdown & smallest-group auto-match. */
  groups: PaytrolGroup[];
  /** Optional full list of SplitEco groups so people search can find anyone across SplitEco. */
  allGroups?: PaytrolGroup[];
  /** Saved user vehicles (Petrol, Diesel, Electric) for 1-tap switching. */
  vehicles?: PaytrolVehicle[];
  trips?: PaytrolTrip[];
  onGroupsChanged: () => void;
  onSaved: (trip: PaytrolTrip) => void;
  extraction?: PaytrolExtractionResult | null;
  localPreviewUrl?: string | null;
  editingTrip?: PaytrolTrip | null;
  /** Opens a new trip with every member of this group ticked. */
  presetGroupId?: string | null;
}

interface PersonOption {
  sub: string;
  displayName: string;
  email: string | null;
  avatarUrl: string | null;
  recentOrder: number;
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
  allGroups,
  vehicles = [],
  trips = [],
  onGroupsChanged,
  onSaved,
  extraction,
  localPreviewUrl,
  editingTrip,
  presetGroupId = null,
}: TripSheetProps) {
  const { target, token } = useSession();
  const api = React.useMemo(() => createPaytrolApi(target.url, token), [target.url, token]);
  const formId = React.useId();

  const [selectedVehicleId, setSelectedVehicleId] = React.useState<string | null>(null);
  const [activeFuelType, setActiveFuelType] = React.useState<FuelType>("petrol");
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
            avatarUrl: null,
            recentOrder: recencyIndex++,
          });
        }
      }
    }

    const groupSources = allGroups && allGroups.length > 0 ? [...groups, ...allGroups] : groups;
    for (const g of groupSources) {
      for (const m of g.members) {
        const existing = map.get(m.userId);
        if (existing) {
          if (m.displayName && existing.displayName === "Rider") {
            existing.displayName = m.displayName;
          }
          if (!existing.email && m.email) existing.email = m.email;
          if (!existing.avatarUrl && m.avatarUrl) existing.avatarUrl = m.avatarUrl;
        } else {
          map.set(m.userId, {
            sub: m.userId,
            displayName: m.displayName || m.email || "Rider",
            email: m.email ?? null,
            avatarUrl: m.avatarUrl ?? null,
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
        avatarUrl: profile?.photoUrl ?? null,
        recentOrder: -1,
      });
    } else if (mySub && profile?.photoUrl) {
      const me = map.get(mySub);
      if (me && !me.avatarUrl) me.avatarUrl = profile.photoUrl;
    }

    return [...map.values()].sort(
      (a, b) => a.recentOrder - b.recentOrder || a.displayName.localeCompare(b.displayName),
    );
  }, [trips, groups, allGroups, mySub, profile?.displayName]);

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
  const lastTripSubs = React.useMemo(
    () => (trips[0]?.participants ?? []).map((p) => p.sub),
    [trips],
  );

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
      setSelectedReadingKey("trip-0");
    } else {
      setDistanceKm(extraction && extraction.distanceKm > 0 ? String(extraction.distanceKm) : "");
      setSelectedReadingKey(null);
    }

    const defaultVeh = vehicles.find((v) => v.isDefault) ?? vehicles[0] ?? null;
    setSelectedVehicleId(defaultVeh?.id ?? null);
    setActiveFuelType(defaultVeh?.fuelType ?? profile?.defaultFuelType ?? "petrol");

    const extractedMil = extraction && extraction.avgMileageKmpl > 0 ? String(extraction.avgMileageKmpl) : "";
    setAvgMileageKmpl(
      extractedMil || (defaultVeh && defaultVeh.defaultMileage > 0 ? String(defaultVeh.defaultMileage) : ""),
    );
    setFuelPrice(
      defaultVeh && defaultVeh.defaultPrice > 0
        ? String(defaultVeh.defaultPrice)
        : profile && profile.lastFuelPrice > 0
          ? String(profile.lastFuelPrice)
          : "105",
    );
    setTripName("");
    setTripDate("");
    setSplitMode("equal");
    setCustomPct({});
    setCustomKm({});
    setGroupOverride("auto");

    const preset = presetGroupId ? (allGroups ?? []).find((g) => g.id === presetGroupId) ?? null : null;
    if (preset) {
      setSelectedSubs(preset.members.map((m) => m.userId));
      setGroupId(preset.id);
      setGroupOverride("manual");
    } else if (mySub) {
      setSelectedSubs([mySub]);
    } else if (groups[0]?.members[0]) {
      setSelectedSubs([groups[0].members[0].userId]);
    } else {
      setSelectedSubs([]);
    }
  }, [open, editingTrip, extraction, profile, mySub, groups, presetGroupId, allGroups]);

  // Smart smallest-group auto-selection whenever selectedSubs changes.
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

  const distributeEvenPct = (subs: string[]) => {
    if (subs.length === 0) return;
    const even = Math.floor((100 / subs.length) * 10) / 10;
    const next: Record<string, string> = {};
    subs.forEach((s, idx) => {
      next[s] = idx === 0 ? String(Math.round((100 - even * (subs.length - 1)) * 10) / 10) : String(even);
    });
    setCustomPct(next);
  };

  const matchAllToTripKm = (subs: string[]) => {
    if (!distanceKm) return;
    const next: Record<string, string> = {};
    for (const sub of subs) next[sub] = distanceKm;
    setCustomKm(next);
  };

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
      const hasAny = selectedSubs.some((s) => customPct[s] && Number(customPct[s]) > 0);
      if (!hasAny) distributeEvenPct(selectedSubs);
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

  const pctTotal = selectedSubs.reduce((sum, s) => sum + (Number(customPct[s]) || 0), 0);
  const kmTotal = selectedSubs.reduce((sum, s) => sum + (Number(customKm[s]) || 0), 0);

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
    if (groupOverride === "manual") {
      setGroupOverride("auto");
    }
  };

  const applyLastTripCrew = () => {
    if (lastTripSubs.length === 0) return;
    setSelectedSubs(lastTripSubs);
    setGroupOverride("auto");
    if (splitMode === "distance" && distanceKm) {
      matchAllToTripKm(lastTripSubs);
    }
  };

  const handleManualGroupChange = (val: string) => {
    if (!val) {
      setGroupId(null);
      setGroupOverride("none");
    } else {
      setGroupId(val);
      setGroupOverride("manual");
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

  const MAX_RECENT_PEOPLE = 6;
  const searchQuery = peopleSearch.trim().toLowerCase();
  const visiblePeople = searchQuery
    ? otherPeople.filter((p) => `${p.displayName} ${p.email ?? ""}`.toLowerCase().includes(searchQuery))
    : (() => {
        const topSix = otherPeople.slice(0, MAX_RECENT_PEOPLE);
        const topSet = new Set(topSix.map((p) => p.sub));
        const extraSelected = otherPeople.filter((p) => !topSet.has(p.sub) && selectedSubs.includes(p.sub));
        return [...topSix, ...extraSelected];
      })();
  const hiddenCount = !searchQuery ? Math.max(0, otherPeople.length - visiblePeople.length) : 0;

  const isMeSelected = mySub ? selectedSubs.includes(mySub) : false;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[93vh] w-full max-w-md flex-col overflow-hidden rounded-t-[30px] bg-transparent shadow-2xl">
        {/* Grab handle + Sticky Header */}
        <div className="shrink-0 border-b border-[var(--pt-line)] bg-[var(--pt-card)] px-4 pt-2.5 pb-3 backdrop-blur-md">
          <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-slate-300/80" />
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-extrabold tracking-tight text-[var(--pt-ink)]">
                {editingTrip ? "Edit trip" : "Verify & split fuel"}
              </h2>
              <p className="text-[11px] font-medium text-[var(--pt-mut)]">Synced directly to SplitEco</p>
            </div>
            <div className="flex items-center gap-2">
              {totalCost > 0 && (
                <span className="rounded-full bg-[var(--pt-soft)] px-2.5 py-1 text-xs font-extrabold text-[var(--pt-ink)] tabular-nums">
                  {formatMoney(totalCost, currency)}
                </span>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close sheet"
                className="rounded-full bg-[var(--pt-soft)] p-1.5 text-[var(--pt-mut)] transition active:scale-95 hover:bg-[var(--pt-soft)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Scrollable body */}
        <form id={formId} onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3">
          {previewUrl && (
            <div className="overflow-hidden rounded-2xl bg-black ring-1 ring-black/10">
              <AuthPhoto
                src={previewUrl}
                alt="Dashboard cluster preview"
                className={`w-full object-cover transition-all ${photoExpanded ? "max-h-80" : "h-24"}`}
              />
              <button
                type="button"
                onClick={() => setPhotoExpanded((v) => !v)}
                className="flex w-full items-center justify-center gap-1 bg-black/80 py-1.5 text-[11px] font-semibold text-white/90"
              >
                {photoExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                {photoExpanded ? "Collapse photo" : "Expand dashboard photo"}
              </button>
            </div>
          )}

          {/* Saved vehicles switcher (Petrol / Diesel / Electric) */}
          {!editingTrip && vehicles.length > 0 && (
            <div className="rounded-[22px] bg-[var(--pt-soft)] p-3.5 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--pt-ink)]">
                <Car className="h-3.5 w-3.5 text-[var(--pt-ink)]" />
                <span>Vehicle</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {vehicles.map((v) => {
                  const selected = selectedVehicleId === v.id;
                  const isEv = v.fuelType === "electric";
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        setSelectedVehicleId(v.id);
                        setActiveFuelType(v.fuelType);
                        if (v.defaultPrice > 0) setFuelPrice(String(v.defaultPrice));
                        if (v.defaultMileage > 0 && !(extraction && extraction.avgMileageKmpl > 0)) {
                          setAvgMileageKmpl(String(v.defaultMileage));
                        }
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition active:scale-[0.98] ${
                        selected
                          ? isEv
                            ? "border-sky-600 bg-sky-50 text-sky-800"
                            : "border-transparent bg-[var(--pt-p)] text-[var(--pt-onp)]"
                          : "border-transparent bg-[var(--pt-card)] text-[var(--pt-ink)]"
                      }`}
                    >
                      {isEv && <Zap className="h-3 w-3" />}
                      <span>{v.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {lowConfidence && (
            <div className="flex items-start gap-2 rounded-2xl border border-amber-300/80 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>
                {extraction?.message || "Double-check the readings — glare or blur lowered AI confidence."}
              </span>
            </div>
          )}

          {/* Detected dashboard readings switcher (From start / Trip A / ODO) */}
          {(detectedTrips.length > 0 || (odometerKm !== null && odometerKm > 0)) && (
            <div className="rounded-[22px] bg-[var(--pt-soft)] p-3.5 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--pt-ink)]">
                <Gauge className="h-3.5 w-3.5 text-[var(--pt-ink)]" />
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
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition active:scale-[0.98] tabular-nums ${
                        active
                          ? "border-transparent bg-[var(--pt-p)] text-[var(--pt-onp)]"
                          : "border-transparent bg-[var(--pt-card)] text-[var(--pt-ink)]"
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
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition active:scale-[0.98] tabular-nums ${
                      selectedReadingKey === "odo"
                        ? "border-transparent bg-[var(--pt-p)] text-[var(--pt-onp)]"
                        : "border-transparent bg-[var(--pt-card)] text-[var(--pt-mut)]"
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
          <div className="grid grid-cols-3 gap-2 rounded-[22px] bg-[var(--pt-soft)] p-3.5">
            <label className="block">
              <span className="text-[11px] font-semibold text-[var(--pt-mut)]">Distance (km)</span>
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
                className="mt-1 w-full rounded-[14px] border-0 bg-[var(--pt-soft)] px-3 py-2.5 text-xl font-semibold text-[var(--pt-ink)] tabular-nums outline-none focus:ring-2 focus:ring-[var(--pt-ink)]"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-semibold text-[var(--pt-mut)]">
                {activeFuelType === "electric" ? "Eff. (km/kWh)" : "Mileage (km/L)"}
              </span>
              <input
                type="number"
                step="0.1"
                min="0.1"
                required
                value={avgMileageKmpl}
                onChange={(e) => setAvgMileageKmpl(e.target.value)}
                placeholder={activeFuelType === "electric" ? "7.5" : "14.5"}
                className="mt-1 w-full rounded-[14px] border-0 bg-[var(--pt-soft)] px-3 py-2.5 text-xl font-semibold text-[var(--pt-ink)] tabular-nums outline-none focus:ring-2 focus:ring-[var(--pt-ink)]"
              />
            </label>
            <label className="block">
              <span className="text-[11px] font-semibold text-[var(--pt-mut)]">
                Rate ({sym}/{activeFuelType === "electric" ? "kWh" : "L"})
              </span>
              <input
                type="number"
                step="0.01"
                min="0.1"
                required
                value={fuelPrice}
                onChange={(e) => setFuelPrice(e.target.value)}
                placeholder={activeFuelType === "electric" ? "12" : "105"}
                className="mt-1 w-full rounded-[14px] border-0 bg-[var(--pt-soft)] px-3 py-2.5 text-xl font-semibold text-[var(--pt-ink)] tabular-nums outline-none focus:ring-2 focus:ring-[var(--pt-ink)]"
              />
            </label>
          </div>

          {/* Live formula hero card */}
          <div className="flex items-end justify-between px-1 pt-1">
            <div>
              <p className="text-[13px] text-[var(--pt-mut)]">
                {activeFuelType === "electric" ? "Total charge cost" : "Total fuel cost"}
              </p>
              <p className="pt-money text-[38px] leading-tight">{formatMoney(totalCost, currency)}</p>
            </div>
            <div className="pb-1.5 text-right text-xs text-[var(--pt-mut)] tabular-nums">
              <p className="font-semibold">
                {fuelUsedLiters.toFixed(3)} {activeFuelType === "electric" ? "kWh" : "L"} used
              </p>
              <p>
                {selectedSubs.length > 0
                  ? splitMode === "equal"
                    ? `${formatMoney(totalCost / selectedSubs.length, currency)} / person`
                    : `${selectedSubs.length} riders · ${splitMode === "distance" ? "by km" : "custom %"}`
                  : "Pick riders below"}
              </p>
            </div>
          </div>

          {/* Recent people & rider picker */}
          <div className="rounded-[22px] bg-[var(--pt-soft)] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[var(--pt-ink)]">Who rode with you?</span>
              <div className="flex items-center gap-1.5">
                {!editingTrip && lastTripSubs.length > 1 && (
                  <button
                    type="button"
                    onClick={applyLastTripCrew}
                    className="inline-flex h-7 items-center gap-1 rounded-full border border-[var(--pt-line)] bg-[var(--pt-soft)] px-2.5 text-[11px] font-semibold text-[var(--pt-ink)] transition active:scale-95 hover:border-[var(--pt-line)]"
                  >
                    <History className="h-3 w-3 text-[var(--pt-ink)]" /> Last crew
                  </button>
                )}
                {mySub && (
                  <button
                    type="button"
                    onClick={() => toggleSub(mySub)}
                    aria-pressed={isMeSelected}
                    className={`inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11px] font-semibold transition active:scale-95 ${
                      isMeSelected
                        ? "border-transparent bg-[var(--pt-p)] text-[var(--pt-onp)]"
                        : "border-[var(--pt-line)] bg-[var(--pt-soft)] text-[var(--pt-mut)]"
                    }`}
                  >
                    {isMeSelected && <Check className="h-3 w-3" />}
                    Include me
                  </button>
                )}
              </div>
            </div>

            {otherPeople.length > 0 && (
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[var(--pt-mut)]" />
                <input
                  type="search"
                  value={peopleSearch}
                  onChange={(e) => setPeopleSearch(e.target.value)}
                  placeholder={
                    otherPeople.length > MAX_RECENT_PEOPLE
                      ? `Search all ${otherPeople.length} people…`
                      : "Search people…"
                  }
                  className="h-9 w-full rounded-xl border border-[var(--pt-line)] bg-[var(--pt-soft)] pl-8 pr-3 text-xs text-[var(--pt-ink)] outline-none focus:border-[var(--pt-ink)] focus:bg-[var(--pt-card)]"
                />
              </div>
            )}

            {visiblePeople.length > 0 ? (
              <div className="space-y-1.5">
                <div className="flex flex-wrap gap-1.5">
                  {visiblePeople.map((person) => {
                    const checked = selectedSubs.includes(person.sub);
                    return (
                      <button
                        key={person.sub}
                        type="button"
                        onClick={() => toggleSub(person.sub)}
                        aria-pressed={checked}
                        className={`inline-flex h-10 items-center gap-2 rounded-full border pl-1 pr-3.5 text-sm font-medium transition active:scale-[0.98] ${
                          checked
                            ? "border-transparent bg-[var(--pt-p)] text-[var(--pt-onp)]"
                            : "border-transparent bg-[var(--pt-card)] text-[var(--pt-ink)]"
                        }`}
                      >
                        <Avatar
                          name={person.displayName}
                          seed={person.sub}
                          src={person.avatarUrl}
                          size="sm"
                          highlight={checked}
                        />
                        <span>{person.displayName}</span>
                      </button>
                    );
                  })}
                </div>
                {hiddenCount > 0 && (
                  <p className="text-[11px] text-[var(--pt-mut)]">
                    Showing 6 recent · search above to find {hiddenCount} more
                  </p>
                )}
              </div>
            ) : searchQuery ? (
              <p className="text-xs text-[var(--pt-mut)]">No people match &ldquo;{peopleSearch.trim()}&rdquo;.</p>
            ) : (
              <p className="text-xs text-[var(--pt-mut)]">
                No riders yet. Add friends on the <strong>Friends</strong> tab.
              </p>
            )}

            {/* Split mode selector: Equal | Custom km | Custom % */}
            <div className="space-y-2 border-t border-[var(--pt-line)] pt-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[var(--pt-ink)]">Split mode</span>
                <div className="inline-flex rounded-xl bg-[var(--pt-soft)] p-0.5 text-xs">
                  {(
                    [
                      { id: "equal", label: "Equal" },
                      { id: "distance", label: "Custom km" },
                      { id: "custom", label: "Custom %" },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handleSelectSplitMode(m.id)}
                      className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                        splitMode === m.id ? "bg-[var(--pt-card)] text-[var(--pt-ink)] shadow-xs" : "text-[var(--pt-mut)] hover:text-[var(--pt-ink)]"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {splitMode === "custom" && selectedSubs.length > 0 && (
                <div className="flex items-center justify-between rounded-xl bg-[var(--pt-soft)] px-3 py-1.5 text-[11px]">
                  <span
                    className={`font-bold tabular-nums ${
                      Math.abs(pctTotal - 100) <= 0.01 ? "text-[var(--pt-ink)]" : "text-amber-700"
                    }`}
                  >
                    Total: {pctTotal.toFixed(1)}% {Math.abs(pctTotal - 100) <= 0.01 ? "✓" : "(needs 100%)"}
                  </span>
                  <button
                    type="button"
                    onClick={() => distributeEvenPct(selectedSubs)}
                    className="font-semibold text-[var(--pt-ink)] hover:underline"
                  >
                    Split evenly
                  </button>
                </div>
              )}

              {splitMode === "distance" && selectedSubs.length > 0 && (
                <div className="flex items-center justify-between rounded-xl bg-[var(--pt-soft)] px-3 py-1.5 text-[11px]">
                  <span className="font-semibold text-[var(--pt-mut)] tabular-nums">
                    Combined: <strong className="text-[var(--pt-ink)]">{kmTotal.toFixed(1)} km</strong>
                  </span>
                  {distanceKm && (
                    <button
                      type="button"
                      onClick={() => matchAllToTripKm(selectedSubs)}
                      className="font-semibold text-[var(--pt-ink)] hover:underline"
                    >
                      Match {distanceKm} km
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Selected riders breakdown */}
            {selectedSubs.length > 0 && (
              <div className="space-y-1.5">
                {selectedSubs.map((sub) => {
                  const person = peopleBySub.get(sub);
                  const isMe = sub === mySub;
                  const share = liveSharesBySub[sub] ?? 0;
                  const name = person?.displayName || "Rider";
                  return (
                    <div
                      key={sub}
                      className="flex items-center justify-between gap-2.5 rounded-xl border border-[var(--pt-ink)]/25 bg-[var(--pt-soft)] px-2.5 py-2"
                    >
                      <Avatar name={name} seed={sub} src={person?.avatarUrl ?? null} size="sm" highlight={isMe} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-[var(--pt-ink)]">
                          {name} {isMe && <span className="text-xs font-medium text-[var(--pt-ink)]">(You)</span>}
                        </p>
                        <p className="text-xs font-extrabold text-[var(--pt-ink)] tabular-nums">
                          {formatMoney(share, currency)}
                        </p>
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
                            aria-label={`Distance in km for ${name}`}
                            className="w-20 rounded-lg border border-[var(--pt-line)] bg-[var(--pt-card)] px-2 py-1 text-right text-xs font-bold text-[var(--pt-ink)] tabular-nums outline-none focus:border-[var(--pt-ink)]"
                          />
                          <span className="text-[11px] font-semibold text-[var(--pt-mut)]">km</span>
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
                            aria-label={`Percentage for ${name}`}
                            className="w-16 rounded-lg border border-[var(--pt-line)] bg-[var(--pt-card)] px-2 py-1 text-right text-xs font-bold text-[var(--pt-ink)] tabular-nums outline-none focus:border-[var(--pt-ink)]"
                          />
                          <span className="text-[11px] font-semibold text-[var(--pt-mut)]">%</span>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => toggleSub(sub)}
                        aria-label={`Remove ${name}`}
                        className="rounded-full p-1 text-[var(--pt-mut)] hover:bg-[var(--pt-card)] hover:text-[var(--pt-ink)]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Smart SplitEco group selector */}
          <div className="rounded-[22px] bg-[var(--pt-soft)] p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--pt-ink)]">
                <Users className="h-3.5 w-3.5 text-[var(--pt-ink)]" />
                <span>SplitEco group</span>
                {activeGroup && groupOverride === "auto" && (
                  <span className="rounded-full bg-[var(--pt-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--pt-ink)]">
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
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--pt-line)] bg-[var(--pt-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--pt-mut)] transition active:scale-95 hover:border-[var(--pt-line)] hover:text-[var(--pt-ink)]"
                >
                  <X className="h-3 w-3" /> Split without group
                </button>
              )}
            </div>

            <select
              value={groupId ?? ""}
              disabled={Boolean(editingTrip)}
              onChange={(e) => handleManualGroupChange(e.target.value)}
              className="w-full rounded-xl border border-[var(--pt-line)] bg-[var(--pt-soft)] px-3 py-2 text-sm font-semibold text-[var(--pt-ink)] outline-none focus:border-[var(--pt-ink)]"
            >
              <option value="">Direct split (no group)</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({g.members.length} members)
                </option>
              ))}
            </select>

            {!activeGroup && (
              <p className="text-[11px] text-[var(--pt-mut)]">
                Sent to SplitEco as a direct split between selected riders without a group.
              </p>
            )}

            {activeGroup && !editingTrip && (
              <div>
                {!addingRider ? (
                  <button
                    type="button"
                    onClick={() => setAddingRider(true)}
                    className="inline-flex items-center gap-1.5 pt-0.5 text-xs font-semibold text-[var(--pt-ink)]"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add new rider to {activeGroup.name}
                  </button>
                ) : (
                  <div className="mt-1.5 space-y-2 rounded-xl border border-[var(--pt-line)] bg-[var(--pt-soft)] p-2.5">
                    <input
                      type="text"
                      value={newRiderName}
                      onChange={(e) => setNewRiderName(e.target.value)}
                      placeholder="Rider name"
                      className="w-full rounded-lg border border-[var(--pt-line)] bg-[var(--pt-card)] px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="email"
                      value={newRiderEmail}
                      onChange={(e) => setNewRiderEmail(e.target.value)}
                      placeholder="Email (optional — links SplitEco account)"
                      className="w-full rounded-lg border border-[var(--pt-line)] bg-[var(--pt-card)] px-2.5 py-1.5 text-xs"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => void handleAddRider()}
                        className="rounded-lg bg-[var(--pt-p)] px-3 py-1.5 text-xs font-semibold text-[var(--pt-onp)]"
                      >
                        Add to SplitEco
                      </button>
                      <button
                        type="button"
                        onClick={() => setAddingRider(false)}
                        className="rounded-lg bg-[var(--pt-card)] px-3 py-1.5 text-xs font-medium text-[var(--pt-mut)]"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <TripNameField value={tripName} onChange={setTripName} names={rankedTripNames} />
          <TripWhenField value={tripDate} onChange={setTripDate} />

          {error && (
            <p className="rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
              {error}
            </p>
          )}
        </form>

        {/* Sticky thumb-zone CTA bar */}
        <div className="shrink-0 bg-[var(--pt-card)] px-[22px] pt-2 pb-[calc(0.85rem+env(safe-area-inset-bottom))]">
          {!editingTrip && (
            <p className="pb-2 text-center text-xs text-[var(--pt-mut)]">
              {activeGroup ? `In ${activeGroup.name}` : "Direct split"}
            </p>
          )}
          <button
            type="submit"
            form={formId}
            disabled={saving || selectedSubs.length === 0}
            className="h-14 w-full rounded-full bg-[var(--pt-p)] text-base font-semibold text-[var(--pt-onp)] shadow-[0_8px_20px_var(--pt-shadow)] transition active:scale-[0.99] disabled:opacity-50 tabular-nums"
          >
            {saving
              ? "Saving to SplitEco…"
              : editingTrip
                ? `Update trip · ${formatMoney(totalCost, currency)}`
                : splitMode === "equal" && selectedSubs.length > 1
                  ? `Save trip · ${formatMoney(totalCost / selectedSubs.length, currency)} each`
                  : `Save trip · ${formatMoney(totalCost, currency)}`}
          </button>
        </div>
      </div>
    </div>
  );
}
