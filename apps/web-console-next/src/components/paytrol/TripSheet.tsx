"use client";

import * as React from "react";
import { AlertTriangle, Car, Check, ChevronDown, ChevronUp, Gauge, History, Plus, Search, SlidersHorizontal, X, Zap } from "lucide-react";
import type {
  FuelType,
  PaytrolExtractionResult,
  PaytrolGroup,
  PaytrolProfile,
  PaytrolTrip,
  PaytrolVehicle,
  SplitMode,
} from "@saas/contracts/paytrol";
import { createPaytrolApi, currencySymbol } from "@/lib/paytrol-api";
import { useSession } from "@/lib/session";
import { AuthPhoto } from "./AuthPhoto";
import { Avatar } from "./Avatar";
import { Money, money } from "./Money";
import { Sheet } from "./Sheet";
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
  /** Opens a NEW trip prefilled from this one (swipe-to-repeat), dated today. */
  templateTrip?: PaytrolTrip | null;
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
  templateTrip = null,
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
  const [splitOpen, setSplitOpen] = React.useState(false);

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
    setSplitOpen(Boolean(editingTrip && editingTrip.splitMode !== "equal"));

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

    if (templateTrip) {
      const t = templateTrip;
      const veh =
        vehicles.find((v) => v.defaultMileage === t.avgMileageKmpl && v.defaultPrice === t.fuelPricePerLiter) ??
        vehicles.find((v) => v.defaultPrice === t.fuelPricePerLiter) ??
        vehicles.find((v) => v.isDefault) ??
        vehicles[0] ??
        null;
      setSelectedVehicleId(veh?.id ?? null);
      setActiveFuelType(veh?.fuelType ?? profile?.defaultFuelType ?? "petrol");
      setDistanceKm(String(t.distanceKm));
      setAvgMileageKmpl(String(t.avgMileageKmpl));
      setFuelPrice(String(t.fuelPricePerLiter));
      setSelectedReadingKey(null);
      setTripName(t.name ?? "");
      setTripDate("");
      setSplitMode(t.splitMode);
      setSplitOpen(t.splitMode !== "equal");
      setSelectedSubs(t.participants.map((p) => p.sub));
      const pctMap: Record<string, string> = {};
      const kmMap: Record<string, string> = {};
      for (const p of t.participants) {
        if (p.customPercentage !== null && p.customPercentage !== undefined) pctMap[p.sub] = String(p.customPercentage);
        if (p.customKm !== null && p.customKm !== undefined) kmMap[p.sub] = String(p.customKm);
      }
      setCustomPct(pctMap);
      setCustomKm(kmMap);
      if (t.splitecoGroupId && groups.some((g) => g.id === t.splitecoGroupId)) {
        setGroupId(t.splitecoGroupId);
        setGroupOverride("manual");
      } else {
        setGroupId(null);
        setGroupOverride(t.splitecoGroupId ? "auto" : "none");
      }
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
  }, [open, editingTrip, templateTrip, extraction, profile, mySub, groups, presetGroupId, allGroups]);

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

  const isEv = activeFuelType === "electric";
  const unit = isEv ? "kWh" : "L";
  const selectedVehicle = vehicles.find((v) => v.id === selectedVehicleId) ?? null;
  const pickVehicle = (id: string) => {
    const v = vehicles.find((x) => x.id === id);
    if (!v) return;
    setSelectedVehicleId(v.id);
    setActiveFuelType(v.fuelType);
    if (v.defaultPrice > 0) setFuelPrice(String(v.defaultPrice));
    if (v.defaultMileage > 0 && !(extraction && extraction.avgMileageKmpl > 0)) {
      setAvgMileageKmpl(String(v.defaultMileage));
    }
  };
  const faces: PersonOption[] = [
    ...(mySub ? [peopleBySub.get(mySub) ?? { sub: mySub, displayName: "You", email: null, avatarUrl: null, recentOrder: -1 }] : []),
    ...visiblePeople,
  ];
  const splitLabel =
    splitMode === "distance" ? "Splitting by km" : splitMode === "custom" ? "Custom % split" : "Split by km / Splitting ways";
  const each = selectedSubs.length > 0 ? totalCost / selectedSubs.length : 0;
  const tint = "rounded-xl bg-[var(--pt-soft)]";
  const chip = (on: boolean) =>
    `pt-press shrink-0 rounded-xl px-4 py-2.5 text-[13px] font-semibold transition-colors ${
      on ? "bg-[var(--pt-p)] text-[var(--pt-onp)]" : "bg-[var(--pt-soft)] text-[var(--pt-ink)]"
    }`;

  const header = (
    <div className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--pt-chip)] text-white">
          {isEv ? <Zap className="h-5 w-5" /> : <Car className="h-5 w-5" />}
        </div>
        <div className="min-w-0">
          <h2 className="pt-display text-lg font-bold leading-tight text-[var(--pt-ink)]">
            {editingTrip ? "Edit trip" : "New trip"}
          </h2>
          {!editingTrip && vehicles.length > 0 ? (
            <label className="relative inline-flex items-center gap-1 text-xs font-medium text-[var(--pt-mut)]">
              <span className="sr-only">Vehicle</span>
              <select
                value={selectedVehicleId ?? ""}
                onChange={(e) => pickVehicle(e.target.value)}
                className="appearance-none bg-transparent pr-4 focus:outline-none"
              >
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-0 h-3 w-3" />
            </label>
          ) : (
            <p className="text-xs font-medium text-[var(--pt-mut)]">{selectedVehicle?.name ?? "Synced to SplitEco"}</p>
          )}
        </div>
      </div>
      <button type="button" onClick={onClose} aria-label="Close" className="pt-rb pt-tint">
        <X className="h-4 w-4" />
      </button>
    </div>
  );

  return (
    <Sheet open={open} onClose={onClose} title={editingTrip ? "Edit trip" : "New trip"} header={header}>
      <form id={formId} onSubmit={handleSubmit} className="space-y-4">
        {previewUrl && (
          <div className="overflow-hidden rounded-xl bg-black">
            <AuthPhoto
              src={previewUrl}
              alt="Dashboard cluster preview"
              className={`w-full object-cover transition-all duration-300 ${photoExpanded ? "max-h-80" : "h-20"}`}
            />
            <button
              type="button"
              onClick={() => setPhotoExpanded((v) => !v)}
              className="flex w-full items-center justify-center gap-1 bg-black/80 py-1.5 text-[11px] font-semibold text-white/90"
            >
              {photoExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              {photoExpanded ? "Hide photo" : "Show dashboard photo"}
            </button>
          </div>
        )}

        <div>
          <Money amount={totalCost} currency={currency} className="pt-money block text-[38px] leading-none text-[var(--pt-ink)]" />
          <p className="mt-1.5 text-xs tabular-nums text-[var(--pt-mut)]">
            {fuelUsedLiters.toFixed(2)} {isEv ? "kWh of energy" : "L of fuel"}
          </p>
        </div>

        {lowConfidence && (
          <div className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-xs text-amber-900 ptdark:bg-amber-500/15 ptdark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>{extraction?.message || "Double-check the readings — glare or blur lowered AI confidence."}</span>
          </div>
        )}

        {(detectedTrips.length > 0 || (odometerKm !== null && odometerKm > 0)) && (
          <div className="flex items-center gap-2 overflow-x-auto scrollbar-none" role="group" aria-label="Detected on dashboard">
            <Gauge className="h-4 w-4 shrink-0 text-[var(--pt-mut)]" />
            {detectedTrips.map((item, idx) => {
              const key = `trip-${idx}`;
              const active = selectedReadingKey === key || Number(distanceKm) === item.distanceKm;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setDistanceKm(String(item.distanceKm));
                    setSelectedReadingKey(key);
                  }}
                  className={`${chip(active)} inline-flex items-center gap-1.5 tabular-nums`}
                >
                  {active && <Check className="h-3.5 w-3.5" />}
                  {item.label} <span className="font-bold">{item.distanceKm} km</span>
                </button>
              );
            })}
            {odometerKm !== null && odometerKm > 0 && (
              <button
                type="button"
                aria-pressed={selectedReadingKey === "odo"}
                onClick={() => {
                  setDistanceKm(String(odometerKm));
                  setSelectedReadingKey("odo");
                }}
                className={`${chip(selectedReadingKey === "odo")} inline-flex items-center gap-1.5 tabular-nums`}
              >
                ODO <span className="font-bold">{odometerKm.toLocaleString("en-IN")} km</span>
              </button>
            )}
          </div>
        )}

        <div className="grid grid-cols-3 gap-2">
          <label className={`${tint} flex items-center gap-1 px-3 py-2.5`}>
            <input
              type="number"
              step="0.1"
              min="0.1"
              required
              inputMode="decimal"
              aria-label="Distance in km"
              value={distanceKm}
              onChange={(e) => {
                setDistanceKm(e.target.value);
                setSelectedReadingKey(null);
              }}
              placeholder="12.4"
              className="w-full min-w-0 bg-transparent text-xs font-bold tabular-nums text-[var(--pt-ink)] focus:outline-none"
            />
            <span className="text-[11px] text-[var(--pt-mut)]">km</span>
          </label>
          <label className={`${tint} flex items-center gap-1 px-3 py-2.5`}>
            <input
              type="number"
              step="0.1"
              min="0.1"
              required
              inputMode="decimal"
              aria-label={isEv ? "Efficiency in km per kWh" : "Mileage in km per litre"}
              value={avgMileageKmpl}
              onChange={(e) => setAvgMileageKmpl(e.target.value)}
              placeholder={isEv ? "7.5" : "14.5"}
              className="w-full min-w-0 bg-transparent text-xs font-bold tabular-nums text-[var(--pt-ink)] focus:outline-none"
            />
            <span className="whitespace-nowrap text-[11px] text-[var(--pt-mut)]">{isEv ? "km/kWh" : "km/L"}</span>
          </label>
          <label className={`${tint} flex items-center gap-1 px-3 py-2.5`}>
            <span className="text-[11px] text-[var(--pt-mut)]">{sym}</span>
            <input
              type="number"
              step="0.01"
              min="0.1"
              required
              inputMode="decimal"
              aria-label={`Fuel price per ${unit}`}
              value={fuelPrice}
              onChange={(e) => setFuelPrice(e.target.value)}
              placeholder={isEv ? "12" : "105"}
              className="w-full min-w-0 bg-transparent text-xs font-bold tabular-nums text-[var(--pt-ink)] focus:outline-none"
            />
            <span className="text-[11px] text-[var(--pt-mut)]">/{unit}</span>
          </label>
        </div>

        <TripNameField
          value={tripName}
          onChange={setTripName}
          names={rankedTripNames}
          trailing={<TripWhenField value={tripDate} onChange={setTripDate} />}
        />

        <div>
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="pt-display text-sm font-bold text-[var(--pt-ink)]">Who rode</h3>
            {!editingTrip && lastTripSubs.length > 1 && (
              <button
                type="button"
                onClick={applyLastTripCrew}
                className="pt-press flex items-center gap-1.5 rounded-xl bg-[var(--pt-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--pt-ink)]"
              >
                <History className="h-3.5 w-3.5" /> Last crew
              </button>
            )}
          </div>

          {otherPeople.length > MAX_RECENT_PEOPLE && (
            <label className={`${tint} mb-3 flex items-center gap-2 px-3 py-2`}>
              <Search className="h-3.5 w-3.5 text-[var(--pt-mut)]" />
              <span className="sr-only">Search people</span>
              <input
                type="search"
                value={peopleSearch}
                onChange={(e) => setPeopleSearch(e.target.value)}
                placeholder={`Search all ${otherPeople.length} people`}
                className="w-full bg-transparent text-xs text-[var(--pt-ink)] focus:outline-none"
              />
            </label>
          )}

          <div className="-mx-5 flex items-start gap-3 overflow-x-auto scrollbar-none px-5 pb-1" data-no-drag>
            {faces.map((person) => {
              const selected = selectedSubs.includes(person.sub);
              const isMe = person.sub === mySub;
              const name = isMe ? "You" : person.displayName.split(" ")[0] ?? person.displayName;
              return (
                <button
                  key={person.sub}
                  type="button"
                  onClick={() => toggleSub(person.sub)}
                  aria-pressed={isMe ? isMeSelected : selected}
                  aria-label={`${isMe ? "You" : person.displayName}${selected ? ", riding" : ""}`}
                  className="pt-press flex w-12 shrink-0 flex-col items-center gap-1"
                >
                  <span className="relative">
                    <Avatar
                      name={person.displayName}
                      seed={person.sub}
                      src={person.avatarUrl}
                      size="lg"
                      highlight={isMe}
                      className={`transition-opacity duration-200 ${selected ? "" : "opacity-45"}`}
                    />
                    {selected && (
                      <span className="pt-pop absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-[var(--pt-p)] text-[var(--pt-onp)] ring-2 ring-[var(--pt-card)]">
                        <Check className="h-2.5 w-2.5" strokeWidth={3} />
                      </span>
                    )}
                  </span>
                  <span className="w-full truncate text-center text-[11px] font-medium text-[var(--pt-mut)]">{name}</span>
                  {selected && (
                    <span className="text-[11px] font-bold tabular-nums text-[var(--pt-ink)]">
                      {money(liveSharesBySub[person.sub] ?? 0, currency, true)}
                    </span>
                  )}
                </button>
              );
            })}
            {activeGroup && !editingTrip && (
              <button
                type="button"
                onClick={() => setAddingRider((v) => !v)}
                aria-expanded={addingRider}
                className="pt-press flex w-12 shrink-0 flex-col items-center gap-1"
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-dashed border-[var(--pt-faint)] text-[var(--pt-mut)]">
                  <Plus className="h-4 w-4" />
                </span>
                <span className="text-[11px] font-medium text-[var(--pt-mut)]">Guest</span>
              </button>
            )}
          </div>
          {hiddenCount > 0 && (
            <p className="mt-1 text-[11px] text-[var(--pt-mut)]">Search to find {hiddenCount} more</p>
          )}
          {searchQuery && visiblePeople.length === 0 && (
            <p className="mt-1 text-xs text-[var(--pt-mut)]">No one matches &ldquo;{peopleSearch.trim()}&rdquo;.</p>
          )}
          {faces.length <= 1 && !searchQuery && (
            <p className="mt-1 text-xs text-[var(--pt-mut)]">Add friends on the Friends tab.</p>
          )}

          {addingRider && activeGroup && (
            <div className="pt-enter mt-3 space-y-2 rounded-xl bg-[var(--pt-soft)] p-3">
              <input
                type="text"
                value={newRiderName}
                onChange={(e) => setNewRiderName(e.target.value)}
                placeholder="Guest name"
                aria-label="Guest name"
                className="w-full rounded-xl bg-[var(--pt-card)] px-3 py-2.5 text-sm text-[var(--pt-ink)] outline-none"
              />
              <input
                type="email"
                value={newRiderEmail}
                onChange={(e) => setNewRiderEmail(e.target.value)}
                placeholder="Email (optional)"
                aria-label="Guest email"
                className="w-full rounded-xl bg-[var(--pt-card)] px-3 py-2.5 text-sm text-[var(--pt-ink)] outline-none"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleAddRider()}
                  className="pt-press flex-1 rounded-xl bg-[var(--pt-p)] py-2.5 text-xs font-semibold text-[var(--pt-onp)]"
                >
                  Add to {activeGroup.name}
                </button>
                <button
                  type="button"
                  onClick={() => setAddingRider(false)}
                  className="pt-press rounded-xl bg-[var(--pt-card)] px-4 py-2.5 text-xs font-semibold text-[var(--pt-mut)]"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="-mx-5 flex items-center gap-2 overflow-x-auto scrollbar-none px-5" role="group" aria-label="SplitEco group">
          {groups.map((g) => (
            <button
              key={g.id}
              type="button"
              disabled={Boolean(editingTrip)}
              aria-pressed={groupId === g.id}
              onClick={() => handleManualGroupChange(g.id)}
              className={`${chip(groupId === g.id)} disabled:opacity-60`}
            >
              {g.name}
              {groupId === g.id && groupOverride === "auto" && <span className="ml-1.5 text-[10px] font-bold opacity-70">Auto</span>}
            </button>
          ))}
          <button
            type="button"
            disabled={Boolean(editingTrip)}
            aria-pressed={!groupId}
            onClick={() => handleManualGroupChange("")}
            className={`${chip(!groupId)} disabled:opacity-60`}
          >
            No group
          </button>
        </div>

        <div className="space-y-2.5 pt-1">
          <button
            type="button"
            onClick={() => setSplitOpen((v) => !v)}
            aria-expanded={splitOpen}
            className="pt-press flex w-full items-center justify-between rounded-xl bg-[var(--pt-soft)] px-4 py-3.5 text-sm font-semibold text-[var(--pt-ink)]"
          >
            <span className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-[var(--pt-pos)]" />
              {splitLabel}
            </span>
            <ChevronUp
              className="h-4 w-4 text-[var(--pt-mut)] transition-transform duration-300"
              style={{ transform: splitOpen ? "rotate(180deg)" : "rotate(0deg)" }}
            />
          </button>

          <div
            className="overflow-hidden transition-all duration-300"
            style={{
              maxHeight: splitOpen ? 520 : 0,
              opacity: splitOpen ? 1 : 0,
              marginTop: splitOpen ? 10 : 0,
              transitionTimingFunction: "var(--pt-spring)",
            }}
            aria-hidden={!splitOpen}
          >
            <div className="space-y-3 rounded-xl border border-[var(--pt-line)] bg-[var(--pt-soft)] p-3.5">
              <div className="pt-seg grid-cols-3 !bg-slate-200/70 ptdark:!bg-white/10">
                {(
                  [
                    { id: "equal", label: "Equal" },
                    { id: "distance", label: "By km" },
                    { id: "custom", label: "Custom %" },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    tabIndex={splitOpen ? 0 : -1}
                    aria-pressed={splitMode === m.id}
                    onClick={() => handleSelectSplitMode(m.id)}
                    className="pt-press"
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {splitMode === "equal" ? (
                <p className="text-[11px] text-[var(--pt-mut)]">
                  Splitting {money(totalCost, currency)} equally ({money(each, currency)} each across {selectedSubs.length}{" "}
                  {selectedSubs.length === 1 ? "rider" : "riders"}).
                </p>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    {selectedSubs.map((sub) => {
                      const person = peopleBySub.get(sub);
                      const name = sub === mySub ? "You" : person?.displayName ?? "Rider";
                      return (
                        <label
                          key={sub}
                          className="flex items-center justify-between gap-1 rounded-xl border border-[var(--pt-line)] bg-[var(--pt-card)] px-3 py-2"
                        >
                          <span className="truncate text-xs font-semibold text-[var(--pt-ink)]">{name}</span>
                          <span className="flex items-center gap-1">
                            <input
                              type="number"
                              min="0"
                              step={splitMode === "distance" ? "0.1" : "1"}
                              max={splitMode === "custom" ? "100" : undefined}
                              tabIndex={splitOpen ? 0 : -1}
                              value={(splitMode === "distance" ? customKm[sub] : customPct[sub]) ?? ""}
                              onChange={(e) =>
                                splitMode === "distance"
                                  ? setCustomKm((prev) => ({ ...prev, [sub]: e.target.value }))
                                  : setCustomPct((prev) => ({ ...prev, [sub]: e.target.value }))
                              }
                              placeholder={splitMode === "distance" ? distanceKm || "km" : "%"}
                              aria-label={`${splitMode === "distance" ? "Km" : "Percent"} for ${name}`}
                              className="w-12 bg-transparent text-right text-xs font-bold tabular-nums text-[var(--pt-ink)] focus:outline-none"
                            />
                            <span className="text-[10px] text-[var(--pt-faint)]">{splitMode === "distance" ? "km" : "%"}</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    {splitMode === "custom" ? (
                      <>
                        <span
                          className={`font-bold tabular-nums ${
                            Math.abs(pctTotal - 100) <= 0.01 ? "text-[var(--pt-ink)]" : "text-amber-600"
                          }`}
                        >
                          Total {pctTotal.toFixed(1)}%{Math.abs(pctTotal - 100) <= 0.01 ? " ✓" : " · needs 100%"}
                        </span>
                        <button
                          type="button"
                          tabIndex={splitOpen ? 0 : -1}
                          onClick={() => distributeEvenPct(selectedSubs)}
                          className="font-semibold text-[var(--pt-ink)]"
                        >
                          Split evenly
                        </button>
                      </>
                    ) : (
                      <>
                        <span className="font-semibold tabular-nums text-[var(--pt-mut)]">
                          Combined <strong className="text-[var(--pt-ink)]">{kmTotal.toFixed(1)} km</strong>
                        </span>
                        {distanceKm && (
                          <button
                            type="button"
                            tabIndex={splitOpen ? 0 : -1}
                            onClick={() => matchAllToTripKm(selectedSubs)}
                            className="font-semibold text-[var(--pt-ink)]"
                          >
                            Everyone {distanceKm} km
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>

          {error && (
            <p role="alert" className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 ptdark:bg-rose-500/15 ptdark:text-rose-300">
              {error}
            </p>
          )}

          <div className="sticky bottom-0 -mx-5 bg-gradient-to-t from-[var(--pt-card)] from-70% to-transparent px-5 pb-1 pt-3">
            {!editingTrip && (
              <p className="pb-2 text-center text-[11px] font-medium text-[var(--pt-mut)]">
                {activeGroup ? `In ${activeGroup.name}` : "Direct split · no group"}
              </p>
            )}
            <button
              type="submit"
              disabled={saving || selectedSubs.length === 0}
              className="pt-press w-full rounded-xl bg-[var(--pt-p)] py-3.5 text-sm font-semibold tabular-nums text-[var(--pt-onp)] shadow-lg disabled:opacity-50"
            >
              {saving
                ? "Saving to SplitEco…"
                : editingTrip
                  ? `Update trip · ${money(totalCost, currency)}`
                  : splitMode === "equal" && selectedSubs.length > 1
                    ? `Save trip · ${money(each, currency, true)} each`
                    : `Save trip · ${money(totalCost, currency)}`}
            </button>
          </div>
        </div>
      </form>
    </Sheet>
  );
}
