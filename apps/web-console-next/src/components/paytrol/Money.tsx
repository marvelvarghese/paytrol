import { currencySymbol } from "@/lib/paytrol-api";

/** ₹12,345 with the paise faded, as in the redesign's big totals. */
export function Money({ amount, currency = "INR", className = "" }: { amount: number; currency?: string; className?: string }) {
  const n = Math.abs(Number(amount) || 0);
  const [int, dec] = n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).split(".");
  return (
    <span className={`tabular-nums ${className}`}>
      {currencySymbol(currency)}
      {int}
      <span className="pt-cents">.{dec}</span>
    </span>
  );
}

/** ₹12,345.67 (or ₹12,346 with `whole`), grouped Indian-style. */
export function money(amount: number, currency = "INR", whole = false): string {
  const n = Number(amount) || 0;
  return `${currencySymbol(currency)}${n.toLocaleString("en-IN", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  })}`;
}
