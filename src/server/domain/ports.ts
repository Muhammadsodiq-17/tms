import type {
  Client,
  Currency,
  DocumentType,
  InvoiceStatus,
  OrderStatus,
  OrderType,
  SubscriptionStatus,
  VehicleKind,
} from "@prisma/client";
import type { GuardDeps } from "@/server/auth/guards";
import type { EntitlementRepo } from "@/server/plans/ports";

export type ActiveFilter = "active" | "archived" | "all";
export interface ListQuery {
  q: string | null;
  status: ActiveFilter;
  limit: number;
  offset: number;
}
export interface Page<T> {
  items: T[];
  total: number;
}
export type DeleteResult = "deleted" | "not_found" | "in_use";

// Every method takes companyId first and only ever touches that company's rows.

// ───── Clients ─────
export type ClientRecord = Client;
export type ClientInput = Omit<Client, "id" | "companyId" | "createdAt" | "updatedAt">;

/** One invoice with the sum of its non-voided payments, already in the invoice currency. */
export interface InvoiceDebtRow {
  clientId: string;
  currency: Currency;
  status: InvoiceStatus;
  totalMinor: bigint;
  paidMinor: bigint;
}

export interface OrderSummary {
  id: string;
  number: string;
  type: OrderType;
  status: OrderStatus;
  originCity: string;
  destinationCity: string;
  priceMinor: bigint;
  currency: Currency;
  plannedPickupAt: Date;
}

export interface ClientRepo {
  list(companyId: string, query: ListQuery): Promise<Page<ClientRecord>>;
  findById(companyId: string, id: string): Promise<ClientRecord | null>;
  create(companyId: string, input: ClientInput): Promise<ClientRecord>;
  update(companyId: string, id: string, patch: Partial<ClientInput>): Promise<ClientRecord | null>;
  delete(companyId: string, id: string): Promise<DeleteResult>;
  invoiceRows(companyId: string, clientIds: readonly string[]): Promise<InvoiceDebtRow[]>;
  recentOrders(companyId: string, clientId: string, limit: number): Promise<Page<OrderSummary>>;
}

// ───── Vehicle kinds ─────
export type VehicleKindRecord = VehicleKind;
export interface VehicleKindInput {
  code: string;
  name: string;
  nameRu: string | null;
  nameEn: string | null;
  sortOrder: number;
  isActive: boolean;
}
export interface VehicleKindRepo {
  list(companyId: string, status: ActiveFilter): Promise<VehicleKindRecord[]>;
  findById(companyId: string, id: string): Promise<VehicleKindRecord | null>;
  create(companyId: string, input: VehicleKindInput): Promise<VehicleKindRecord>;
  update(companyId: string, id: string, patch: Partial<Omit<VehicleKindInput, "code">>): Promise<VehicleKindRecord | null>;
  delete(companyId: string, id: string): Promise<DeleteResult>;
}

// ───── Vehicles ─────
export interface KindSummary {
  id: string;
  code: string;
  name: string;
  nameRu: string | null;
  nameEn: string | null;
}
export interface VehicleInput {
  kindId: string;
  plate: string;
  make: string | null;
  model: string | null;
  year: number | null;
  vin: string | null;
  capacityKg: number;
  capacityVolumeM3: number | null;
  odometerKm: number;
  gpsDeviceId: string | null;
  isActive: boolean;
  notes: string | null;
}
export interface VehicleRecord extends VehicleInput {
  id: string;
  companyId: string;
  kind: KindSummary;
}
export interface VehicleListQuery extends ListQuery {
  kindId: string | null;
}
export type VehicleCreateResult = { ok: true; vehicle: VehicleRecord } | { ok: false; used: number };
export interface VehicleRepo {
  list(companyId: string, query: VehicleListQuery): Promise<Page<VehicleRecord>>;
  findById(companyId: string, id: string): Promise<VehicleRecord | null>;
  /** Counts and inserts in one transaction under a company lock, so parallel requests cannot overshoot the limit. */
  createWithinLimit(companyId: string, input: VehicleInput, maxActive: number | null): Promise<VehicleCreateResult>;
  update(companyId: string, id: string, patch: Partial<VehicleInput>): Promise<VehicleRecord | null>;
  delete(companyId: string, id: string): Promise<DeleteResult>;
}

// ───── Drivers ─────
export interface LinkedUser {
  id: string;
  fullName: string;
  phone: string | null;
}
export interface DriverInput {
  fullName: string;
  phone: string;
  licenseNumber: string | null;
  licenseExpiresAt: Date | null;
  hireDate: Date | null;
  userId: string | null;
  isActive: boolean;
  notes: string | null;
}
export interface DriverRecord extends DriverInput {
  id: string;
  companyId: string;
  user: LinkedUser | null;
}
export interface DriverRepo {
  list(companyId: string, query: ListQuery): Promise<Page<DriverRecord>>;
  findById(companyId: string, id: string): Promise<DriverRecord | null>;
  findByUserId(companyId: string, userId: string): Promise<DriverRecord | null>;
  create(companyId: string, input: DriverInput): Promise<DriverRecord>;
  update(companyId: string, id: string, patch: Partial<DriverInput>): Promise<DriverRecord | null>;
  delete(companyId: string, id: string): Promise<DeleteResult>;
  /** Users with role DRIVER (pending or active) that have no driver profile yet. */
  listLinkableUsers(companyId: string): Promise<LinkedUser[]>;
}

// ───── Documents ─────
export type DocumentOwner = "vehicle" | "driver";
export interface ExpiringDocument {
  id: string;
  type: DocumentType;
  title: string;
  expiresAt: Date;
  vehicleId: string | null;
  driverId: string | null;
  clientId: string | null;
  orderId: string | null;
}
export interface DocumentRepo {
  earliestExpiryByOwner(companyId: string, owner: DocumentOwner, ids: readonly string[]): Promise<Map<string, Date>>;
  warnDays(companyId: string): Promise<number>;
  /** Documents (not deleted) whose expiry is on or before `until`, including already expired ones. */
  listExpiring(companyId: string, until: Date): Promise<ExpiringDocument[]>;
}

// ───── Plans ─────
export interface SubscriptionRecord {
  status: SubscriptionStatus;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date;
  plan: { code: string; name: string; maxVehicles: number; maxUsers: number | null };
}
export interface PlanRepo {
  subscription(companyId: string): Promise<SubscriptionRecord | null>;
  countActiveVehicles(companyId: string): Promise<number>;
  /** Pending and active users: an open invitation holds a seat. */
  countSeatUsers(companyId: string): Promise<number>;
}

export interface DomainDeps extends GuardDeps {
  readonly appUrl: string;
  readonly now: () => Date;
  readonly clients: ClientRepo;
  readonly vehicleKinds: VehicleKindRepo;
  readonly vehicles: VehicleRepo;
  readonly drivers: DriverRepo;
  readonly documents: DocumentRepo;
  readonly plans: PlanRepo;
  readonly entitlements?: EntitlementRepo;
}
