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
    <div className="pt-sky flex min-h-screen items-center justify-center px-[22px] py-10">
      <div className="pt-glass w-full max-w-md space-y-6 p-6">
        <span className="pt-aur -right-16 -bottom-24 h-[200px] w-[200px]" />
        <div className="relative flex items-center gap-3">
          <span className="pt-rb pt-blk shrink-0">
            <Fuel className="h-5 w-5" strokeWidth={1.8} />
          </span>
          <div>
            <h1 className="text-[24px] font-medium tracking-tight text-[var(--pt-ink)]">Vehicle &amp; fuel defaults</h1>
            <p className="text-xs text-[var(--pt-mut)]">Pre-fills every trip scan automatically.</p>
          </div>
        </div>

        <form onSubmit={submit} className="relative space-y-4">
          <div>
            <span className="text-xs font-semibold text-[var(--pt-ink)]">Fuel type</span>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {FUEL_TYPES.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFuelType(f.id)}
                  aria-pressed={fuelType === f.id}
                  className={fuelType === f.id ? "pt-pill pt-blk h-11 justify-center text-sm" : "pt-pill h-11 justify-center text-sm"}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs font-semibold text-[var(--pt-ink)]">Currency</span>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="mt-1.5 h-12 w-full rounded-full bg-[var(--pt-card)] px-4 text-sm font-semibold text-[var(--pt-ink)] outline-none focus:ring-2 focus:ring-[var(--pt-ink)]"
              >
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c} ({currencySymbol(c).trim()})
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-xs font-semibold text-[var(--pt-ink)]">
                {fuelType === "electric" ? `Rate (${currencySymbol(currency)}/kWh)` : `Fuel price (${currencySymbol(currency)}/L)`}
              </span>
              <input
                type="number"
                step="0.01"
                min="0.1"
                required
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className="mt-1.5 h-12 w-full rounded-full bg-[var(--pt-card)] px-4 text-sm font-semibold text-[var(--pt-ink)] outline-none focus:ring-2 focus:ring-[var(--pt-ink)]"
              />
            </label>
          </div>

          {error && <p className="text-xs font-medium text-[var(--pt-neg)]">{error}</p>}

          <button
            type="submit"
            disabled={saving}
            className="pt-pill pt-blk h-14 w-full justify-center text-base font-semibold disabled:opacity-60"
          >
            {saving ? "Saving…" : "Continue to scanner"}
          </button>
        </form>
      </div>
    </div>
  );
}
