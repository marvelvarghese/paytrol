"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Car, CheckCircle2, ExternalLink, Fuel, Gauge, LogOut, MonitorSmartphone, Moon, Pencil, Sun, Trash2, Zap } from "lucide-react";
import type { FuelType, PaytrolGroup, PaytrolProfile, PaytrolVehicle } from "@saas/contracts/paytrol";
import { Avatar } from "@/components/paytrol/Avatar";
import { MobileShell } from "@/components/paytrol/MobileShell";
import { usePaytrolTheme } from "@/components/paytrol/PaytrolTheme";
import { NotificationSettings } from "@/components/paytrol/NotificationSettings";
import { disablePush } from "@/lib/paytrol-push";
import { Sheet } from "@/components/paytrol/Sheet";
import { Toast } from "@/components/paytrol/Toast";
import { createPaytrolApi, currencySymbol } from "@/lib/paytrol-api";
import { clearPaytrolCache, readPaytrolCache, writePaytrolCache } from "@/lib/paytrol-cache";
import { useSession } from "@/lib/session";

const FUEL_TYPES: Array<{ id: FuelType; label: string; isEv?: boolean }> = [
  { id: "petrol", label: "Petrol" },
  { id: "diesel", label: "Diesel" },
  { id: "electric", label: "Electric", isEv: true },
];

type EditFocus = "price" | "mileage" | "name";

export default function ProfilePage() {
  const { target, token, setToken } = useSession();
  const router = useRouter();
  const api = React.useMemo(() => createPaytrolApi(target.url, token), [target.url, token]);
  const { theme, setMode } = usePaytrolTheme();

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

  // Add vehicle sheet
  const [addingVehicle, setAddingVehicle] = React.useState(false);
  const [vehName, setVehName] = React.useState("");
  const [vehFuel, setVehFuel] = React.useState<FuelType>("petrol");
  const [vehMileage, setVehMileage] = React.useState("");
  const [vehPrice, setVehPrice] = React.useState("");
  const [savingVeh, setSavingVeh] = React.useState(false);

  // Edit vehicle sheet
  const [editing, setEditing] = React.useState<PaytrolVehicle | null>(null);
  const [editFocus, setEditFocus] = React.useState<EditFocus>("price");
  const [editName, setEditName] = React.useState("");
  const [editMileage, setEditMileage] = React.useState("");
  const [editPrice, setEditPrice] = React.useState("");
  const [savingEdit, setSavingEdit] = React.useState(false);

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
      setToast(`Added ${created.name}`);
    } finally {
      setSavingVeh(false);
    }
  };

  const handleSetDefaultVehicle = async (veh: PaytrolVehicle) => {
    const before = vehicles;
    // Optimistic: the deck reshuffles at once, the server catches up.
    setVehicles((prev) => prev.map((v) => ({ ...v, isDefault: v.id === veh.id })));
    try {
      const updated = await api.updateVehicle(veh.id, { isDefault: true });
      setVehicles((prev) => {
        const next = prev.map((v) => (v.id === updated.id ? updated : { ...v, isDefault: false }));
        writePaytrolCache(token, "vehicles", next);
        return next;
      });
      setToast(`Default: ${veh.name}`);
    } catch {
      setVehicles(before);
      setToast("Could not change the default vehicle");
    }
  };

  const handleDeleteVehicle = async (veh: PaytrolVehicle) => {
    if (!window.confirm(`Remove "${veh.name}" from your saved vehicles?`)) return;
    await api.deleteVehicle(veh.id);
    const refreshed = await api.listVehicles().catch(() => vehicles.filter((v) => v.id !== veh.id));
    setVehicles(refreshed);
    writePaytrolCache(token, "vehicles", refreshed);
    setEditing(null);
    setToast(`Removed ${veh.name}`);
  };

  const openEdit = (veh: PaytrolVehicle, focus: EditFocus) => {
    setEditing(veh);
    setEditFocus(focus);
    setEditName(veh.name);
    setEditMileage(veh.defaultMileage > 0 ? String(veh.defaultMileage) : "");
    setEditPrice(veh.defaultPrice > 0 ? String(veh.defaultPrice) : "");
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSavingEdit(true);
    try {
      const updated = await api.updateVehicle(editing.id, {
        name: editName.trim() || editing.name,
        defaultMileage: Number(editMileage) || 0,
        defaultPrice: Number(editPrice) || 0,
      });
      setVehicles((prev) => {
        const next = prev.map((v) => (v.id === updated.id ? updated : v));
        writePaytrolCache(token, "vehicles", next);
        return next;
      });
      setEditing(null);
      setToast(`Updated ${updated.name}`);
    } catch {
      setToast("Could not update the vehicle");
    } finally {
      setSavingEdit(false);
    }
  };

  const [signingOut, setSigningOut] = React.useState(false);
  const signOut = async () => {
    setSigningOut(true);
    // Stop this phone getting the account's pushes once signed out (a shared
    // phone would otherwise keep showing names and amounts). Bounded, so a
    // slow network never traps the person signed in.
    await Promise.race([disablePush(api).catch(() => undefined), new Promise((r) => setTimeout(r, 2500))]);
    clearPaytrolCache(token);
    setToken(null);
    router.replace("/");
  };

  const sym = currencySymbol(currency);
  const defV = vehicles.find((v) => v.isDefault) ?? vehicles[0] ?? null;
  const others = vehicles.filter((v) => v.id !== defV?.id);
  const unit = (v: PaytrolVehicle) => (v.fuelType === "electric" ? "kWh" : "L");

  const chip = (on: boolean) =>
    `pt-press flex h-10 items-center justify-center gap-1.5 rounded-xl text-[13px] font-semibold ${
      on ? "bg-[var(--pt-p)] text-[var(--pt-onp)]" : "bg-[var(--pt-soft)] text-[var(--pt-mut)]"
    }`;
  const label = "mb-1 block text-[11px] font-semibold text-[var(--pt-mut)]";

  return (
    <MobileShell scroll>
      <Toast message={toast} onDismiss={() => setToast(null)} />

      <header className="mb-4 flex items-center justify-between">
        <h1 className="pt-title">Vehicles</h1>
        <button type="button" onClick={() => setAddingVehicle(true)} className="pt-btn">
          + Add vehicle
        </button>
      </header>

      <section id="vehicles" className="scroll-mt-6" aria-label="Vehicles">
        {!defV ? (
          <button
            type="button"
            onClick={() => setAddingVehicle(true)}
            className="pt-press flex h-[150px] w-full flex-col items-center justify-center gap-2 rounded-2xl border-[1.5px] border-dashed border-[var(--pt-faint)] text-sm font-semibold text-[var(--pt-mut)]"
          >
            <Car className="h-5 w-5" /> Add your first vehicle
          </button>
        ) : (
          <div className="relative pb-5" style={{ paddingTop: Math.min(others.length, 2) * 22 + 6 }}>
            {others.slice(0, 2).map((ov, i) => (
              <button
                key={ov.id}
                type="button"
                onClick={() => void handleSetDefaultVehicle(ov)}
                aria-label={`Make ${ov.name} the default`}
                style={{ top: i * 22, left: (2 - i) * 10, right: (2 - i) * 10 }}
                className="pt-press absolute flex h-16 items-start justify-between rounded-t-2xl border border-white/80 bg-white/65 px-5 pt-2.5 text-xs font-semibold text-[var(--pt-mut)] shadow-sm backdrop-blur-md transition-transform duration-300 hover:-translate-y-1 ptdark:border-white/10 ptdark:bg-white/10"
              >
                <span className="truncate">{ov.name}</span>
                <span className="capitalize">{ov.fuelType === "electric" ? "EV" : ov.fuelType}</span>
              </button>
            ))}

            <div key={defV.id} className="pt-iri pt-pop relative z-10 p-5 shadow-xl">
              <div className="mb-6 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white text-[var(--pt-ink)] shadow-sm ptdark:bg-white/15">
                    {defV.fuelType === "electric" ? <Zap className="h-4 w-4" /> : <Car className="h-4 w-4" />}
                  </span>
                  <span className="pt-display truncate text-lg font-bold">{defV.name}</span>
                </div>
                <span className="shrink-0 rounded-lg border border-slate-200/70 bg-white/90 px-3 py-1 text-[11px] font-semibold text-slate-700 ptdark:border-white/10 ptdark:bg-white/15 ptdark:text-slate-200">
                  ★ Default
                </span>
              </div>
              <div className="flex items-end justify-between">
                <div>
                  <span className="block text-xs text-[var(--pt-mut)]">{defV.fuelType === "electric" ? "Efficiency" : "Mileage"}</span>
                  <span className="pt-money text-2xl">
                    {defV.defaultMileage > 0
                      ? `${defV.defaultMileage} ${defV.fuelType === "electric" ? "km/kWh" : "km/L"}`
                      : "Auto"}
                  </span>
                </div>
                <span className="pt-display text-sm font-bold uppercase tracking-wider text-[var(--pt-ink)]">
                  {defV.fuelType === "electric" ? "EV" : defV.fuelType}
                </span>
              </div>
              <div className="mt-3 flex items-center justify-between border-t border-slate-200/60 pt-2.5 text-xs tabular-nums text-[var(--pt-mut)] ptdark:border-white/10">
                <span>
                  {defV.name} · {defV.defaultPrice > 0 ? `${sym}${defV.defaultPrice.toFixed(2)}/${unit(defV)}` : "Default rate"}
                </span>
                <span>{vehicles.length} saved</span>
              </div>
            </div>
          </div>
        )}

        {defV && (
          <div className="grid grid-cols-3 gap-2.5 py-3 text-center">
            {(
              [
                { focus: "price", text: "Fuel price", Icon: Fuel },
                { focus: "mileage", text: "Mileage", Icon: Gauge },
                { focus: "name", text: "Rename", Icon: Pencil },
              ] as const
            ).map(({ focus, text, Icon }) => (
              <button
                key={focus}
                type="button"
                onClick={() => openEdit(defV, focus)}
                className="pt-press flex flex-col items-center gap-1.5 rounded-xl border border-[var(--pt-raise-line)] bg-[var(--pt-raise)] py-3 text-[var(--pt-ink)] shadow-sm"
              >
                <Icon className="h-5 w-5" />
                <span className="text-xs font-semibold">{text}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="my-2 rounded-2xl border border-[var(--pt-raise-line)] bg-[var(--pt-card)] p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between gap-3">
          <p className="pt-display text-sm font-bold">Appearance</p>
          <p className="text-xs text-[var(--pt-mut)]">
            {theme.mode === "system" ? `Following your phone · ${theme.dark ? "dark" : "light"}` : theme.dark ? "Dark" : "Light"}
          </p>
        </div>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--pt-soft)] p-1" role="radiogroup" aria-label="Appearance">
          {(
            [
              { mode: "light", label: "Light", Icon: Sun },
              { mode: "dark", label: "Dark", Icon: Moon },
              { mode: "system", label: "Auto", Icon: MonitorSmartphone },
            ] as const
          ).map(({ mode, label: text, Icon }) => {
            const on = theme.mode === mode;
            return (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setMode(mode)}
                className={`pt-press flex h-10 items-center justify-center gap-1.5 rounded-lg text-[13px] font-semibold transition-colors ${
                  on ? "bg-[var(--pt-card)] text-[var(--pt-ink)] shadow-sm ptdark:bg-[#3a3a3f]" : "text-[var(--pt-mut)]"
                }`}
              >
                <Icon className="h-4 w-4" />
                {text}
              </button>
            );
          })}
        </div>
      </section>

      <NotificationSettings className="my-3" />

      <form onSubmit={save} className="mt-3 space-y-3 rounded-2xl border border-[var(--pt-raise-line)] bg-[var(--pt-card)] p-4 shadow-sm">
        <h2 className="pt-display text-sm font-bold">Fuel defaults</h2>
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
            <span className={label}>Currency</span>
            <select value={currency} onChange={(e) => setCurrency(e.target.value)} className="pt-field">
              {["INR", "USD", "EUR", "GBP"].map((c) => (
                <option key={c} value={c}>
                  {c} ({currencySymbol(c).trim()})
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className={label}>
              {sym}/{fuelType === "electric" ? "kWh" : "L"}
            </span>
            <input type="number" step="0.01" min="0" value={price} onChange={(e) => setPrice(e.target.value)} className="pt-field tabular-nums" />
          </label>
        </div>
        {groups.length > 0 && (
          <label className="block">
            <span className={label}>Default group</span>
            <select value={defaultGroupId} onChange={(e) => setDefaultGroupId(e.target.value)} className="pt-field">
              <option value="">Auto-match smallest group</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <button type="submit" disabled={saving} className="pt-btn pt-primary h-12 w-full text-sm disabled:opacity-60">
          {saving ? "Saving…" : "Save defaults"}
        </button>
      </form>

      <section className="mt-3 flex items-center gap-3 rounded-2xl border border-[var(--pt-raise-line)] bg-[var(--pt-card)] p-4 shadow-sm">
        <Avatar name={profile?.displayName || "Driver"} seed={profile?.splitecoSub || "me"} src={profile?.photoUrl ?? null} size="md" highlight />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-bold">{profile?.displayName || "Driver"}</span>
          <span className="flex items-center gap-1 truncate text-xs text-[var(--pt-mut)]">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--pt-pos)]" />
            {profile?.email || (profile?.splitecoConnected ? "Connected to SplitEco" : "SplitEco session active")}
          </span>
        </span>
        {profile?.splitecoWebUrl && (
          <a href={profile.splitecoWebUrl} target="_blank" rel="noreferrer" aria-label="Open SplitEco" className="pt-rb pt-tint">
            <ExternalLink className="h-4 w-4" />
          </a>
        )}
      </section>

      <button type="button" disabled={signingOut} onClick={() => void signOut()} className="pt-btn mt-3 mb-2 h-12 w-full text-sm text-[var(--pt-neg)] disabled:opacity-60">
        <LogOut className="h-4 w-4" /> {signingOut ? "Signing out…" : "Sign out"}
      </button>

      <Sheet open={addingVehicle} onClose={() => setAddingVehicle(false)} title="Add vehicle">
        <form onSubmit={handleAddVehicle} className="space-y-3">
          <input
            type="text"
            required
            value={vehName}
            onChange={(e) => setVehName(e.target.value)}
            placeholder="Vehicle name"
            aria-label="Vehicle name"
            maxLength={60}
            className="pt-field"
          />
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Fuel">
            {FUEL_TYPES.map((f) => (
              <button key={f.id} type="button" role="radio" aria-checked={vehFuel === f.id} onClick={() => setVehFuel(f.id)} className={chip(vehFuel === f.id)}>
                {f.isEv ? <Zap className="h-3.5 w-3.5" /> : <Fuel className="h-3.5 w-3.5" />}
                {f.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <label className="block">
              <span className={label}>{vehFuel === "electric" ? "km/kWh" : "km/L"}</span>
              <input type="number" step="0.1" min="0" value={vehMileage} onChange={(e) => setVehMileage(e.target.value)} placeholder={vehFuel === "electric" ? "7.5" : "15.0"} className="pt-field tabular-nums" />
            </label>
            <label className="block">
              <span className={label}>
                {sym}/{vehFuel === "electric" ? "kWh" : "L"}
              </span>
              <input type="number" step="0.01" min="0" value={vehPrice} onChange={(e) => setVehPrice(e.target.value)} placeholder={vehFuel === "electric" ? "12" : "105"} className="pt-field tabular-nums" />
            </label>
          </div>
          <button type="submit" disabled={savingVeh || !vehName.trim()} className="pt-btn pt-primary h-12 w-full text-sm disabled:opacity-60">
            {savingVeh ? "Saving…" : "Save vehicle"}
          </button>
        </form>
      </Sheet>

      <Sheet open={Boolean(editing)} onClose={() => setEditing(null)} title={`Edit ${editing?.name ?? "vehicle"}`}>
        {editing && (
          <form onSubmit={saveEdit} className="space-y-3">
            <label className="block">
              <span className={label}>Name</span>
              <input type="text" autoFocus={editFocus === "name"} value={editName} onChange={(e) => setEditName(e.target.value)} maxLength={60} className="pt-field" />
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="block">
                <span className={label}>{editing.fuelType === "electric" ? "Efficiency (km/kWh)" : "Mileage (km/L)"}</span>
                <input type="number" step="0.1" min="0" autoFocus={editFocus === "mileage"} value={editMileage} onChange={(e) => setEditMileage(e.target.value)} className="pt-field tabular-nums" />
              </label>
              <label className="block">
                <span className={label}>
                  Fuel price ({sym}/{unit(editing)})
                </span>
                <input type="number" step="0.01" min="0" autoFocus={editFocus === "price"} value={editPrice} onChange={(e) => setEditPrice(e.target.value)} className="pt-field tabular-nums" />
              </label>
            </div>
            <div className="flex gap-2.5">
              <button type="button" onClick={() => void handleDeleteVehicle(editing)} aria-label={`Delete ${editing.name}`} className="pt-btn h-12 border-transparent bg-rose-50 text-rose-700 ptdark:bg-rose-500/15 ptdark:text-rose-400">
                <Trash2 className="h-4 w-4" />
              </button>
              <button type="submit" disabled={savingEdit} className="pt-btn pt-primary h-12 flex-1 text-sm disabled:opacity-60">
                {savingEdit ? "Saving…" : "Update vehicle"}
              </button>
            </div>
          </form>
        )}
      </Sheet>
    </MobileShell>
  );
}
