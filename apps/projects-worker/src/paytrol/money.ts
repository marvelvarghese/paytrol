// Money and trip helpers — integer paise/cents arithmetic so shares always
// sum exactly to the trip total with zero floating-point drift.

export function toMinorUnits(amount: number): number {
  return Math.round(amount * 100);
}

export function fromMinorUnits(minor: number): number {
  return minor / 100;
}

export function roundMoney(amount: number): number {
  return fromMinorUnits(toMinorUnits(amount));
}

export function computeTripCost(distanceKm: number, avgMileageKmpl: number, fuelPricePerLiter: number) {
  const fuelUsedLiters = avgMileageKmpl > 0 ? distanceKm / avgMileageKmpl : 0;
  return {
    fuelUsedLiters: Math.round(fuelUsedLiters * 1000) / 1000,
    totalCost: roundMoney(fuelUsedLiters * fuelPricePerLiter),
  };
}

export function splitEqually(totalCost: number, count: number): number[] {
  if (count <= 0) return [];
  const totalMinor = toMinorUnits(totalCost);
  const base = Math.floor(totalMinor / count);
  const remainder = totalMinor - base * count;
  return Array.from({ length: count }, (_, index) => fromMinorUnits(base + (index < remainder ? 1 : 0)));
}

export function splitByPercentages(totalCost: number, percentages: number[]): number[] | null {
  if (percentages.length === 0) return null;
  if (percentages.some((v) => !Number.isFinite(v) || v < 0)) return null;
  const percentTotal = percentages.reduce((sum, v) => sum + v, 0);
  if (Math.abs(percentTotal - 100) > 0.001) return null;

  const totalMinor = toMinorUnits(totalCost);
  const exact = percentages.map((v) => (totalMinor * v) / 100);
  const floored = exact.map((v) => Math.floor(v));
  let leftover = totalMinor - floored.reduce((sum, v) => sum + v, 0);
  const order = exact
    .map((v, index) => ({ index, fraction: v - Math.floor(v) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (const { index } of order) {
    if (leftover <= 0) break;
    floored[index] = (floored[index] ?? 0) + 1;
    leftover -= 1;
  }
  return floored.map(fromMinorUnits);
}

/**
 * Split a total proportionally by each rider's kilometres (largest-remainder
 * rounding so shares always sum exactly to totalCost).
 */
export function splitByDistances(totalCost: number, kms: number[]): number[] | null {
  if (kms.length === 0) return null;
  if (kms.some((v) => !Number.isFinite(v) || v < 0)) return null;
  const totalKm = kms.reduce((sum, v) => sum + v, 0);
  if (totalKm <= 0) return null;

  const totalMinor = toMinorUnits(totalCost);
  const exact = kms.map((km) => (totalMinor * km) / totalKm);
  const floored = exact.map((v) => Math.floor(v));
  let leftover = totalMinor - floored.reduce((sum, v) => sum + v, 0);
  const order = exact
    .map((v, index) => ({ index, fraction: v - Math.floor(v) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (const { index } of order) {
    if (leftover <= 0) break;
    floored[index] = (floored[index] ?? 0) + 1;
    leftover -= 1;
  }
  return floored.map(fromMinorUnits);
}

export function cleanTripName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(/\s+/g, " ").slice(0, 80);
  return trimmed || null;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function cleanTripDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!ISO_DATE_RE.test(trimmed)) return null;
  const [y, m, d] = trimmed.split("-").map(Number);
  if (!y || !m || !d) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return trimmed;
}
