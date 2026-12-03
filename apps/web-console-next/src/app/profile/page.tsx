"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Car, CheckCircle2, ExternalLink, Fuel, LogOut, Moon, Plus, Star, Trash2, Zap } from "lucide-react";
import type { FuelType, PaytrolGroup, PaytrolProfile, PaytrolVehicle } from "@saas/contracts/paytrol";
import { Avatar } from "@/components/paytrol/Avatar";
import { MobileShell } from "@/components/paytrol/MobileShell";
import { PT_ACCENTS, usePaytrolTheme } from "@/components/paytrol/PaytrolTheme";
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
  const { theme, update } = usePaytrolTheme();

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

  const field =
    "mt-1 h-12 w-full rounded-full bg-[var(--pt-soft)] px-5 text-[15px] font-medium tabular-nums outline-none focus:ring-2 focus:ring-[var(--pt-ink)]";
  const chip = (on: boolean) =>
    `pt-pill h-10 justify-center text-[13px] ${on ? "pt-blk" : "bg-[var(--pt-soft)] shadow-none"}`;

  return (
    <MobileShell>
      <Toast message={toast} onDismiss={() => setToast(null)} />

      <header className="flex items-center justify-between pt-2">
        <h1 className="pt-title">Profile</h1>
        {profile?.splitecoWebUrl && (
          <a href={profile.splitecoWebUrl} target="_blank" rel="noreferrer" aria-label="Open SplitEco" className="pt-rb">
            <ExternalLink className="h-5 w-5" strokeWidth={1.8} />
          </a>
        )}
      </header>

      <section className="mt-5 flex items-center gap-3.5">
        <Avatar
          name={profile?.displayName || "Driver"}
          seed={profile?.splitecoSub || "me"}
          src={profile?.photoUrl ?? null}
          size="lg"
          highlight
        />
        <span className="min-w-0">
          <span className="block truncate text-lg font-semibold">{profile?.displayName || "Driver"}</span>
          {profile?.email && <span className="block truncate text-sm text-[var(--pt-mut)]">{profile.email}</span>}
          <span className="mt-0.5 flex items-center gap-1 text-xs text-[var(--pt-mut)]">
            <CheckCircle2 className="h-3.5 w-3.5" /> {profile?.splitecoConnected ? "Connected to SplitEco" : "SplitEco session active"}
          </span>
        </span>
      </section>

      <section id="vehicles" className="mt-6 scroll-mt-6">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Vehicles</h2>
          <button type="button" aria-label="Add vehicle" aria-expanded={addingVehicle} onClick={() => setAddingVehicle((v) => !v)} className="pt-pill h-8 px-3 text-[13px]">
            <Plus className="h-3.5 w-3.5" strokeWidth={2} /> Add
          </button>
        </div>

        {addingVehicle && (
          <form onSubmit={handleAddVehicle} className="mt-3 space-y-3 rounded-[26px] bg-[var(--pt-card)] p-4 shadow-[0_8px_28px_var(--pt-shadow)]">
            <input
              type="text"
              required
              value={vehName}
              onChange={(e) => setVehName(e.target.value)}
              placeholder="Name (e.g. Nexon EV)"
              aria-label="Vehicle name"
              maxLength={60}
              className={field.replace("mt-1 ", "")}
            />
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Fuel">
              {FUEL_TYPES.map((f) => (
                <button key={f.id} type="button" role="radio" aria-checked={vehFuel === f.id} onClick={() => setVehFuel(f.id)} className={chip(vehFuel === f.id)}>
                  {f.isEv ? <Zap className="h-3.5 w-3.5" /> : <Fuel className="h-3.5 w-3.5" />}
                  {f.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="px-2 text-xs text-[var(--pt-mut)]">{vehFuel === "electric" ? "km/kWh" : "km/L"}</span>
                <input type="number" step="0.1" min="0" value={vehMileage} onChange={(e) => setVehMileage(e.target.value)} placeholder={vehFuel === "electric" ? "7.5" : "15.0"} className={field} />
              </label>
              <label className="block">
                <span className="px-2 text-xs text-[var(--pt-mut)]">{sym}/{vehFuel === "electric" ? "kWh" : "L"}</span>
                <input type="number" step="0.01" min="0" value={vehPrice} onChange={(e) => setVehPrice(e.target.value)} placeholder={vehFuel === "electric" ? "12" : "105"} className={field} />
              </label>
            </div>
            <div className="flex gap-2">
              <button type="submit" disabled={savingVeh} className="pt-pill pt-blk h-12 flex-1 justify-center disabled:opacity-60">
                {savingVeh ? "Saving…" : "Save vehicle"}
              </button>
              <button type="button" onClick={() => setAddingVehicle(false)} className="pt-pill h-12 bg-[var(--pt-soft)] shadow-none">
                Cancel
              </button>
            </div>
          </form>
        )}

        {vehicles.length === 0 ? (
          <button type="button" onClick={() => setAddingVehicle(true)} className="mt-3 flex h-[110px] w-full flex-col items-center justify-center gap-2 rounded-[26px] border-[1.5px] border-dashed border-[var(--pt-mut)] text-sm font-medium text-[var(--pt-mut)]">
            <Car className="h-5 w-5" /> Add your first vehicle
          </button>
        ) : (
          <div className="mt-3 space-y-3">
            {vehicles.map((v) => {
              const isEv = v.fuelType === "electric";
              return (
                <div key={v.id} className="pt-glass flex items-center gap-3 p-4">
                  {v.isDefault && <span className="pt-aur -right-14 -bottom-20 h-[140px] w-[140px]" />}
                  <span className="relative grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--pt-card)]">
                    {isEv ? <Zap className="h-5 w-5" strokeWidth={1.8} /> : <Car className="h-5 w-5" strokeWidth={1.8} />}
                  </span>
                  <span className="relative min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 truncate text-base font-semibold">
                      {v.name}
                      {v.isDefault && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-[var(--pt-p)] px-2 py-0.5 text-[10px] font-semibold text-[var(--pt-onp)]">
                          <Star className="h-2.5 w-2.5 fill-current" /> Default
                        </span>
                      )}
                    </span>
                    <span className="block text-[13px] tabular-nums text-[var(--pt-mut)]">
                      <span className="capitalize">{v.fuelType}</span> ·{" "}
                      {v.defaultMileage > 0 ? `${v.defaultMileage} ${isEv ? "km/kWh" : "km/L"}` : "Auto mileage"} ·{" "}
                      {v.defaultPrice > 0 ? `${sym}${v.defaultPrice}/${isEv ? "kWh" : "L"}` : "Default rate"}
                    </span>
                  </span>
                  <span className="relative flex shrink-0 gap-1.5">
                    {!v.isDefault && (
                      <button type="button" onClick={() => void handleSetDefaultVehicle(v)} aria-label={`Make ${v.name} the default`} className="pt-rb h-9 w-9">
                        <Star className="h-4 w-4" strokeWidth={1.8} />
                      </button>
                    )}
                    <button type="button" onClick={() => void handleDeleteVehicle(v)} aria-label={`Delete ${v.name}`} className="pt-rb h-9 w-9">
                      <Trash2 className="h-4 w-4" strokeWidth={1.8} />
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="mt-6">
        <h2 className="text-base font-semibold">Look</h2>
        <div className="mt-3 flex items-center justify-between rounded-[26px] bg-[var(--pt-card)] px-4 py-3.5 shadow-[0_8px_28px_var(--pt-shadow)]">
          <span className="flex gap-2.5" role="group" aria-label="Accent colour">
            {PT_ACCENTS.map((c) => {
              const on = theme.accent.toLowerCase() === c.toLowerCase();
              return (
                <button
                  key={c}
                  type="button"
                  aria-label={`Accent ${c}`}
                  aria-pressed={on}
                  onClick={() => update({ accent: c })}
                  className={`h-8 w-8 rounded-full border border-[var(--pt-line)] ${on ? "ring-2 ring-[var(--pt-ink)] ring-offset-2 ring-offset-[var(--pt-card)]" : ""}`}
                  style={{ background: c }}
                />
              );
            })}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={theme.dark}
            aria-label="Dark mode"
            onClick={() => update({ dark: !theme.dark })}
            className="flex items-center gap-2 text-sm font-medium"
          >
            <Moon className="h-4 w-4" />
            <span className={`relative h-6 w-10 rounded-full transition ${theme.dark ? "bg-[var(--pt-p)]" : "bg-[var(--pt-line)]"}`}>
              <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${theme.dark ? "left-[18px]" : "left-0.5"}`} />
            </span>
          </button>
        </div>
      </section>

      <form onSubmit={save} className="mt-6 space-y-3 rounded-[26px] bg-[var(--pt-card)] p-4 shadow-[0_8px_28px_var(--pt-shadow)]">
        <h2 className="text-base font-semibold">Fuel defaults</h2>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Default fuel">
          {FUEL_TYPES.map((f) => (
            <button key={f.id} type="button" role="radio" aria-checked={fuelType === f.id} onClick={() => setFuelType(f.id)} className={chip(fuelType === f.id)}>
              {f.isEv && <Zap className="h-3.5 w-3.5" />}
              {f.label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="px-2 text-xs text-[var(--pt-mut)]">Currency</span>
            <select value={currency} onChange={(e) => setCurrency(e.target.value)} className={field}>
              {["INR", "USD", "EUR", "GBP"].map((c) => (
                <option key={c} value={c}>
                  {c} ({currencySymbol(c).trim()})
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="px-2 text-xs text-[var(--pt-mut)]">{sym}/{fuelType === "electric" ? "kWh" : "L"}</span>
            <input type="number" step="0.01" min="0" value={price} onChange={(e) => setPrice(e.target.value)} className={field} />
          </label>
        </div>
        {groups.length > 0 && (
          <label className="block">
            <span className="px-2 text-xs text-[var(--pt-mut)]">Default group</span>
            <select value={defaultGroupId} onChange={(e) => setDefaultGroupId(e.target.value)} className={field}>
              <option value="">Auto-match smallest group</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <button type="submit" disabled={saving} className="pt-pill pt-blk h-12 w-full justify-center disabled:opacity-60">
          {saving ? "Saving…" : "Save defaults"}
        </button>
      </form>

      <button type="button" onClick={signOut} className="pt-pill mt-5 mb-4 h-12 w-full justify-center text-[var(--pt-neg)]">
        <LogOut className="h-4 w-4" /> Sign out
      </button>
    </MobileShell>
  );
}
