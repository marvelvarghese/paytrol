import {
  cleanTripDate,
  cleanTripName,
  computeTripCost,
  splitByPercentages,
  splitEqually,
} from "../../../apps/projects-worker/src/paytrol/money.js";
import {
  extractDashboardReadings,
  normalizeExtraction,
  toKilometres,
  toKmPerLitre,
} from "../../../apps/projects-worker/src/paytrol/gemini.js";
import {
  parseSplitecoBalances,
  parseSplitecoExpense,
  parseSplitecoGroup,
} from "../../../apps/projects-worker/src/paytrol/spliteco-client.js";

describe("Paytrol fuel math & splitters", () => {
  it("computes fuel used and rounded total cost accurately", () => {
    const res = computeTripCost(6, 5.8, 105);
    expect(res.fuelUsedLiters).toBe(1.034);
    expect(res.totalCost).toBe(108.62);
  });

  it("splits equally with exact paise conservation", () => {
    const shares = splitEqually(100, 3);
    expect(shares).toEqual([33.34, 33.33, 33.33]);
    const sum = Math.round(shares.reduce((a, b) => a + b, 0) * 100);
    expect(sum).toBe(10000);
  });

  it("splits by custom percentages and rejects totals != 100", () => {
    const shares = splitByPercentages(108.62, [60, 40]);
    expect(shares).toEqual([65.17, 43.45]);
    expect(splitByPercentages(100, [50, 40])).toBeNull();
    expect(splitByPercentages(100, [-10, 110])).toBeNull();
  });

  it("cleans trip names and validates ISO dates", () => {
    expect(cleanTripName("  Goa   weekend  ")).toBe("Goa weekend");
    expect(cleanTripName("   ")).toBeNull();
    expect(cleanTripDate("2026-12-02")).toBe("2026-12-02");
    expect(cleanTripDate("2026-02-30")).toBeNull();
    expect(cleanTripDate("not-a-date")).toBeNull();
  });
});

describe("Paytrol Gemini Vision dashboard extraction", () => {
  it("converts miles, L/100km, and mpg to km and km/L", () => {
    expect(toKilometres(10, "mi")).toBe(16.1);
    expect(toKilometres(42.3, "km")).toBe(42.3);
    expect(toKmPerLitre(8, "l/100km")).toBe(12.5);
    expect(toKmPerLitre(30, "mpg_us")).toBe(12.75);
    expect(toKmPerLitre(30, "mpg_uk")).toBe(10.62);
  });

  it("normalizes missing readings to 0 with low confidence", () => {
    const out = normalizeExtraction({
      trip_distance_found: true,
      trip_distance_value: 24.5,
      trip_distance_unit: "km",
      average_economy_found: false,
      average_economy_value: 0,
      average_economy_unit: "km/l",
      confidence_distance: "high",
      confidence_mileage: "high",
    });
    expect(out.distanceKm).toBe(24.5);
    expect(out.avgMileageKmpl).toBe(0);
    expect(out.confidenceDistance).toBe("high");
    expect(out.confidenceMileage).toBe("low");
  });

  it("throws manualFallback ExtractionError when GEMINI_API_KEY is missing", async () => {
    await expect(
      extractDashboardReadings({ imageBase64: "abc", mimeType: "image/jpeg", apiKey: "" }),
    ).rejects.toMatchObject({ httpStatus: 503, manualFallback: true });
  });

  it("extracts readings via Gemini REST endpoint", async () => {
    const fetcher = (async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      trip_distance_found: true,
                      trip_distance_value: 18.4,
                      trip_distance_unit: "km",
                      average_economy_found: true,
                      average_economy_value: 14.2,
                      average_economy_unit: "km/l",
                      confidence_distance: "high",
                      confidence_mileage: "medium",
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      )) as unknown as typeof fetch;

    const out = await extractDashboardReadings(
      { imageBase64: "abc", mimeType: "image/jpeg", apiKey: "test-key" },
      fetcher,
    );
    expect(out.distanceKm).toBe(18.4);
    expect(out.avgMileageKmpl).toBe(14.2);
    expect(out.confidenceDistance).toBe("high");
    expect(out.confidenceMileage).toBe("medium");
  });
});

describe("SplitEco client parsers", () => {
  it("parses SplitEco groups, expenses, and balances", () => {
    const group = parseSplitecoGroup({
      id: "grp_1",
      orgId: "org_1",
      name: "Goa Roadtrip",
      type: "trip",
      archivedAt: null,
      members: [
        { userId: "sub_1", displayName: "Marvel", email: "m@example.com", role: "admin" },
        { userId: "frn_2", displayName: "Rahul", email: null, role: "member" },
      ],
    });
    expect(group?.members).toHaveLength(2);
    expect(group?.members[1]?.userId).toBe("frn_2");

    const exp = parseSplitecoExpense({
      id: "exp_1",
      groupId: "grp_1",
      amountCents: 10862,
      source: "paytrol",
      sourceRef: "trp_1",
      updatedAt: "2026-12-02T12:00:00Z",
      updatedBy: null,
      deletedAt: null,
      payers: [{ userId: "sub_1", paidCents: 10862 }],
      shares: [
        { userId: "sub_1", owedCents: 5431 },
        { userId: "frn_2", owedCents: 5431 },
      ],
    });
    expect(exp?.amountCents).toBe(10862);
    expect(exp?.shares).toHaveLength(2);

    const bal = parseSplitecoBalances({
      members: [{ userId: "sub_1", displayName: "Marvel", balances: [{ currency: "INR", amountCents: 5431 }] }],
      transfers: [{ fromUserId: "frn_2", toUserId: "sub_1", currency: "INR", amountCents: 5431 }],
    });
    expect(bal?.transfers[0]?.amountCents).toBe(5431);
  });
});
