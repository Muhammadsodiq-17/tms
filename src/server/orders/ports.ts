import type { Currency, ImportStatus, OrderEventType, OrderStatus, OrderType, Role } from "@prisma/client";
import type { ComplianceDeps } from "@/server/compliance/ports";
import type { Page } from "@/server/domain/ports";
import type { AuditEntry } from "@/server/ports";

export interface TimeWindow {
  start: Date;
  end: Date;
}

export interface OrderFields {
  type: OrderType;
  clientId: string;
  cargoCategoryId: string;
  cargoDescription: string;
  weightKg: number;
  volumeM3: number | null;
  priceMinor: bigint;
  currency: Currency;
  originCountry: string;
  originCity: string;
  originAddress: string | null;
  destinationCountry: string;
  destinationCity: string;
  destinationAddress: string | null;
  plannedPickupAt: Date;
  plannedDeliveryAt: Date;
  borderCrossing: string | null;
  customsNotes: string | null;
  cmrNumber: string | null;
  notes: string | null;
}

export interface OrderRecord extends OrderFields {
  id: string;
  companyId: string;
  number: string;
  status: OrderStatus;
  clientName: string;
  vehicleId: string | null;
  vehiclePlate: string | null;
  driverId: string | null;
  driverName: string | null;
  categoryCode: string;
  categoryName: string;
  categoryNameRu: string | null;
  categoryNameEn: string | null;
  actualPickupAt: Date | null;
  actualDeliveryAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  createdAt: Date;
}

export interface OrdersActor {
  companyId: string;
  userId: string;
  role: Role;
  /** The Driver profile linked to the user; only set for the DRIVER role. */
  driverId: string | null;
}

export interface OrderListQuery {
  q: string | null;
  type: OrderType | null;
  status: OrderStatus | null;
  clientId: string | null;
  vehicleId: string | null;
  driverId: string | null;
  from: Date | null;
  to: Date | null;
  overdue: boolean;
  now: Date;
  limit: number;
  offset: number;
}

export interface OrderEventRecord {
  id: string;
  type: OrderEventType;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus | null;
  note: string | null;
  actorName: string | null;
  createdAt: Date;
}

export interface TripRecord {
  id: string;
  number: string;
  status: OrderStatus;
  vehicleId: string | null;
  driverId: string | null;
  plannedPickupAt: Date;
  plannedDeliveryAt: Date;
  originCity: string;
  destinationCity: string;
}

export interface TripFilter {
  window: TimeWindow;
  excludeOrderId: string | null;
  vehicleId: string | null;
  driverId: string | null;
  now: Date;
}

export interface Conflict {
  orderId: string;
  number: string;
  resource: "vehicle" | "driver";
  start: Date;
  end: Date;
}

export interface StatusChange {
  from: OrderStatus;
  to: OrderStatus;
  actorId: string;
  note: string | null;
  reason: string | null;
  at: Date;
}
export type TransitionResult = { ok: true; order: OrderRecord } | { ok: false; reason: "NOT_FOUND" } | { ok: false; reason: "STALE" };

export interface AssignRequest {
  vehicleId: string;
  driverId: string;
  window: TimeWindow;
  actorId: string;
  now: Date;
  note: string;
}
export type AssignResult =
  | { ok: true; order: OrderRecord }
  | { ok: false; reason: "NOT_FOUND" }
  | { ok: false; reason: "NOT_ASSIGNABLE" }
  | { ok: false; reason: "CONFLICT"; conflicts: Conflict[] };

export type UpdateResult = { ok: true; order: OrderRecord } | { ok: false; reason: "NOT_FOUND" } | { ok: false; reason: "LOCKED" };

// Every method takes companyId first and only ever touches that company's rows.
export interface OrderRepo {
  list(companyId: string, query: OrderListQuery): Promise<Page<OrderRecord>>;
  find(companyId: string, id: string): Promise<OrderRecord | null>;
  events(companyId: string, orderId: string): Promise<OrderEventRecord[]>;
  /** Reserves the number and inserts the order and its CREATED event in one transaction. */
  create(companyId: string, input: OrderFields, actorId: string, now: Date): Promise<OrderRecord>;
  update(companyId: string, id: string, patch: Partial<OrderFields>, allowedStatuses: readonly OrderStatus[]): Promise<UpdateResult>;
  /** Compare-and-set on the current status; writes the OrderEvent in the same transaction. */
  transition(companyId: string, id: string, change: StatusChange): Promise<TransitionResult>;
  /** Locks the vehicle and driver, re-checks overlaps, then assigns and writes the events, all in one transaction. */
  assign(companyId: string, id: string, request: AssignRequest): Promise<AssignResult>;
  activeTrips(companyId: string, filter: TripFilter): Promise<TripRecord[]>;
  scheduleTrips(companyId: string, from: Date, to: Date): Promise<TripRecord[]>;
}

// ───── Excel import ─────
export type RowError = { row: number; field: string; code: string };
/** The JSON-safe input of createOrderSchema (ids, ISO dates, price as a digit string). */
export type ImportRowData = Record<string, string | number | null>;
export type StoredImportRow = { row: number; data: ImportRowData };

export interface ImportLookups {
  clients: Array<{ id: string; name: string; tin: string | null; isActive: boolean }>;
  categories: Array<{ id: string; code: string; name: string; nameRu: string | null; nameEn: string | null; isActive: boolean }>;
}

export interface ImportJobRecord {
  id: string;
  companyId: string;
  status: ImportStatus;
  fileName: string;
  totalRows: number;
  successRows: number;
  failedRows: number;
  errors: RowError[];
  rows: StoredImportRow[];
  createdAt: Date;
}

export interface ImportRepo {
  lookups(companyId: string): Promise<ImportLookups>;
  createJob(
    companyId: string,
    input: { fileName: string; totalRows: number; failedRows: number; errors: RowError[]; rows: StoredImportRow[]; actorId: string },
  ): Promise<ImportJobRecord>;
  findJob(companyId: string, id: string): Promise<ImportJobRecord | null>;
  /** PENDING -> RUNNING, atomically; false when someone else already claimed it. */
  claimJob(companyId: string, id: string): Promise<boolean>;
  failJob(companyId: string, id: string, errors: RowError[]): Promise<void>;
  /** Re-checks clients and categories, reserves the numbers, inserts every order with its CREATED event and completes the job, in one transaction. */
  commitJob(companyId: string, id: string, rows: readonly OrderFields[], actorId: string, audit: AuditEntry): Promise<{ created: number }>;
}

export interface OrdersDeps extends ComplianceDeps {
  readonly orders: OrderRepo;
  readonly imports: ImportRepo;
}