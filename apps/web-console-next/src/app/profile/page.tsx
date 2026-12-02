"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ExternalLink, LogOut } from "lucide-react";
import type { FuelType, PaytrolGroup, PaytrolProfile } from "@saas/contracts/paytrol";
import { MobileShell } from "@/components/paytrol/MobileShell";
import { createPaytrolApi, currencySymbol } from "@/lib/paytrol-api";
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

  const [profile, setProfile] = React.useState<PaytrolProfile | null>(null);
  const [groups, setGroups] = React.useState<PaytrolGroup[]>([]);
  const [fuelType, setFuelType] = React.useState<FuelType>("petrol");
  const [currency, setCurrency] = React.useState("INR");
  const [price, setPrice] = React.useState("");
  const [defaultGroupId, setDefaultGroupId] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [savedMsg, setSavedMsg] = React.useState<string | null>(null);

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
      })
      .catch(() => {});
  }, [api, token]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    try {
      const updated = await api.updateProfile({
        defaultFuelType: fuelType,
        currency,
        lastFuelPrice: Number(price) || 0,
        defaultGroupId: defaultGroupId || null,
      });
      setProfile(updated);
      setSavedMsg("Preferences saved.");
    } finally {
      setSaving(false);
    }
  };

  const signOut = () => {
    setToken(null);
    router.replace("/");
  };

  return (
    <MobileShell>
      <div className="space-y-4">
        <header className="pt-1">
          <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Profile</h1>
          <p className="text-xs text-slate-500">SplitEco account &amp; vehicle fuel defaults</p>
        </header>

        <section className="rounded-2xl bg-white p-4 shadow-sm border border-slate-200/70 flex items-center justify-between">
          <div>
            <p className="text-base font-bold text-slate-900">{profile?.displayName || "Driver"}</p>
            <p className="text-xs text-slate-500">{profile?.email}</p>
            <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#166534]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {profile?.splitecoConnected ? "Connected to SplitEco" : "SplitEco session active"}
            </p>
          </div>
          {profile?.splitecoWebUrl && (
            <a
              href={profile.splitecoWebUrl}
              target="_blank"
              rel="noreferrer"
              className="rounded-xl bg-slate-100 p-2.5 text-slate-700"
              aria-label="Open SplitEco"
            >
              <ExternalLink className="h-4 w-4" />
            </a>
          )}
        </section>

        <form onSubmit={save} className="rounded-2xl bg-white p-4 shadow-sm border border-slate-200/70 space-y-4">
          <h2 className="text-sm font-bold text-slate-800">Vehicle &amp; fuel defaults</h2>

          <div className="grid grid-cols-3 gap-2">
            {FUEL_TYPES.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFuelType(f.id)}
                className={`rounded-xl border py-2.5 text-xs font-semibold ${
                  fuelType === f.id
                    ? "border-[#166534] bg-[#dcfce7] text-[#166534]"
                    : "border-slate-200 bg-slate-50 text-slate-700"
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
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-semibold"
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
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-bold"
              />
            </label>
          </div>

          {groups.length > 0 && (
            <label className="block">
              <span className="text-xs font-semibold text-slate-600">Default SplitEco group</span>
              <select
                value={defaultGroupId}
                onChange={(e) => setDefaultGroupId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-medium"
              >
                <option value="">None (pick each time)</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {savedMsg && <p className="text-xs font-semibold text-[#166534]">{savedMsg}</p>}

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-2xl bg-[#166534] py-3 text-sm font-bold text-white active:scale-[0.99] disabled:opacity-60"
          >
            {saving ? "Saving…" : "Save defaults"}
          </button>
        </form>

        <button
          type="button"
          onClick={signOut}
          className="flex w-full items-center justify-center gap-2 rounded-2xl bg-white border border-slate-200 py-3.5 text-sm font-semibold text-red-600 shadow-sm active:scale-[0.99]"
        >
          <LogOut className="h-4 w-4" /> Sign out
        </button>
      </div>
    </MobileShell>
  );
}
