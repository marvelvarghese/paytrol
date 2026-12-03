import {
  cleanTripDate,
  cleanTripName,
  computePaytrolGroupBalances,
  computeTripCost,
  splitByDistances,
  splitByPercentages,
  splitEqually,
} from "../../../apps/projects-worker/src/paytrol/money.js";
import {
  parseSplitecoBalances,
  parseSplitecoExpense,
  parseSplitecoGroup,
  parseSplitecoOdometerScan,
  toKilometres,
  toKmPerLitre,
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

  it("splits proportionally by per-person km with exact paise conservation", () => {
    const shares = splitByDistances(300, [10, 20, 30]);
    expect(shares).toEqual([50, 100, 150]);
    const uneven = splitByDistances(100, [10, 10, 10]);
    expect(uneven).toEqual([33.34, 33.33, 33.33]);
    expect(splitByDistances(100, [0, 0])).toBeNull();
    expect(splitByDistances(100, [-5, 10])).toBeNull();
    expect(splitByDistances(100, [])).toBeNull();
  });

  it("cleans trip names and validates ISO dates", () => {
    expect(cleanTripName("  Goa   weekend  ")).toBe("Goa weekend");
    expect(cleanTripName("   ")).toBeNull();
    expect(cleanTripDate("2026-12-02")).toBe("2026-12-02");
    expect(cleanTripDate("2026-02-30")).toBeNull();
    expect(cleanTripDate("not-a-date")).toBeNull();
  });

  it("computes Paytrol-only net fuel balances and simplified transfers across trips", () => {
    const bal = computePaytrolGroupBalances(
      [
        {
          creatorSub: "sub_me",
          creatorName: "Marvel",
          participants: [
            { sub: "sub_me", displayName: "Marvel", shareAmount: 50 },
            { sub: "sub_a", displayName: "Rahul", shareAmount: 50 },
          ],
        },
        {
          creatorSub: "sub_a",
          creatorName: "Rahul",
          participants: [
            { sub: "sub_me", displayName: "Marvel", shareAmount: 20 },
            { sub: "sub_a", displayName: "Rahul", shareAmount: 20 },
          ],
        },
      ],
      "INR",
    );
    expect(bal.transfers).toEqual([
      {
        fromUserId: "sub_a",
        fromName: "Rahul",
        toUserId: "sub_me",
        toName: "Marvel",
        currency: "INR",
        amountCents: 3000,
      },
    ]);

    const settled = computePaytrolGroupBalances(
      [
        {
          creatorSub: "sub_me",
          creatorName: "Marvel",
          participants: [
            { sub: "sub_me", displayName: "Marvel", shareAmount: 50 },
            { sub: "sub_a", displayName: "Rahul", shareAmount: 50 },
          ],
        },
      ],
      "INR",
      [{ fromUserId: "sub_a", toUserId: "sub_me", amountCents: 5000 }],
    );
    expect(settled.transfers).toEqual([]);
  });
});

describe("SplitEco /splits/scan odometer parser", () => {
  it("converts miles, L/100km, and mpg to km and km/L", () => {
    expect(toKilometres(10, "mi")).toBe(16.1);
    expect(toKilometres(42.3, "km")).toBe(42.3);
    expect(toKmPerLitre(8, "l/100km")).toBe(12.5);
    expect(toKmPerLitre(30, "mpg")).toBe(12.75);
    expect(toKmPerLitre(30, "mpg_uk")).toBe(10.62);
  });

  it("extracts trip distance, detectedTrips (prioritizing From start), odometerKm, and economy", () => {
    const out = parseSplitecoOdometerScan({
      kind: "odometer",
      confidence: 0.92,
      summary: "Since start 18.4 km, Trip A 142.0 km, avg 14.2 km/l",
      odometer: {
        reading: 66639,
        unit: "km",
        trips: [
          { label: "TRIP A", value: 142.0 },
          { label: "Since start", value: 18.4 },
        ],
        economy: { value: 14.2, unit: "km/l" },
      },
    });
    expect(out).toEqual({
      distanceKm: 18.4,
      avgMileageKmpl: 14.2,
      odometerKm: 66639,
      detectedTrips: [
        { label: "From start", distanceKm: 18.4, isFromStart: true },
        { label: "TRIP A", distanceKm: 142.0, isFromStart: false },
      ],
      confidenceDistance: "high",
      confidenceMileage: "high",
      rawText: "Since start 18.4 km, Trip A 142.0 km, avg 14.2 km/l",
    });
  });

  it("converts miles + l/100km and lowers confidence when a reading is missing", () => {
    const out = parseSplitecoOdometerScan({
      kind: "odometer",
      confidence: 0.65,
      summary: "10 mi trip",
      odometer: {
        reading: 50000,
        unit: "mi",
        trips: [{ label: "TRIP A", value: 10 }],
        economy: null,
      },
    });
    expect(out?.distanceKm).toBe(16.1);
    expect(out?.avgMileageKmpl).toBe(0);
    expect(out?.confidenceDistance).toBe("medium");
    expect(out?.confidenceMileage).toBe("low");
  });

  it("returns null for non-odometer scan results", () => {
    expect(parseSplitecoOdometerScan({ kind: "other" })).toBeNull();
    expect(parseSplitecoOdometerScan({ kind: "receipt", receipt: {} })).toBeNull();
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
