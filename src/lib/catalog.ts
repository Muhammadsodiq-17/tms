import type { AddOnCode, Currency } from "@prisma/client";

export const PLAN_CODES = ["TRIAL", "STARTER", "BUSINESS", "ENTERPRISE"] as const;
export type PlanCode = (typeof PLAN_CODES)[number];

export interface PlanSeed {
  code: PlanCode;
  name: string;
  maxVehicles: number;
  maxUsers: number | null;
  trialDays: number;
  monthlyPriceMinor: bigint;
  currency: Currency;
  includesGps: boolean;
  includesRouting: boolean;
  includesAnalytics: boolean;
  includesInventory: boolean;
  includesApiAccess: boolean;
  includesTelegram: boolean;
  includesSms: boolean;
  sortOrder: number;
}

export interface AddOnSeed {
  code: AddOnCode;
  name: string;
  monthlyPriceMinor: bigint;
  currency: Currency;
}

// Prices are development placeholders in UZS minor units (tiyin). Set real prices before launch.
export const PLANS: readonly PlanSeed[] = [
  {
    code: "TRIAL",
    name: "Sinov",
    maxVehicles: 3,
    maxUsers: 3,
    trialDays: 14,
    monthlyPriceMinor: 0n,
    currency: "UZS",
    includesGps: false,
    includesRouting: false,
    includesAnalytics: false,
    includesInventory: false,
    includesApiAccess: false,
    includesTelegram: true,
    includesSms: false,
    sortOrder: 0,
  },
  {
    code: "STARTER",
    name: "Boshlang'ich",
    maxVehicles: 10,
    maxUsers: 10,
    trialDays: 0,
    monthlyPriceMinor: 29_000_000n,
    currency: "UZS",
    includesGps: false,
    includesRouting: false,
    includesAnalytics: false,
    includesInventory: false,
    includesApiAccess: false,
    includesTelegram: true,
    includesSms: false,
    sortOrder: 1,
  },
  {
    code: "BUSINESS",
    name: "Biznes",
    maxVehicles: 50,
    maxUsers: 40,
    trialDays: 0,
    monthlyPriceMinor: 79_000_000n,
    currency: "UZS",
    includesGps: false,
    includesRouting: false,
    includesAnalytics: false,
    includesInventory: true,
    includesApiAccess: false,
    includesTelegram: true,
    includesSms: true,
    sortOrder: 2,
  },
  {
    code: "ENTERPRISE",
    name: "Korxona",
    maxVehicles: 500,
    maxUsers: null,
    trialDays: 0,
    monthlyPriceMinor: 199_000_000n,
    currency: "UZS",
    includesGps: true,
    includesRouting: true,
    includesAnalytics: true,
    includesInventory: true,
    includesApiAccess: true,
    includesTelegram: true,
    includesSms: true,
    sortOrder: 3,
  },
];

export const ADD_ONS: readonly AddOnSeed[] = [
  { code: "GPS", name: "GPS kuzatuv", monthlyPriceMinor: 15_000_000n, currency: "UZS" },
  { code: "ROUTING", name: "Marshrutlash", monthlyPriceMinor: 12_000_000n, currency: "UZS" },
  { code: "ANALYTICS", name: "Tahlil", monthlyPriceMinor: 20_000_000n, currency: "UZS" },
  { code: "INVENTORY", name: "Ombor", monthlyPriceMinor: 10_000_000n, currency: "UZS" },
  { code: "API_ACCESS", name: "API ulanish", monthlyPriceMinor: 25_000_000n, currency: "UZS" },
];