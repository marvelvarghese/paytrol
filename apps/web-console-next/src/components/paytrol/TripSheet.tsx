"use client";

import * as React from "react";
import { AlertTriangle, Check, ChevronDown, ChevronUp, Plus, X } from "lucide-react";
import type {
  PaytrolExtractionResult,
  PaytrolGroup,
  PaytrolProfile,
  PaytrolTrip,
  SplitMode,
} from "@saas/contracts/paytrol";
import { createPaytrolApi, currencySymbol, formatMoney } from "@/lib/paytrol-api";
import { useSession } from "@/lib/session";

interface TripSheetProps {
  open: boolean;
  onClose: () => void;
  profile: PaytrolProfile | null;
  groups: PaytrolGroup[];
  onGroupsChanged: () => void;
  onSaved: (trip: PaytrolTrip) => void;
  extraction?: PaytrolExtractionResult | null;
  localPreviewUrl?: string | null;
  editingTrip?: PaytrolTrip | null;
}

export function TripSheet({
  open,
  onClose,
  profile,
  groups,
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
  const [groupId, setGroupId] = React.useState("");
  const [selectedSubs, setSelectedSubs] = React.useState<string[]>([]);
  const [splitMode, setSplitMode] = React.useState<SplitMode>("equal");
  const [customPct, setCustomPct] = React.useState<Record<string, string>>({});
  const [photoExpanded, setPhotoExpanded] = React.useState(false);

  const [addingRider, setAddingRider] = React.useState(false);
  const [newRiderName, setNewRiderName] = React.useState("");
  const [newRiderEmail, setNewRiderEmail] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setError(null);
    setAddingRider(false);
    setPhotoExpanded(false);

    if (editingTrip) {
      setDistanceKm(String(editingTrip.distanceKm));
      setAvgMileageKmpl(String(editingTrip.avgMileageKmpl));
      setFuelPrice(String(editingTrip.fuelPricePerLiter));
      setTripName(editingTrip.name ?? "");
      setTripDate(editingTrip.tripDate ?? "");
      setGroupId(editingTrip.splitecoGroupId);
      setSplitMode("equal");
      setSelectedSubs(editingTrip.participants.map((p) => p.sub));
      return;
    }

    setDistanceKm(extraction && extraction.distanceKm > 0 ? String(extraction.distanceKm) : "");
    setAvgMileageKmpl(extraction && extraction.avgMileageKmpl > 0 ? String(extraction.avgMileageKmpl) : "");
    setFuelPrice(profile && profile.lastFuelPrice > 0 ? String(profile.lastFuelPrice) : "105");
    setTripName("");
    setTripDate("");
    setSplitMode("equal");
    const defaultG =
      (profile?.defaultGroupId && groups.find((g) => g.id === profile.defaultGroupId)?.id) ||
      groups[0]?.id ||
      "";
    setGroupId(defaultG);
  }, [open, editingTrip, extraction, profile, groups]);

  const activeGroup = React.useMemo(() => groups.find((g) => g.id === groupId) ?? null, [groups, groupId]);

  React.useEffect(() => {
    if (!open || editingTrip || !activeGroup) return;
    setSelectedSubs(activeGroup.members.map((m) => m.userId));
  }, [open, editingTrip, activeGroup]);

  if (!open) return null;

  const dist = Number(distanceKm) || 0;
  const mil = Number(avgMileageKmpl) || 0;
  const price = Number(fuelPrice) || 0;
  const fuelUsedLiters = dist > 0 && mil > 0 ? Math.round((dist / mil) * 1000) / 1000 : 0;
  const totalCost = Math.round(fuelUsedLiters * price * 100) / 100;
  const currency = profile?.currency || "INR";
  const sym = currencySymbol(currency);

  const previewUrl = localPreviewUrl || extraction?.photoUrl || editingTrip?.photoUrl || null;
  const lowConfidence =
    !editingTrip &&
    extraction &&
    (extraction.manualFallback ||
      extraction.confidenceDistance === "low" ||
      extraction.confidenceMileage === "low");

  const toggleSub = (sub: string) => {
    setSelectedSubs((prev) => (prev.includes(sub) ? prev.filter((s) => s !== sub) : [...prev, sub]));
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
      if (added) setSelectedSubs((prev) => [...prev, added.userId]);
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
    if (!groupId) {
      setError("Choose or create a SplitEco group first.");
      return;
    }
    if (selectedSubs.length === 0) {
      setError("Select at least one rider.");
      return;
    }

    let participantsPayload: Array<{ sub: string; customPercentage?: number | null }>;
    if (splitMode === "custom" && !editingTrip) {
      const pcts = selectedSubs.map((sub) => Number(customPct[sub] || 0));
      const sum = pcts.reduce((a, b) => a + b, 0);
      if (Math.abs(sum - 100) > 0.01) {
        setError(`Custom split percentages must total 100% (currently ${sum.toFixed(1)}%).`);
        return;
      }
      participantsPayload = selectedSubs.map((sub, i) => ({ sub, customPercentage: pcts[i] ?? 0 }));
    } else {
      participantsPayload = selectedSubs.map((sub) => ({ sub }));
    }

    setSaving(true);
    try {
      const saved = editingTrip
        ? await api.updateTrip(editingTrip.id, {
            distanceKm: dist,
            avgMileageKmpl: mil,
            fuelPricePerLiter: price,
            participants: participantsPayload,
            name: tripName.trim() || null,
            tripDate: tripDate || null,
          })
        : await api.createTrip({
            splitecoGroupId: groupId,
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
                onChange={(e) => setDistanceKm(e.target.value)}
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
                  ? `${formatMoney(totalCost / selectedSubs.length, currency)} / person`
                  : "Pick riders"}
              </p>
            </div>
          </div>

          {/* Trip name & date */}
          <div className="grid grid-cols-5 gap-2">
            <input
              type="text"
              value={tripName}
              onChange={(e) => setTripName(e.target.value)}
              placeholder="Trip label (e.g. Goa drive)"
              maxLength={80}
              className="col-span-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900"
            />
            <input
              type="date"
              value={tripDate}
              onChange={(e) => setTripDate(e.target.value)}
              className="col-span-2 rounded-xl border border-slate-200 bg-white px-2.5 py-2.5 text-xs text-slate-700"
            />
          </div>

          {/* SplitEco group selector */}
          <div className="rounded-2xl bg-white p-3 shadow-sm space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">SplitEco group</span>
              {!editingTrip && (
                <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setSplitMode("equal")}
                    className={`rounded-md px-2.5 py-1 font-medium ${splitMode === "equal" ? "bg-white text-[#166534] shadow-sm" : "text-slate-500"}`}
                  >
                    Equal
                  </button>
                  <button
                    type="button"
                    onClick={() => setSplitMode("custom")}
                    className={`rounded-md px-2.5 py-1 font-medium ${splitMode === "custom" ? "bg-white text-[#166534] shadow-sm" : "text-slate-500"}`}
                  >
                    Custom %
                  </button>
                </div>
              )}
            </div>

            {groups.length === 0 ? (
              <p className="text-xs text-slate-500">
                No SplitEco groups yet. Create one on the <strong>Groups</strong> tab first.
              </p>
            ) : (
              <select
                value={groupId}
                disabled={Boolean(editingTrip)}
                onChange={(e) => setGroupId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-medium text-slate-900"
              >
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} ({g.members.length} members)
                  </option>
                ))}
              </select>
            )}

            {activeGroup && (
              <div className="space-y-1.5 pt-1">
                {activeGroup.members.map((m) => {
                  const checked = selectedSubs.includes(m.userId);
                  const isMe = profile?.splitecoSub === m.userId;
                  return (
                    <div
                      key={m.userId}
                      className={`flex items-center justify-between rounded-xl border px-3 py-2 transition ${
                        checked ? "border-[#166534]/40 bg-emerald-50/60" : "border-slate-200 bg-white"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleSub(m.userId)}
                        className="flex flex-1 items-center gap-2.5 text-left"
                      >
                        <span
                          className={`flex h-5 w-5 items-center justify-center rounded-md border ${
                            checked ? "border-[#166534] bg-[#166534] text-white" : "border-slate-300"
                          }`}
                        >
                          {checked && <Check className="h-3.5 w-3.5" />}
                        </span>
                        <span className="text-sm font-medium text-slate-900">
                          {m.displayName} {isMe && <span className="text-xs text-[#166534]">(You)</span>}
                        </span>
                      </button>
                      {checked && splitMode === "custom" && !editingTrip && (
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="1"
                          value={customPct[m.userId] ?? ""}
                          onChange={(e) => setCustomPct((prev) => ({ ...prev, [m.userId]: e.target.value }))}
                          placeholder="%"
                          className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-right text-xs font-semibold"
                        />
                      )}
                    </div>
                  );
                })}

                {!addingRider ? (
                  <button
                    type="button"
                    onClick={() => setAddingRider(true)}
                    className="inline-flex items-center gap-1.5 pt-1 text-xs font-semibold text-[#166534]"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add rider to {activeGroup.name}
                  </button>
                ) : (
                  <div className="mt-2 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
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

          {error && (
            <p className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs font-medium text-red-700">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-2xl bg-[#166534] py-3.5 text-sm font-bold text-white shadow-md active:scale-[0.99] disabled:opacity-60"
          >
            {saving ? "Syncing to SplitEco…" : editingTrip ? "Save changes" : "Confirm & split to SplitEco"}
          </button>
        </form>
      </div>
    </div>
  );
}
