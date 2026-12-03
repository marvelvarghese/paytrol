"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Car, CheckCircle2, ExternalLink, Fuel, LogOut, Plus, Star, Trash2, Zap } from "lucide-react";
import type { FuelType, PaytrolGroup, PaytrolProfile, PaytrolVehicle } from "@saas/contracts/paytrol";
import { Avatar } from "@/components/paytrol/Avatar";
import { MobileShell } from "@/components/paytrol/MobileShell";
import { Toast } from "@/components/paytrol/Toast";
import { createPaytrolApi, currencySymbol } from "@/lib/paytrol-api";
import { clearPaytrolCache, readPaytrolCache, writePaytrolCache } from "@/lib/paytrol-cache";
import { useSession } from "@/lib/session";

const FUEL_TYPES: Array<{ id: FuelType; label: string; isEv?: boolean }> = [
  { id: "petrol", label: "Petrol" },
  { id: "diesel", label: "Diesel" },
  { id: "electric", label: "Electric", isEv: true },
];

export default function ProfilePage() {
  const { target, token, setToken } = useSession();
  const router = useRouter();
  const api = React.useMemo(() => createPaytrolApi(target.url, token), [target.url, token]);

  const cachedProfile = React.useMemo(() => readPaytrolCache(token, "profile"), [token]);
  const cachedGroups = React.useMemo(() => readPaytrolCache(token, "allGroups"), [token]);
  const cachedVehicles = React.useMemo(() => readPaytrolCache(token, "vehicles"), [token]);

  const [profile, setProfile] = React.useState<PaytrolProfile | null>(() => cachedProfile);
  const [groups, setGroups] = React.useState<PaytrolGroup[]>(() => {
    if (!cachedGroups) return [];
    const set = new Set(cachedGroups.trackedIds);
    return cachedGroups.groups.filter((g) => set.has(g.id));
  });
  const [vehicles, setVehicles] = React.useState<PaytrolVehicle[]>(() => cachedVehicles ?? []);
  const [fuelType, setFuelType] = React.useState<FuelType>(() => cachedProfile?.defaultFuelType ?? "petrol");
  const [currency, setCurrency] = React.useState(() => cachedProfile?.currency ?? "INR");
  const [price, setPrice] = React.useState(() =>
    cachedProfile && cachedProfile.lastFuelPrice > 0 ? String(cachedProfile.lastFuelPrice) : "",
  );
  const [defaultGroupId, setDefaultGroupId] = React.useState(() => cachedProfile?.defaultGroupId ?? "");
  const [saving, setSaving] = React.useState(false);

  // Add vehicle form state
  const [addingVehicle, setAddingVehicle] = React.useState(false);
  const [vehName, setVehName] = React.useState("");
  const [vehFuel, setVehFuel] = React.useState<FuelType>("petrol");
  const [vehMileage, setVehMileage] = React.useState("");
  const [vehPrice, setVehPrice] = React.useState("");
  const [savingVeh, setSavingVeh] = React.useState(false);

  const [toast, setToast] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!token) return;
    Promise.all([
      api.getProfile(),
      api.listGroups().catch(() => [] as PaytrolGroup[]),
      api.listVehicles().catch(() => [] as PaytrolVehicle[]),
    ])
      .then(([p, g, v]) => {
        setProfile(p);
        setGroups(g);
        setVehicles(v);
        setFuelType(p.defaultFuelType);
        setCurrency(p.currency);
        setPrice(p.lastFuelPrice > 0 ? String(p.lastFuelPrice) : "");
        setDefaultGroupId(p.defaultGroupId ?? "");
        writePaytrolCache(token, "profile", p);
        writePaytrolCache(token, "vehicles", v);
      })
      .catch(() => {});
  }, [api, token]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await api.updateProfile({
        defaultFuelType: fuelType,
        currency,
        lastFuelPrice: Number(price) || 0,
        defaultGroupId: defaultGroupId || null,
      });
      setProfile(updated);
      writePaytrolCache(token, "profile", updated);
      setToast("Fuel defaults saved");
    } finally {
      setSaving(false);
    }
  };

  const handleAddVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vehName.trim()) return;
    setSavingVeh(true);
    try {
      const created = await api.createVehicle({
        name: vehName.trim(),
        fuelType: vehFuel,
        defaultMileage: Number(vehMileage) || 0,
        defaultPrice: Number(vehPrice) || (vehFuel === "electric" ? 12 : Number(price) || 105),
      });
      setVehicles((prev) => {
        const next = created.isDefault
          ? [created, ...prev.map((v) => ({ ...v, isDefault: false }))]
          : [...prev, created];
        writePaytrolCache(token, "vehicles", next);
        return next;
      });
      setVehName("");
      setVehMileage("");
      setVehPrice("");
      setAddingVehicle(false);
      setToast(`Saved "${created.name}"`);
    } finally {
      setSavingVeh(false);
    }
  };

  const handleSetDefaultVehicle = async (veh: PaytrolVehicle) => {
    const updated = await api.updateVehicle(veh.id, { isDefault: true });
    setVehicles((prev) => {
      const next = prev
        .map((v) => (v.id === updated.id ? updated : { ...v, isDefault: false }))
        .sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
      writePaytrolCache(token, "vehicles", next);
      return next;
    });
    setToast(`Default vehicle: ${veh.name}`);
  };

  const handleDeleteVehicle = async (veh: PaytrolVehicle) => {
    if (!window.confirm(`Remove "${veh.name}" from your saved vehicles?`)) return;
    await api.deleteVehicle(veh.id);
    const refreshed = await api.listVehicles().catch(() => vehicles.filter((v) => v.id !== veh.id));
    setVehicles(refreshed);
    writePaytrolCache(token, "vehicles", refreshed);
    setToast(`Removed "${veh.name}"`);
  };

  const signOut = () => {
    clearPaytrolCache(token);
    setToken(null);
    router.replace("/");
  };

  const sym = currencySymbol(currency);

  return (
    <MobileShell>
      <Toast message={toast} onDismiss={() => setToast(null)} />

      <div className="space-y-4">
        <header className="pt-1">
          <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Profile</h1>
          <p className="text-xs text-slate-500">SplitEco account, saved vehicles &amp; defaults</p>
        </header>

        <section className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
          <div className="flex items-center gap-3 min-w-0">
            <Avatar
              name={profile?.displayName || "Driver"}
              seed={profile?.splitecoSub || "me"}
              src={profile?.photoUrl ?? null}
              size="lg"
              highlight
            />
            <div className="min-w-0">
              <p className="truncate text-base font-bold text-slate-900">{profile?.displayName || "Driver"}</p>
              {profile?.email && <p className="truncate text-xs text-slate-500">{profile.email}</p>}
              <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#166534]">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {profile?.splitecoConnected ? "Connected to SplitEco" : "SplitEco session active"}
              </p>
            </div>
          </div>
          {profile?.splitecoWebUrl && (
            <a
              href={profile.splitecoWebUrl}
              target="_blank"
              rel="noreferrer"
              className="shrink-0 rounded-xl bg-slate-100 p-2.5 text-slate-700 transition active:scale-95 hover:bg-slate-200"
              aria-label="Open SplitEco"
            >
              <ExternalLink className="h-4 w-4" />
            </a>
          )}
        </section>

        {/* My Vehicles manager (multi-vehicle including Electric) */}
        <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Car className="h-4 w-4 text-[#166534]" />
              <h2 className="text-sm font-bold text-slate-800">My Vehicles</h2>
            </div>
            <button
              type="button"
              onClick={() => setAddingVehicle((v) => !v)}
              className="inline-flex items-center gap-1 rounded-xl bg-emerald-50 px-3 py-1.5 text-xs font-bold text-[#166534] transition active:scale-95 hover:bg-emerald-100"
            >
              <Plus className="h-3.5 w-3.5" /> Add vehicle
            </button>
          </div>

          {addingVehicle && (
            <form onSubmit={handleAddVehicle} className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <input
                type="text"
                required
                value={vehName}
                onChange={(e) => setVehName(e.target.value)}
                placeholder="Vehicle name (e.g. Nexon EV, Swift)"
                maxLength={60}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium outline-none focus:border-[#166534]"
              />
              <div className="grid grid-cols-3 gap-1.5">
                {FUEL_TYPES.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setVehFuel(f.id)}
                    className={`inline-flex items-center justify-center gap-1 rounded-xl border py-2 text-xs font-bold transition ${
                      vehFuel === f.id
                        ? "border-[#166534] bg-emerald-50 text-[#166534]"
                        : "border-slate-200 bg-white text-slate-600"
                    }`}
                  >
                    {f.isEv ? <Zap className="h-3 w-3" /> : <Fuel className="h-3 w-3" />}
                    {f.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-[10px] font-semibold text-slate-500">
                    Default {vehFuel === "electric" ? "efficiency (km/kWh)" : "mileage (km/L)"}
                  </span>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={vehMileage}
                    onChange={(e) => setVehMileage(e.target.value)}
                    placeholder={vehFuel === "electric" ? "7.5" : "15.0"}
                    className="mt-0.5 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold tabular-nums outline-none focus:border-[#166534]"
                  />
                </label>
                <label className="block">
                  <span className="text-[10px] font-semibold text-slate-500">
                    Default rate ({sym}/{vehFuel === "electric" ? "kWh" : "L"})
                  </span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={vehPrice}
                    onChange={(e) => setVehPrice(e.target.value)}
                    placeholder={vehFuel === "electric" ? "12" : "105"}
                    className="mt-0.5 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold tabular-nums outline-none focus:border-[#166534]"
                  />
                </label>
              </div>
              <div className="flex gap-2 pt-0.5">
                <button
                  type="submit"
                  disabled={savingVeh}
                  className="rounded-xl bg-[#166534] px-3.5 py-2 text-xs font-bold text-white disabled:opacity-60"
                >
                  {savingVeh ? "Saving…" : "Save vehicle"}
                </button>
                <button
                  type="button"
                  onClick={() => setAddingVehicle(false)}
                  className="rounded-xl bg-white px-3.5 py-2 text-xs font-medium text-slate-600"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {vehicles.length === 0 ? (
            <p className="text-xs text-slate-500">
              Save your cars or EVs here so you can switch vehicles in one tap when splitting a trip.
            </p>
          ) : (
            <div className="space-y-2">
              {vehicles.map((v) => {
                const isEv = v.fuelType === "electric";
                return (
                  <div
                    key={v.id}
                    className={`flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 ${
                      v.isDefault ? "border-[#166534]/35 bg-emerald-50/40" : "border-slate-200/80 bg-slate-50/60"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-sm font-bold text-slate-900">{v.name}</p>
                        <span
                          className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                            isEv ? "bg-sky-100 text-sky-800" : "bg-emerald-100 text-[#166534]"
                          }`}
                        >
                          {isEv && <Zap className="h-2.5 w-2.5" />}
                          {v.fuelType}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        {v.defaultMileage > 0 ? `${v.defaultMileage} ${isEv ? "km/kWh" : "km/L"}` : "Auto mileage"} ·{" "}
                        {v.defaultPrice > 0 ? `${sym}${v.defaultPrice}/${isEv ? "kWh" : "L"}` : "Default rate"}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {!v.isDefault ? (
                        <button
                          type="button"
                          onClick={() => void handleSetDefaultVehicle(v)}
                          title="Set as default vehicle"
                          className="rounded-lg bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 border border-slate-200 hover:border-[#166534] hover:text-[#166534]"
                        >
                          Set default
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-[#166534] px-2 py-0.5 text-[10px] font-bold text-white">
                          <Star className="h-2.5 w-2.5 fill-current" /> Default
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDeleteVehicle(v)}
                        aria-label={`Delete ${v.name}`}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <form onSubmit={save} className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs space-y-4">
          <h2 className="text-sm font-bold text-slate-800">Fallback fuel defaults</h2>

          <div className="grid grid-cols-3 gap-2">
            {FUEL_TYPES.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFuelType(f.id)}
                className={`inline-flex items-center justify-center gap-1 rounded-xl border py-2.5 text-xs font-bold transition active:scale-[0.98] ${
                  fuelType === f.id
                    ? "border-[#166534] bg-emerald-50 text-[#166534]"
                    : "border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300"
                }`}
              >
                {f.isEv && <Zap className="h-3.5 w-3.5" />}
                {f.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs font-semibold text-slate-600">Currency</span>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-semibold outline-none focus:border-[#166534]"
              >
                {["INR", "USD", "EUR", "GBP"].map((c) => (
                  <option key={c} value={c}>
                    {c} ({currencySymbol(c).trim()})
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-xs font-semibold text-slate-600">
                Rate ({sym}/{fuelType === "electric" ? "kWh" : "L"})
              </span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-bold tabular-nums outline-none focus:border-[#166534] focus:bg-white"
              />
            </label>
          </div>

          {groups.length > 0 && (
            <label className="block">
              <span className="text-xs font-semibold text-slate-600">Default SplitEco group</span>
              <select
                value={defaultGroupId}
                onChange={(e) => setDefaultGroupId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-medium outline-none focus:border-[#166534]"
              >
                <option value="">Auto-match smallest group</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-2xl bg-[#166534] py-3 text-sm font-bold text-white shadow-sm transition active:scale-[0.99] hover:bg-[#15803d] disabled:opacity-60"
          >
            {saving ? "Saving…" : "Save defaults"}
          </button>
        </form>

        <button
          type="button"
          onClick={signOut}
          className="flex w-full items-center justify-center gap-2 rounded-2xl border border-slate-200/90 bg-white py-3.5 text-sm font-semibold text-red-600 shadow-xs transition active:scale-[0.99] hover:bg-red-50/40"
        >
          <LogOut className="h-4 w-4" /> Sign out
        </button>
      </div>
    </MobileShell>
  );
}
