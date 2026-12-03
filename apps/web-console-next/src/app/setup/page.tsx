"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Fuel } from "lucide-react";
import type { FuelType } from "@saas/contracts/paytrol";
import { createPaytrolApi, currencySymbol } from "@/lib/paytrol-api";
import { useSession } from "@/lib/session";

const FUEL_TYPES: Array<{ id: FuelType; label: string }> = [
  { id: "petrol", label: "Petrol" },
  { id: "diesel", label: "Diesel" },
  { id: "electric", label: "⚡ Electric" },
];

const CURRENCIES = ["INR", "USD", "EUR", "GBP"];

export default function SetupPage() {
  const { target, token } = useSession();
  const router = useRouter();
  const api = React.useMemo(() => createPaytrolApi(target.url, token), [target.url, token]);

  const [fuelType, setFuelType] = React.useState<FuelType>("petrol");
  const [currency, setCurrency] = React.useState("INR");
  const [price, setPrice] = React.useState("105");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!token) router.replace("/");
  }, [token, router]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(price);
    if (!Number.isFinite(num) || num <= 0) {
      setError("Enter a valid fuel price per liter.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api.updateProfile({ defaultFuelType: fuelType, currency, lastFuelPrice: num });
      router.replace("/home");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save vehicle defaults.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f4f6f1] px-5 py-10 flex items-center justify-center">
      <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-sm space-y-6">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#dcfce7] text-[#166534]">
            <Fuel className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">Vehicle &amp; fuel defaults</h1>
            <p className="text-xs text-slate-500">Pre-fills every trip scan automatically.</p>
          </div>
        </div>

        <form onSubmit={submit} className="space-y-4">
          <div>
            <span className="text-xs font-semibold text-slate-700">Fuel type</span>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {FUEL_TYPES.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFuelType(f.id)}
                  className={`rounded-2xl border py-3 text-sm font-semibold transition ${
                    fuelType === f.id
                      ? "border-[#166534] bg-[#dcfce7] text-[#166534]"
                      : "border-slate-200 bg-slate-50 text-slate-700"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs font-semibold text-slate-700">Currency</span>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="mt-1.5 w-full rounded-2xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-semibold"
              >
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c} ({currencySymbol(c).trim()})
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-xs font-semibold text-slate-700">
                {fuelType === "electric" ? `Rate (${currencySymbol(currency)}/kWh)` : `Fuel price (${currencySymbol(currency)}/L)`}
              </span>
              <input
                type="number"
                step="0.01"
                min="0.1"
                required
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className="mt-1.5 w-full rounded-2xl border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-bold"
              />
            </label>
          </div>

          {error && <p className="text-xs font-medium text-red-600">{error}</p>}

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-2xl bg-[#166534] py-3.5 text-sm font-bold text-white shadow-md active:scale-[0.99] disabled:opacity-60"
          >
            {saving ? "Saving…" : "Continue to scanner"}
          </button>
        </form>
      </div>
    </div>
  );
}
