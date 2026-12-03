"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ExternalLink, LogOut } from "lucide-react";
import type { FuelType, PaytrolGroup, PaytrolProfile } from "@saas/contracts/paytrol";
import { Avatar } from "@/components/paytrol/Avatar";
import { MobileShell } from "@/components/paytrol/MobileShell";
import { Toast } from "@/components/paytrol/Toast";
import { createPaytrolApi, currencySymbol } from "@/lib/paytrol-api";
import { clearPaytrolCache, readPaytrolCache, writePaytrolCache } from "@/lib/paytrol-cache";
import { useSession } from "@/lib/session";

const FUEL_TYPES: Array<{ id: FuelType; label: string }> = [
  { id: "petrol", label: "Petrol" },
  { id: "diesel", label: "Diesel" },
  { id: "cng", label: "CNG" },
];

export default function ProfilePage() {
  const { target, token, setToken } = useSession();
  const router = useRouter();
  const api = React.useMemo(() => createPaytrolApi(target.url, token), [target.url, token]);

  const cachedProfile = React.useMemo(() => readPaytrolCache(token, "profile"), [token]);
  const cachedGroups = React.useMemo(() => readPaytrolCache(token, "allGroups"), [token]);
  const [profile, setProfile] = React.useState<PaytrolProfile | null>(() => cachedProfile);
  const [groups, setGroups] = React.useState<PaytrolGroup[]>(() => {
    if (!cachedGroups) return [];
    const set = new Set(cachedGroups.trackedIds);
    return cachedGroups.groups.filter((g) => set.has(g.id));
  });
  const [fuelType, setFuelType] = React.useState<FuelType>(() => cachedProfile?.defaultFuelType ?? "petrol");
  const [currency, setCurrency] = React.useState(() => cachedProfile?.currency ?? "INR");
  const [price, setPrice] = React.useState(() =>
    cachedProfile && cachedProfile.lastFuelPrice > 0 ? String(cachedProfile.lastFuelPrice) : "",
  );
  const [defaultGroupId, setDefaultGroupId] = React.useState(() => cachedProfile?.defaultGroupId ?? "");
  const [saving, setSaving] = React.useState(false);
  const [toast, setToast] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!token) return;
    Promise.all([api.getProfile(), api.listGroups().catch(() => [] as PaytrolGroup[])])
      .then(([p, g]) => {
        setProfile(p);
        setGroups(g);
        setFuelType(p.defaultFuelType);
        setCurrency(p.currency);
        setPrice(p.lastFuelPrice > 0 ? String(p.lastFuelPrice) : "");
        setDefaultGroupId(p.defaultGroupId ?? "");
        writePaytrolCache(token, "profile", p);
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
      setToast("Vehicle & fuel defaults saved");
    } finally {
      setSaving(false);
    }
  };

  const signOut = () => {
    clearPaytrolCache(token);
    setToken(null);
    router.replace("/");
  };

  return (
    <MobileShell>
      <Toast message={toast} onDismiss={() => setToast(null)} />

      <div className="space-y-4">
        <header className="pt-1">
          <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Profile</h1>
          <p className="text-xs text-slate-500">SplitEco account &amp; vehicle fuel defaults</p>
        </header>

        <section className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs">
          <div className="flex items-center gap-3 min-w-0">
            <Avatar name={profile?.displayName || "Driver"} seed={profile?.splitecoSub || "me"} size="lg" highlight />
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

        <form onSubmit={save} className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs space-y-4">
          <h2 className="text-sm font-bold text-slate-800">Vehicle &amp; fuel defaults</h2>

          <div className="grid grid-cols-3 gap-2">
            {FUEL_TYPES.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFuelType(f.id)}
                className={`rounded-xl border py-2.5 text-xs font-bold transition active:scale-[0.98] ${
                  fuelType === f.id
                    ? "border-[#166534] bg-emerald-50 text-[#166534]"
                    : "border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300"
                }`}
              >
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
              <span className="text-xs font-semibold text-slate-600">Fuel price ({currencySymbol(currency)}/L)</span>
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
