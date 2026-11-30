import type { ImportStatus, OrderEventType, OrderStatus, Role } from "@prisma/client";
import ExcelJS from "exceljs";
import { ApiError, jsonResponse } from "@/server/http";
import { handleImportCommit, handleImportPreview, handleImportTemplate } from "@/server/import/handlers";
import { IMPORT_COLUMNS } from "@/server/import/orders-excel";
import { OCCUPYING_STATUSES, ONGOING_STATUSES, conflictsFor } from "@/server/orders/availability";
import {
  handleAssignOrder, handleAvailability, handleChangeStatus, handleCreateOrder, handleGetOrder, handleListOrders,
  handleSuggestAssignment, handleUpdateOrder,
} from "@/server/orders/handlers";
import { formatOrderNumber } from "@/server/orders/numbering";
import type {
  ImportJobRecord, ImportRepo, OrderFields, OrderRecord, OrderRepo, OrdersDeps, RowError, StoredImportRow, TripRecord,
} from "@/server/orders/ports";
import { overdueKind } from "@/server/orders/status";
import { handleSchedule } from "@/server/schedule/handlers";
import { createComplianceWorld, type ComplianceWorld, type SeededIds } from "./compliance";
import { DAY_MS } from "./domain";
import { jsonRequest, type RequestOptions } from "./memory";

export const day = (offset: number, hour = 0): Date => new Date(Date.UTC(2026, 10, 25 + offset, hour));
export const iso = (offset: number, hour = 0): string => day(offset, hour).toISOString();

interface StoredOrder {
  id: string;
  companyId: string;
  number: string;
  status: OrderStatus;
  fields: OrderFields;
  vehicleId: string | null;
  driverId: string | null;
  actualPickupAt: Date | null;
  actualDeliveryAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  createdAt: Date;
}
export interface StoredEvent {
  companyId: string;
  orderId: string;
  type: OrderEventType;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus | null;
  note: string | null;
  actorId: string | null;
  createdAt: Date;
}
interface JobRow {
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

export interface Setup {
  companyId: string;
  ownerId: string;
  cookie: string;
  ids: SeededIds;
  clientId: string;
  truckId: string;
  tankerId: string;
  driverId: string;
}
export interface OrderJson {
  id: string;
  number: string;
  status: string;
  type: string;
  overdue: string | null;
  vehicleId: string | null;
  driverId: string | null;
  cancelReason: string | null;
  actualPickupAt: string | null;
  actualDeliveryAt: string | null;
  priceMinor: string;
  currency: string;
  originCountry: string;
  destinationCountry: string;
  plannedPickupAt: string;
  plannedDeliveryAt: string;
  clientName: string;
}

export interface OrdersWorld {
  cw: ComplianceWorld;
  deps: OrdersDeps;
  clock: { value: number };
  events(orderId: string): StoredEvent[];
  allOrders(companyId: string): StoredOrder[];
  jobStatus(jobId: string): ImportStatus | undefined;
  dispatch(request: Request): Promise<Response>;
  call(method: string, path: string, options?: RequestOptions): Promise<Response>;
  setup(name: string, phone: string): Promise<Setup>;
  login(companyId: string, role: Role, phone: string): Promise<{ userId: string; cookie: string }>;
  localBody(setup: Setup, overrides?: Record<string, unknown>): Record<string, unknown>;
  create(setup: Setup, overrides?: Record<string, unknown>): Promise<OrderJson>;
  /** Inserts an order straight into the store, with any status, vehicle, driver and window. */
  insert(
    setup: Setup,
    options?: { status?: OrderStatus; vehicleId?: string | null; driverId?: string | null; pickup?: Date; delivery?: Date; overrides?: Partial<OrderFields> },
  ): string;
}

export async function buildXlsx(rows: Array<Record<string, string | number | Date>>, headers: readonly string[] = IMPORT_COLUMNS): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Orders");
  sheet.addRow([...headers]);
  for (const row of rows) sheet.addRow(headers.map((header) => row[header] ?? null));
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

export function uploadRequest(path: string, bytes: Uint8Array, cookie: string | undefined, fileName = "orders.xlsx"): Request {
  const form = new FormData();
form.set("file", new File([new Uint8Array(bytes)], fileName, { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const headers = new Headers({ origin: "http://localhost:3000" });
  if (cookie !== undefined) headers.set("cookie", cookie);
  return new Request(`http://localhost:3000${path}`, { method: "POST", headers, body: form });
}

export function createOrdersWorld(): OrdersWorld {
  const cw = createComplianceWorld();
  const orders = new Map<string, StoredOrder>();
  const events: StoredEvent[] = [];
  const counters = new Map<string, number>();
  const jobs = new Map<string, JobRow>();
  let seq = 0;
  const nextId = (prefix: string): string => {
    seq += 1;
    return `${prefix}_o${seq}`;
  };
  const now = (): Date => cw.deps.now();

  const reserve = (companyId: string, count: number, year: number): string[] => {
    const first = counters.get(companyId) ?? 1;
    counters.set(companyId, first + count);
    return Array.from({ length: count }, (_, index) => formatOrderNumber(year, first + index));
  };
  const insertOrder = (
    companyId: string,
    fields: OrderFields,
    number: string,
    actorId: string | null,
    at: Date,
    extra: { status?: OrderStatus; vehicleId?: string | null; driverId?: string | null } = {},
  ): StoredOrder => {
    const stored: StoredOrder = {
      id: nextId("order"), companyId, number, status: extra.status ?? "NEW", fields: { ...fields },
      vehicleId: extra.vehicleId ?? null, driverId: extra.driverId ?? null,
      actualPickupAt: null, actualDeliveryAt: null, cancelledAt: null, cancelReason: null, createdAt: at,
    };
    orders.set(stored.id, stored);
    events.push({ companyId, orderId: stored.id, type: "CREATED", fromStatus: null, toStatus: "NEW", note: null, actorId, createdAt: at });
    return stored;
  };
  const own = (companyId: string, id: string): StoredOrder | null => {
    const row = orders.get(id);
    return row !== undefined && row.companyId === companyId ? row : null;
  };
  const hydrate = async (o: StoredOrder): Promise<OrderRecord> => {
    const [client, vehicle, driver, category] = await Promise.all([
      cw.deps.clients.findById(o.companyId, o.fields.clientId),
      o.vehicleId === null ? Promise.resolve(null) : cw.deps.vehicles.findById(o.companyId, o.vehicleId),
      o.driverId === null ? Promise.resolve(null) : cw.deps.drivers.findById(o.companyId, o.driverId),
      cw.deps.cargo.findCategory(o.companyId, o.fields.cargoCategoryId),
    ]);
    return {
      ...o.fields, id: o.id, companyId: o.companyId, number: o.number, status: o.status,
      clientName: client === null ? "?" : client.name,
      vehicleId: o.vehicleId, vehiclePlate: vehicle === null ? null : vehicle.plate,
      driverId: o.driverId, driverName: driver === null ? null : driver.fullName,
      categoryCode: category === null ? "?" : category.code, categoryName: category === null ? "?" : category.name,
      categoryNameRu: category === null ? null : category.nameRu, categoryNameEn: category === null ? null : category.nameEn,
      actualPickupAt: o.actualPickupAt, actualDeliveryAt: o.actualDeliveryAt, cancelledAt: o.cancelledAt, cancelReason: o.cancelReason, createdAt: o.createdAt,
    };
  };
  const toTrip = (o: StoredOrder): TripRecord => ({
    id: o.id, number: o.number, status: o.status, vehicleId: o.vehicleId, driverId: o.driverId,
    plannedPickupAt: o.fields.plannedPickupAt, plannedDeliveryAt: o.fields.plannedDeliveryAt,
    originCity: o.fields.originCity, destinationCity: o.fields.destinationCity,
  });

  const orderRepo: OrderRepo = {
    async list(companyId, q) {
      const all = await Promise.all([...orders.values()].filter((o) => o.companyId === companyId).map(hydrate));
      const needle = q.q === null ? null : q.q.toLowerCase();
      const rows = all
        .filter(
          (o) =>
            (q.type === null || o.type === q.type) &&
            (q.status === null || o.status === q.status) &&
            (q.clientId === null || o.clientId === q.clientId) &&
            (q.vehicleId === null || o.vehicleId === q.vehicleId) &&
            (q.driverId === null || o.driverId === q.driverId) &&
            (q.from === null || o.plannedPickupAt.getTime() >= q.from.getTime()) &&
            (q.to === null || o.plannedPickupAt.getTime() < q.to.getTime()) &&
            (!q.overdue || overdueKind(o, q.now) !== null) &&
            (needle === null || [o.number, o.clientName, o.originCity, o.destinationCity, o.cmrNumber ?? "", o.cargoDescription].some((text) => text.toLowerCase().includes(needle))),
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.number.localeCompare(a.number));
      return { items: rows.slice(q.offset, q.offset + q.limit), total: rows.length };
    },
    async find(companyId, id) {
      const row = own(companyId, id);
      return row === null ? null : hydrate(row);
    },
    async events(companyId, orderId) {
      return events
        .filter((e) => e.companyId === companyId && e.orderId === orderId)
        .map((e, index) => ({ id: `event_${index}`, type: e.type, fromStatus: e.fromStatus, toStatus: e.toStatus, note: e.note, actorName: e.actorId, createdAt: e.createdAt }));
    },
    async create(companyId, input, actorId, at) {
      const [number] = reserve(companyId, 1, at.getUTCFullYear());
      return hydrate(insertOrder(companyId, input, number ?? "", actorId, at));
    },
    async update(companyId, id, patch, allowed) {
      const row = own(companyId, id);
      if (row === null) return { ok: false, reason: "NOT_FOUND" };
      if (!allowed.includes(row.status)) return { ok: false, reason: "LOCKED" };
      Object.assign(row.fields, patch);
      return { ok: true, order: await hydrate(row) };
    },
    async transition(companyId, id, change) {
      const row = own(companyId, id);
      if (row === null) return { ok: false, reason: "NOT_FOUND" };
      if (row.status !== change.from) return { ok: false, reason: "STALE" };
      row.status = change.to;
      if (change.to === "IN_TRANSIT") row.actualPickupAt = change.at;
      if (change.to === "DELIVERED") row.actualDeliveryAt = change.at;
      if (change.to === "CANCELLED") {
        row.cancelledAt = change.at;
        row.cancelReason = change.reason;
      }
      events.push({ companyId, orderId: id, type: "STATUS_CHANGE", fromStatus: change.from, toStatus: change.to, note: change.note ?? change.reason, actorId: change.actorId, createdAt: change.at });
      return { ok: true, order: await hydrate(row) };
    },
    async assign(companyId, id, request) {
      const row = own(companyId, id);
      if (row === null) return { ok: false, reason: "NOT_FOUND" };
      if (row.status !== "NEW" && row.status !== "ASSIGNED") return { ok: false, reason: "NOT_ASSIGNABLE" };
      const trips = [...orders.values()]
        .filter((o) => o.companyId === companyId && o.id !== id && OCCUPYING_STATUSES.includes(o.status))
        .map(toTrip);
      const conflicts = conflictsFor(trips, { vehicleId: request.vehicleId, driverId: request.driverId }, request.window, request.now);
      if (conflicts.length > 0) return { ok: false, reason: "CONFLICT", conflicts };
      const previous = row.status;
      row.vehicleId = request.vehicleId;
      row.driverId = request.driverId;
      row.status = "ASSIGNED";
      events.push({ companyId, orderId: id, type: "ASSIGNMENT", fromStatus: null, toStatus: null, note: request.note, actorId: request.actorId, createdAt: request.now });
      if (previous === "NEW") {
        events.push({ companyId, orderId: id, type: "STATUS_CHANGE", fromStatus: "NEW", toStatus: "ASSIGNED", note: null, actorId: request.actorId, createdAt: request.now });
      }
      return { ok: true, order: await hydrate(row) };
    },
    async activeTrips(companyId, filter) {
      return [...orders.values()]
        .filter(
          (o) =>
            o.companyId === companyId &&
            OCCUPYING_STATUSES.includes(o.status) &&
            o.id !== filter.excludeOrderId &&
            (filter.vehicleId === null && filter.driverId === null
              ? o.vehicleId !== null || o.driverId !== null
              : o.vehicleId === filter.vehicleId || o.driverId === filter.driverId),
        )
        .map(toTrip);
    },
    async scheduleTrips(companyId, from, to) {
      return [...orders.values()]
        .filter(
          (o) =>
            o.companyId === companyId && o.status !== "CANCELLED" && (o.vehicleId !== null || o.driverId !== null) &&
            o.fields.plannedPickupAt.getTime() < to.getTime() &&
            (o.fields.plannedDeliveryAt.getTime() >= from.getTime() || ONGOING_STATUSES.includes(o.status)),
        )
        .map(toTrip);
    },
  };

  const toJob = (job: JobRow): ImportJobRecord => ({ ...job });
  const importRepo: ImportRepo = {
    async lookups(companyId) {
      const clients = await cw.deps.clients.list(companyId, { q: null, status: "all", limit: 100, offset: 0 });
      const categories = await cw.deps.cargo.listCategories(companyId, "all");
      return {
        clients: clients.items.map((c) => ({ id: c.id, name: c.name, tin: c.tin, isActive: c.isActive })),
        categories: categories.map((c) => ({ id: c.id, code: c.code, name: c.name, nameRu: c.nameRu, nameEn: c.nameEn, isActive: c.isActive })),
      };
    },
    async createJob(companyId, input) {
      const job: JobRow = { id: nextId("job"), companyId, status: "PENDING", fileName: input.fileName, totalRows: input.totalRows, successRows: 0, failedRows: input.failedRows, errors: input.errors, rows: input.rows, createdAt: now() };
      jobs.set(job.id, job);
      return toJob(job);
    },
    async findJob(companyId, id) {
      const job = jobs.get(id);
      return job !== undefined && job.companyId === companyId ? toJob(job) : null;
    },
    async claimJob(companyId, id) {
      const job = jobs.get(id);
      if (job === undefined || job.companyId !== companyId || job.status !== "PENDING") return false;
      job.status = "RUNNING";
      return true;
    },
    async failJob(companyId, id, errors) {
      const job = jobs.get(id);
      if (job !== undefined && job.companyId === companyId) {
        job.status = "FAILED";
        job.errors = errors;
      }
    },
    async commitJob(companyId, id, rows, actorId, audit) {
      for (const fields of rows) {
        const client = await cw.deps.clients.findById(companyId, fields.clientId);
        const category = await cw.deps.cargo.findCategory(companyId, fields.cargoCategoryId);
        if (client === null || !client.isActive || category === null || !category.isActive) throw new ApiError(409, "IMPORT_STALE");
      }
      const numbers = reserve(companyId, rows.length, now().getUTCFullYear());
      rows.forEach((fields, index) => insertOrder(companyId, fields, numbers[index] ?? "", actorId, now()));
      const job = jobs.get(id);
      if (job !== undefined) {
        job.status = "COMPLETED";
        job.successRows = rows.length;
      }
      cw.dw.world.auditLog.push(audit);
      return { created: rows.length };
    },
  };

  const deps: OrdersDeps = { ...cw.deps, orders: orderRepo, imports: importRepo };

  const dispatch = async (request: Request): Promise<Response> => {
    const segments = new URL(request.url).pathname.split("/").filter(Boolean);
    const [, area, second, third] = segments;
    const verb = request.method.toUpperCase();
    if (area === "schedule") return handleSchedule(request, deps);
    if (area === "orders") {
      if (second === undefined) return verb === "GET" ? handleListOrders(request, deps) : handleCreateOrder(request, deps);
      if (second === "availability") return handleAvailability(request, deps);
      if (second === "import") {
        if (third === "preview") return handleImportPreview(request, deps);
        if (third === "commit") return handleImportCommit(request, deps);
        if (third === "template") return handleImportTemplate(request, deps);
      }
      if (third === undefined) return verb === "GET" ? handleGetOrder(request, deps, second) : handleUpdateOrder(request, deps, second);
      if (third === "assign") return verb === "GET" ? handleSuggestAssignment(request, deps, second) : handleAssignOrder(request, deps, second);
      if (third === "status") return handleChangeStatus(request, deps, second);
    }
    return jsonResponse({ error: { code: "NO_ROUTE" } }, 404);
  };

  const world: OrdersWorld = {
    cw,
    deps,
    clock: cw.dw.world.clock,
    events: (orderId) => events.filter((e) => e.orderId === orderId),
    allOrders: (companyId) => [...orders.values()].filter((o) => o.companyId === companyId),
    jobStatus: (jobId) => jobs.get(jobId)?.status,
    dispatch,
    call: (method, path, options) => dispatch(jsonRequest(method, path, options)),
    async setup(name, phone) {
      const owner = await cw.makeCompany(name, phone);
      const ids = cw.seedDefaults(owner.companyId);
      const client = cw.dw.addClient(owner.companyId, `${name} Client`);
      const addVehicle = (kind: string, plate: string, capacityKg: number) => {
        const vehicle = cw.dw.addVehicle(owner.companyId, ids.kindId(kind), plate, { capacityKg });
        for (const type of ["VEHICLE_REGISTRATION", "INSURANCE"] as const) {
          cw.addDoc(owner.companyId, { subject: "vehicle", ownerId: vehicle.id, type, expiresAt: day(300) });
        }
        return vehicle;
      };
      const truck = addVehicle("TRUCK", "01A111AA", 20_000);
      const tanker = addVehicle("TANKER", "01B222BB", 30_000);
      const driver = cw.dw.addDriver(owner.companyId, "Driver One", "+998901110001", { licenseExpiresAt: day(300) });
      return { companyId: owner.companyId, ownerId: owner.ownerId, cookie: owner.cookie, ids, clientId: client.id, truckId: truck.id, tankerId: tanker.id, driverId: driver.id };
    },
    login: (companyId, role, phone) => cw.login(companyId, role, phone),
    localBody: (setup, overrides = {}) => ({
      type: "LOCAL",
      clientId: setup.clientId,
      cargoCategoryId: setup.ids.categoryId("GENERAL"),
      cargoDescription: "Konteyner yuki",
      weightKg: 10_000,
      priceMinor: "150000000",
      currency: "UZS",
      originCity: "Toshkent",
      destinationCity: "Samarqand",
      plannedPickupAt: iso(1, 8),
      plannedDeliveryAt: iso(2, 8),
      ...overrides,
    }),
    async create(setup, overrides = {}) {
      const response = await world.call("POST", "/api/orders", { cookie: setup.cookie, body: world.localBody(setup, overrides) });
      if (response.status !== 201) throw new Error(`create failed: ${response.status} ${await response.text()}`);
      return ((await response.json()) as { order: OrderJson }).order;
    },
    insert(setup, options = {}) {
      const fields: OrderFields = {
        type: "LOCAL", clientId: setup.clientId, cargoCategoryId: setup.ids.categoryId("GENERAL"), cargoDescription: "Direct", weightKg: 1000,
        volumeM3: null, priceMinor: 1_000_000n, currency: "UZS", originCountry: "UZ", originCity: "Toshkent", originAddress: null,
        destinationCountry: "UZ", destinationCity: "Buxoro", destinationAddress: null,
        plannedPickupAt: options.pickup ?? day(1, 8), plannedDeliveryAt: options.delivery ?? day(2, 8),
        borderCrossing: null, customsNotes: null, cmrNumber: null, notes: null, ...options.overrides,
      };
      const [number] = reserve(setup.companyId, 1, 2026);
      return insertOrder(setup.companyId, fields, number ?? "", null, now(), { status: options.status, vehicleId: options.vehicleId, driverId: options.driverId }).id;
    },
  };
  return world;
}

export { DAY_MS };