import { NotificationChannel, PermissionAction, PermissionArea, Role } from "@prisma/client";
import type { Currency, DocumentMode, DocumentType } from "@prisma/client";

export type TenantRole = Exclude<Role, "SUPERADMIN">;

export const PERMISSION_AREAS: readonly PermissionArea[] = Object.values(PermissionArea);
export const PERMISSION_ACTIONS: readonly PermissionAction[] = Object.values(PermissionAction);
export const TENANT_ROLES: readonly TenantRole[] = Object.values(Role).filter(
  (role): role is TenantRole => role !== "SUPERADMIN",
);

// ───────────── Default permission matrix ─────────────
// Rows missing from a role's grants are stored as allowed = false so the matrix is always complete.
// DRIVER: ORDERS/VIEW means "only orders assigned to this driver" (row-level rule in the orders service).

type AreaGrants = Readonly<Partial<Record<PermissionArea, readonly PermissionAction[]>>>;

const V: readonly PermissionAction[] = ["VIEW"];
const VE: readonly PermissionAction[] = ["VIEW", "EDIT"];
const VED: readonly PermissionAction[] = ["VIEW", "EDIT", "DELETE"];

export const DEFAULT_ROLE_GRANTS: Readonly<Record<TenantRole, AreaGrants>> = {
  OWNER: {
    ORDERS: VED,
    DRIVERS: VED,
    VEHICLES: VED,
    CLIENTS: VED,
    FINANCE: VED,
    REPORTS: VED,
    DOCUMENTS: VED,
    INVENTORY: VED,
    SCHEDULE: VED,
    CARGO_BOARD: VED,
    ROUTING: VED,
    SETTINGS: VED,
    USERS: VED,
  },
  MANAGER: {
    ORDERS: VED,
    DRIVERS: VED,
    VEHICLES: VED,
    CLIENTS: VED,
    FINANCE: VE,
    REPORTS: V,
    DOCUMENTS: VED,
    INVENTORY: VED,
    SCHEDULE: VE,
    CARGO_BOARD: VE,
    ROUTING: VE,
    SETTINGS: V,
    USERS: V,
  },
  DISPATCHER: {
    ORDERS: VE,
    DRIVERS: V,
    VEHICLES: V,
    CLIENTS: VE,
    DOCUMENTS: VE,
    SCHEDULE: VE,
    CARGO_BOARD: VE,
    ROUTING: VE,
  },
  ACCOUNTANT: {
    ORDERS: V,
    DRIVERS: V,
    VEHICLES: V,
    CLIENTS: V,
    FINANCE: VE,
    REPORTS: V,
    DOCUMENTS: VE,
    INVENTORY: V,
  },
  STAFF: {
    ORDERS: V,
    DRIVERS: V,
    VEHICLES: V,
    CLIENTS: V,
    DOCUMENTS: V,
    INVENTORY: V,
    SCHEDULE: V,
    CARGO_BOARD: V,
  },
  DRIVER: {
    ORDERS: V,
    DOCUMENTS: VE,
    SCHEDULE: V,
  },
};

export interface PermissionRow {
  companyId: string;
  role: Role;
  area: PermissionArea;
  action: PermissionAction;
  allowed: boolean;
}

export function buildDefaultPermissionRows(companyId: string): PermissionRow[] {
  const rows: PermissionRow[] = [];
  for (const role of TENANT_ROLES) {
    const grants = DEFAULT_ROLE_GRANTS[role];
    for (const area of PERMISSION_AREAS) {
      const allowedActions = grants[area] ?? [];
      for (const action of PERMISSION_ACTIONS) {
        rows.push({ companyId, role, area, action, allowed: allowedActions.includes(action) });
      }
    }
  }
  return rows;
}

// ───────────── Vehicle kinds and cargo categories ─────────────

export type VehicleKindCode =
  | "TRUCK"
  | "TRAILER"
  | "REFRIGERATED"
  | "TANKER"
  | "CONTAINER_CARRIER"
  | "FLATBED"
  | "TIPPER"
  | "OTHER";

export type CargoCategoryCode =
  | "GENERAL"
  | "FUEL"
  | "MEDICINE"
  | "FOOD_PERISHABLE"
  | "FOOD_DRY"
  | "CONTAINERIZED"
  | "BULK_CONSTRUCTION"
  | "OVERSIZED"
  | "OTHER";

export interface VehicleKindSeed {
  code: VehicleKindCode;
  name: string;
  nameRu: string;
  nameEn: string;
  sortOrder: number;
}

export interface CargoCategorySeed {
  code: CargoCategoryCode;
  name: string;
  nameRu: string;
  nameEn: string;
  isUnrestricted: boolean;
  allowedKinds: readonly VehicleKindCode[];
  sortOrder: number;
}

export const VEHICLE_KINDS: readonly VehicleKindSeed[] = [
  { code: "TRUCK", name: "Yuk avtomobili", nameRu: "Грузовик", nameEn: "Truck", sortOrder: 1 },
  { code: "TRAILER", name: "Tirkama", nameRu: "Полуприцеп", nameEn: "Trailer", sortOrder: 2 },
  { code: "REFRIGERATED", name: "Sovutgichli transport", nameRu: "Рефрижератор", nameEn: "Refrigerated", sortOrder: 3 },
  { code: "TANKER", name: "Sisterna", nameRu: "Цистерна", nameEn: "Tanker", sortOrder: 4 },
  { code: "CONTAINER_CARRIER", name: "Konteyner tashuvchi", nameRu: "Контейнеровоз", nameEn: "Container carrier", sortOrder: 5 },
  { code: "FLATBED", name: "Ochiq platforma", nameRu: "Бортовая платформа", nameEn: "Flatbed", sortOrder: 6 },
  { code: "TIPPER", name: "Samosval", nameRu: "Самосвал", nameEn: "Tipper", sortOrder: 7 },
  { code: "OTHER", name: "Boshqa", nameRu: "Другое", nameEn: "Other", sortOrder: 8 },
];

export const CARGO_CATEGORIES: readonly CargoCategorySeed[] = [
  {
    code: "GENERAL",
    name: "Umumiy yuk",
    nameRu: "Генеральный груз",
    nameEn: "General cargo",
    isUnrestricted: false,
    allowedKinds: ["TRUCK", "TRAILER", "CONTAINER_CARRIER", "FLATBED"],
    sortOrder: 1,
  },
  {
    code: "FUEL",
    name: "Yonilg'i va neft mahsulotlari",
    nameRu: "Топливо и нефтепродукты",
    nameEn: "Fuel and petroleum products",
    isUnrestricted: false,
    allowedKinds: ["TANKER"],
    sortOrder: 2,
  },
  {
    code: "MEDICINE",
    name: "Dori-darmon",
    nameRu: "Лекарственные средства",
    nameEn: "Medicines",
    isUnrestricted: false,
    allowedKinds: ["REFRIGERATED"],
    sortOrder: 3,
  },
  {
    code: "FOOD_PERISHABLE",
    name: "Tez buziladigan oziq-ovqat",
    nameRu: "Скоропортящиеся продукты",
    nameEn: "Perishable food",
    isUnrestricted: false,
    allowedKinds: ["REFRIGERATED"],
    sortOrder: 4,
  },
  {
    code: "FOOD_DRY",
    name: "Quruq oziq-ovqat",
    nameRu: "Сухие продукты питания",
    nameEn: "Dry food",
    isUnrestricted: false,
    allowedKinds: ["TRUCK", "TRAILER", "CONTAINER_CARRIER"],
    sortOrder: 5,
  },
  {
    code: "CONTAINERIZED",
    name: "Konteynerli yuk",
    nameRu: "Контейнерные грузы",
    nameEn: "Containerized cargo",
    isUnrestricted: false,
    allowedKinds: ["CONTAINER_CARRIER"],
    sortOrder: 6,
  },
  {
    code: "BULK_CONSTRUCTION",
    name: "Qurilish va sochiluvchi yuklar",
    nameRu: "Стройматериалы и сыпучие грузы",
    nameEn: "Construction and bulk cargo",
    isUnrestricted: false,
    allowedKinds: ["TIPPER", "TRUCK", "FLATBED"],
    sortOrder: 7,
  },
  {
    code: "OVERSIZED",
    name: "Katta gabaritli yuk",
    nameRu: "Негабаритный груз",
    nameEn: "Oversized cargo",
    isUnrestricted: false,
    allowedKinds: ["FLATBED", "TRAILER"],
    sortOrder: 8,
  },
  {
    code: "OTHER",
    name: "Boshqa",
    nameRu: "Прочее",
    nameEn: "Other",
    isUnrestricted: true,
    allowedKinds: [],
    sortOrder: 9,
  },
];

export interface CargoRuleSeed {
  categoryCode: CargoCategoryCode;
  kindCode: VehicleKindCode;
  allowed: boolean;
}

// One explicit row per (restricted category, vehicle kind). Unrestricted categories get no rows.
export function buildDefaultCargoRules(): CargoRuleSeed[] {
  const rules: CargoRuleSeed[] = [];
  for (const category of CARGO_CATEGORIES) {
    if (category.isUnrestricted) continue;
    for (const kind of VEHICLE_KINDS) {
      rules.push({
        categoryCode: category.code,
        kindCode: kind.code,
        allowed: category.allowedKinds.includes(kind.code),
      });
    }
  }
  return rules;
}

// ───────────── Document policy and notification defaults ─────────────

export const DEFAULT_DOCUMENT_POLICY: {
  mode: DocumentMode;
  warnDaysBeforeExpiry: number;
  requiredTypes: readonly DocumentType[];
} = {
  mode: "WARN_ONLY",
  warnDaysBeforeExpiry: 30,
  requiredTypes: ["DRIVER_LICENSE", "VEHICLE_REGISTRATION", "INSURANCE"],
};

export const DEFAULT_NOTIFICATION_CHANNELS: Readonly<Record<NotificationChannel, boolean>> = {
  IN_APP: true,
  PUSH: true,
  EMAIL: false,
  SMS: false,
  TELEGRAM: false,
};

// ───────────── Demo data (fake phones, development only) ─────────────

export const DEMO_COMPANY_ID = "demo-company-namuna";

export const DEMO_COMPANY = {
  id: DEMO_COMPANY_ID,
  name: "Namuna Logistika",
  legalName: "Namuna Logistika MChJ",
  city: "Toshkent",
  address: "Toshkent shahri (namuna manzil)",
};

export interface DemoUserSeed {
  key: string;
  role: Role;
  fullName: string;
  phone: string;
  email: string | null;
  companyScoped: boolean;
  driverProfile: boolean;
}

export const DEMO_USERS: readonly DemoUserSeed[] = [
  { key: "owner", role: "OWNER", fullName: "Demo Egasi", phone: "+998000000001", email: "owner@demo.invalid", companyScoped: true, driverProfile: false },
  { key: "manager", role: "MANAGER", fullName: "Demo Menejer", phone: "+998000000002", email: null, companyScoped: true, driverProfile: false },
  { key: "dispatcher", role: "DISPATCHER", fullName: "Demo Dispetcher", phone: "+998000000003", email: null, companyScoped: true, driverProfile: false },
  { key: "accountant", role: "ACCOUNTANT", fullName: "Demo Buxgalter", phone: "+998000000004", email: null, companyScoped: true, driverProfile: false },
  { key: "staff", role: "STAFF", fullName: "Demo Xodim", phone: "+998000000005", email: null, companyScoped: true, driverProfile: false },
  { key: "driver", role: "DRIVER", fullName: "Demo Haydovchi", phone: "+998000000006", email: null, companyScoped: true, driverProfile: true },
  { key: "superadmin", role: "SUPERADMIN", fullName: "Demo Superadmin", phone: "+998000000009", email: null, companyScoped: false, driverProfile: false },
];

// Illustrative development rates: base-currency (UZS) units per 1 unit of the foreign currency.
export const DEMO_EXCHANGE_RATES: readonly { currency: Currency; rate: string }[] = [
  { currency: "USD", rate: "12700" },
  { currency: "EUR", rate: "14800" },
  { currency: "RUB", rate: "160" },
];