// Wire contracts for Paytrol (SplitEco-connected mobile-native fuel cost splitter).

export type FuelType = "petrol" | "diesel" | "electric";
export type SplitMode = "equal" | "custom" | "distance";
export type ExtractionConfidence = "high" | "medium" | "low";
export type SettlementMethod = "upi" | "cash" | "bank_transfer";

export interface PaytrolVehicle {
  id: string;
  name: string;
  fuelType: FuelType;
  /** km/L for petrol/diesel, km/kWh for electric */
  defaultMileage: number;
  /** price/L for petrol/diesel, price/kWh for electric */
  defaultPrice: number;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PaytrolSettlement {
  id: string;
  groupId: string | null;
  fromUserId: string;
  toUserId: string;
  currency: string;
  amountCents: number;
  paymentMethod: SettlementMethod;
  note: string | null;
  settledAt: string;
}

export interface DetectedDashboardTrip {
  label: string;
  distanceKm: number;
  isFromStart: boolean;
}

export interface PaytrolProfile {
  userId: string;
  splitecoSub: string | null;
  email: string;
  displayName: string;
  photoUrl: string | null;
  defaultFuelType: FuelType;
  currency: string;
  lastFuelPrice: number;
  defaultGroupId: string | null;
  splitecoConnected: boolean;
  splitecoWebUrl: string | null;
  splitecoHomeOrgSlug: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UpdatePaytrolProfileRequest {
  displayName?: string;
  defaultFuelType?: FuelType;
  currency?: string;
  lastFuelPrice?: number;
  defaultGroupId?: string | null;
}

export interface PaytrolGroupMember {
  userId: string;
  displayName: string;
  email: string | null;
  avatarUrl?: string | null;
  role: "admin" | "member";
  isPlaceholder: boolean;
}

export interface PaytrolGroup {
  id: string;
  orgId: string;
  name: string;
  type: string;
  members: PaytrolGroupMember[];
}

export interface PaytrolTripParticipant {
  sub: string;
  displayName: string;
  email: string | null;
  shareAmount: number;
  customPercentage: number | null;
  customKm?: number | null;
}

export interface PaytrolTrip {
  id: string;
  creatorUid: string;
  creatorSub: string;
  creatorName: string;
  splitecoGroupId: string | null;
  splitecoGroupName: string;
  splitecoExpenseId: string | null;
  changedInSpliteco: boolean;
  name: string | null;
  tripDate: string | null;
  photoUrl: string | null;
  distanceKm: number;
  avgMileageKmpl: number;
  fuelPricePerLiter: number;
  fuelUsedLiters: number;
  totalCost: number;
  splitMode: SplitMode;
  participants: PaytrolTripParticipant[];
  createdAt: string;
  updatedAt: string;
}

export interface PaytrolExtractionResult {
  photoId: string | null;
  photoUrl: string | null;
  distanceKm: number;
  avgMileageKmpl: number;
  odometerKm?: number | null;
  detectedTrips?: DetectedDashboardTrip[];
  confidenceDistance: ExtractionConfidence;
  confidenceMileage: ExtractionConfidence;
  rawText: string;
  manualFallback?: boolean;
  message?: string;
}

export interface PaytrolGroupBalanceSummary {
  groupId: string;
  groupName: string;
  splitecoUrl: string | null;
  members: Array<{
    userId: string;
    displayName: string;
    balances: Array<{ currency: string; amountCents: number }>;
  }>;
  transfers: Array<{
    fromUserId: string;
    fromName: string;
    fromAvatarUrl?: string | null;
    toUserId: string;
    toName: string;
    toAvatarUrl?: string | null;
    toUpiId?: string | null;
    currency: string;
    amountCents: number;
  }>;
}

export interface PaytrolBalancesResponse {
  currentSub: string | null;
  splitecoWebUrl: string | null;
  groups: PaytrolGroupBalanceSummary[];
}
