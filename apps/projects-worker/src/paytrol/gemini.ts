// Cloudflare Workers-native Gemini Vision client for car instrument-cluster
// extraction (ported from Paytrol's gemini.ts with zero Node-only SDK deps).

import type { ExtractionConfidence } from "@saas/contracts/paytrol";

export const DEFAULT_GEMINI_MODELS = [
  "gemini-2.5-flash-lite",
  "gemini-2.5-flash",
  "gemini-2.0-flash",
  "gemini-flash-latest",
];

const PROMPT = `You are reading a photo of a car's instrument cluster (dashboard) or a screenshot of a car app.
Read EXACTLY two figures, as they are printed. Do not calculate or convert anything.

1. Trip distance: the distance of the current trip, labelled e.g. "Trip", "Trip A", "Trip B", "Since start", "Since refuel", "Distance".
   - It is NOT the total odometer (usually 5+ digits, often labelled ODO).
   - It is NOT the range / distance to empty (often next to a fuel pump, labelled "Range", "DTE" or "km to empty").
   - Report the number and its unit (km or mi).

2. Average fuel economy: labelled e.g. "Avg", "Average", "AFE", "Avg. consumption", often with a fuel pump icon.
   - It is NOT instant / current economy.
   - Report the number exactly as shown and its unit: "km/l", "l/100km", "mpg_us" or "mpg_uk" (use mpg_uk only if the display is clearly UK).

Ignore everything else in the photo (speed, rpm, time, temperature, warnings, background).
If a figure is not visible or not readable, set its *_found field to false and its value to 0. Never guess.

Confidence for each figure:
- "high": digits and unit are sharp and unambiguous.
- "medium": readable but with glare, reflection, angle or an unclear label.
- "low": blurred, partly hidden, or you are unsure which figure is which.`;

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    trip_distance_found: { type: "BOOLEAN" },
    trip_distance_value: { type: "NUMBER" },
    trip_distance_unit: { type: "STRING", enum: ["km", "mi"] },
    average_economy_found: { type: "BOOLEAN" },
    average_economy_value: { type: "NUMBER" },
    average_economy_unit: { type: "STRING", enum: ["km/l", "l/100km", "mpg_us", "mpg_uk"] },
    confidence_distance: { type: "STRING", enum: ["high", "medium", "low"] },
    confidence_mileage: { type: "STRING", enum: ["high", "medium", "low"] },
  },
  required: [
    "trip_distance_found",
    "trip_distance_value",
    "trip_distance_unit",
    "average_economy_found",
    "average_economy_value",
    "average_economy_unit",
    "confidence_distance",
    "confidence_mileage",
  ],
};

export interface DashboardExtraction {
  distanceKm: number;
  avgMileageKmpl: number;
  confidenceDistance: ExtractionConfidence;
  confidenceMileage: ExtractionConfidence;
  rawText: string;
}

export interface RawExtraction {
  trip_distance_found?: boolean;
  trip_distance_value?: number;
  trip_distance_unit?: string;
  average_economy_found?: boolean;
  average_economy_value?: number;
  average_economy_unit?: string;
  confidence_distance?: string;
  confidence_mileage?: string;
  raw_text?: string;
}

export class ExtractionError extends Error {
  constructor(
    message: string,
    public readonly httpStatus: number,
    public readonly manualFallback = true,
  ) {
    super(message);
    this.name = "ExtractionError";
  }
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function positiveNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function normalizeConfidence(value: unknown): ExtractionConfidence {
  return value === "high" || value === "medium" || value === "low" ? value : "medium";
}

export function toKilometres(value: number, unit: unknown): number {
  if (value <= 0) return 0;
  return round(unit === "mi" ? value * 1.609344 : value, 1);
}

export function toKmPerLitre(value: number, unit: unknown): number {
  if (value <= 0) return 0;
  switch (unit) {
    case "l/100km":
      return round(100 / value, 2);
    case "mpg_us":
      return round(value * 0.425144, 2);
    case "mpg_uk":
      return round(value * 0.354006, 2);
    default:
      return round(value, 2);
  }
}

export function normalizeExtraction(parsed: RawExtraction): DashboardExtraction {
  const distanceFound = parsed.trip_distance_found !== false;
  const mileageFound = parsed.average_economy_found !== false;
  const distanceKm = distanceFound
    ? toKilometres(positiveNumber(parsed.trip_distance_value), parsed.trip_distance_unit)
    : 0;
  const avgMileageKmpl = mileageFound
    ? toKmPerLitre(positiveNumber(parsed.average_economy_value), parsed.average_economy_unit)
    : 0;
  return {
    distanceKm,
    avgMileageKmpl,
    confidenceDistance: distanceKm > 0 ? normalizeConfidence(parsed.confidence_distance) : "low",
    confidenceMileage: avgMileageKmpl > 0 ? normalizeConfidence(parsed.confidence_mileage) : "low",
    rawText: typeof parsed.raw_text === "string" ? parsed.raw_text : "",
  };
}

export function getGeminiModels(configured?: string): string[] {
  const custom = (configured ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return [...new Set([...custom, ...DEFAULT_GEMINI_MODELS])];
}

export async function extractDashboardReadings(
  input: {
    imageBase64: string;
    mimeType: string;
    apiKey?: string | undefined;
    configuredModels?: string | undefined;
  },
  fetcher: typeof fetch = fetch,
): Promise<DashboardExtraction> {
  const apiKey = input.apiKey?.trim();
  if (!apiKey || apiKey === "your-gemini-api-key") {
    throw new ExtractionError(
      "AI scanning is not configured yet (GEMINI_API_KEY is missing). Enter the distance and mileage manually.",
      503,
      true,
    );
  }

  const models = getGeminiModels(input.configuredModels);
  let lastStatus = 502;
  let text: string | null = null;

  for (const model of models) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    try {
      const res = await fetcher(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [
                { text: PROMPT },
                { inline_data: { mime_type: input.mimeType || "image/jpeg", data: input.imageBase64 } },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: "application/json",
            responseSchema: RESPONSE_SCHEMA,
          },
        }),
      });
      if (!res.ok) {
        lastStatus = res.status;
        if (res.status === 404 || res.status === 429 || res.status >= 500) {
          continue;
        }
        throw new ExtractionError(
          "Could not read the dashboard photo. Please enter the distance and mileage manually.",
          503,
          true,
        );
      }
      const payload = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const candidateText = payload.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      if (candidateText) {
        text = candidateText;
        break;
      }
    } catch (err) {
      if (err instanceof ExtractionError) throw err;
      lastStatus = 503;
    }
  }

  if (!text) {
    throw new ExtractionError(
      lastStatus === 429
        ? "The scanning service is busy. Please enter the trip manually."
        : "Could not read the dashboard. Please try a clearer photo or enter the trip manually.",
      503,
      true,
    );
  }

  try {
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) throw new Error("No JSON object in Gemini response");
    return normalizeExtraction(JSON.parse(match[0]) as RawExtraction);
  } catch {
    throw new ExtractionError(
      "Could not read the dashboard. Please try a clearer photo or enter the trip manually.",
      502,
      true,
    );
  }
}
