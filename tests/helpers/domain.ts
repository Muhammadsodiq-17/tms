import type { Currency, InvoiceStatus, OrderStatus, OrderType, Role, SubscriptionStatus } from "@prisma/client";
import { normalizePlate } from "@/lib/plate";
import { handleCreateClient, handleDeleteClient, handleGetClient, handleListClients, handleUpdateClient } from "@/server/clients/handlers";
import type {
  ActiveFilter,
  ClientRecord,
  DeleteResult,
  DocumentOwner,
  DomainDeps,
  DriverRecord,
  InvoiceDebtRow,
  KindSummary,
  ListQuery,
  OrderSummary,
  Page,
  SubscriptionRecord,
  VehicleKindRecord,
  VehicleRecord,
} from "@/server/domain/ports";
import {
  handleCreateDriver,
  handleDeleteDriver,
  handleGetDriver,
  handleLinkableUsers,
  handleListDrivers,
  handleUpdateDriver,
} from "@/server/drivers/handlers";
import { ApiError, jsonResponse } from "@/server/http";
import { handlePlanUsage } from "@/server/plans/handlers";
import {
  handleCreateVehicleKind,
  handleDeleteVehicleKind,
  handleListVehicleKinds,
  handleUpdateVehicleKind,
} from "@/server/vehicle-kinds/handlers";
import { handleCreateVehicle, handleDeleteVehicle, handleGetVehicle, handleListVehicles, handleUpdateVehicle } from "@/server/vehicles/handlers";
import { createTestWorld, jsonRequest, type RequestOptions, type TestWorld } from "./memory";

export const DAY_MS = 86_400_000;
export const TRIAL_PLAN = { code: "TRIAL", name: "Sinov", maxVehicles: 3, maxUsers: 3 };

export async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

interface StoredDocument {
  id: string;
  companyId: string;
  vehicleId: string | null;
  driverId: string | null;
  clientId: string | null;
  orderId: string | null;
  title: string;
  expiresAt: Date | null;
  deletedAt: Date | null;
}

export interface DomainWorld {
  world: TestWorld;
  deps: DomainDeps;
  call(method: string, path: string, options?: RequestOptions): Promise<Response>;
  makeCompany(name: string, phone: string): Promise<{ companyId: string; ownerId: string; cookie: string }>;
  login(companyId: string, role: Role, phone: string): Promise<{ userId: string; cookie: string }>;
  setPlan(companyId: string, plan?: SubscriptionRecord["plan"], options?: { status?: SubscriptionStatus; trialEndsAt?: Date | null }): void;
  clearSubscription(companyId: string): void;
  markInUse(id: string): void;
  addClient(companyId: string, name: string, overrides?: Partial<ClientRecord>): ClientRecord;
  addKind(companyId: string, code: string, overrides?: Partial<VehicleKindRecord>): VehicleKindRecord;
  addVehicle(companyId: string, kindId: string, plate: string, overrides?: Partial<VehicleRecord>): VehicleRecord;
  addDriver(companyId: string, fullName: string, phone: string, overrides?: Partial<DriverRecord>): DriverRecord;
  addInvoice(companyId: string, clientId: string, row: { currency: Currency; status: InvoiceStatus; totalMinor: bigint; paidMinor: bigint }): void;
  addOrder(companyId: string, clientId: string, number: string): void;
  addDocument(companyId: string, input: { vehicleId?: string; driverId?: string; title?: string; expiresAt: Date | null; deletedAt?: Date | null }): void;
}

const matches = (q: string | null, ...fields: Array<string | null>): boolean =>
  q === null || fields.some((field) => field !== null && field.toLowerCase().includes(q.toLowerCase()));
const activeOk = (status: ActiveFilter, isActive: boolean): boolean => status === "all" || (status === "active") === isActive;
const pageOf = <T>(rows: T[], query: ListQuery): Page<T> => ({ items: rows.slice(query.offset, query.offset + query.limit), total: rows.length });
const definedOnly = <T extends object>(patch: T): Partial<T> =>
  Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as Partial<T>;

function own<T extends { companyId: string }>(map: Map<string, T>, companyId: string, id: string): T | null {
  const row = map.get(id);
  return row !== undefined && row.companyId === companyId ? row : null;
}

export function createDomainWorld(): DomainWorld {
  const world = createTestWorld();
  const now = world.deps.now;
  let seq = 0;
  const nextId = (prefix: string): string => {
    seq += 1;
    return `${prefix}_d${seq}`;
  };
  const inUse = new Set<string>();
  const warnDays = new Map<string, number>();
  const subscriptions = new Map<string, SubscriptionRecord>();
  const clients = new Map<string, ClientRecord>();
  const kinds = new Map<string, VehicleKindRecord>();
  const vehicles = new Map<string, VehicleRecord>();
  const drivers = new Map<string, DriverRecord>();
  const invoices: Array<InvoiceDebtRow & { companyId: string }> = [];
  const orders: Array<OrderSummary & { companyId: string; clientId: string }> = [];
  const documents: StoredDocument[] = [];

  const remove = <T extends { companyId: string }>(map: Map<string, T>, companyId: string, id: string): DeleteResult => {
    if (own(map, companyId, id) === null) return "not_found";
    if (inUse.has(id)) return "in_use";
    map.delete(id);
    return "deleted";
  };
  const kindSummary = (kindId: string): KindSummary => {
    const kind = kinds.get(kindId);
    if (kind === undefined) throw new Error(`unknown kind ${kindId}`);
    return { id: kind.id, code: kind.code, name: kind.name, nameRu: kind.nameRu, nameEn: kind.nameEn };
  };
  const linkedUser = (userId: string | null): DriverRecord["user"] => {
    const user = userId === null ? undefined : world.users.get(userId);
    return user === undefined ? null : { id: user.id, fullName: user.fullName, phone: user.phone };
  };
  const companyVehicles = (companyId: string): VehicleRecord[] => [...vehicles.values()].filter((v) => v.companyId === companyId);
  const companyDrivers = (companyId: string): DriverRecord[] => [...drivers.values()].filter((d) => d.companyId === companyId);

  function assertVehicleUnique(companyId: string, plate: string | undefined, gps: string | null | undefined, selfId: string | null): void {
    const others = companyVehicles(companyId).filter((v) => v.id !== selfId);
    if (plate !== undefined && others.some((v) => v.plate === plate)) throw new ApiError(409, "PLATE_IN_USE");
    if (gps !== undefined && gps !== null && others.some((v) => v.gpsDeviceId === gps)) throw new ApiError(409, "GPS_DEVICE_IN_USE");
  }
  function assertDriverUnique(companyId: string, phone: string | undefined, userId: string | null | undefined, selfId: string | null): void {
    const others = companyDrivers(companyId).filter((d) => d.id !== selfId);
    if (phone !== undefined && others.some((d) => d.phone === phone)) throw new ApiError(409, "PHONE_IN_USE");
    if (userId !== undefined && userId !== null && others.some((d) => d.userId === userId)) throw new ApiError(409, "USER_ALREADY_LINKED");
  }

  const deps: DomainDeps = {
    sessions: world.deps.sessions,
    users: world.deps.users,
    engine: world.deps.engine,
    appUrl: world.deps.appUrl,
    now,
    clients: {
      async list(companyId, query) {
        const rows = [...clients.values()]
          .filter((c) => c.companyId === companyId && activeOk(query.status, c.isActive) && matches(query.q, c.name, c.legalName, c.tin, c.phone, c.contactPerson))
          .sort((a, b) => a.name.localeCompare(b.name));
        return pageOf(rows.map((c) => ({ ...c })), query);
      },
      async findById(companyId, id) {
        const row = own(clients, companyId, id);
        return row === null ? null : { ...row };
      },
      async create(companyId, input) {
        if (input.tin !== null && [...clients.values()].some((c) => c.companyId === companyId && c.tin === input.tin)) {
          throw new ApiError(409, "TIN_IN_USE");
        }
        const record: ClientRecord = { ...input, id: nextId("client"), companyId, createdAt: now(), updatedAt: now() };
        clients.set(record.id, record);
        return { ...record };
      },
      async update(companyId, id, patch) {
        const row = own(clients, companyId, id);
        if (row === null) return null;
        if (patch.tin !== undefined && patch.tin !== null && [...clients.values()].some((c) => c.id !== id && c.companyId === companyId && c.tin === patch.tin)) {
          throw new ApiError(409, "TIN_IN_USE");
        }
        Object.assign(row, definedOnly(patch));
        return { ...row };
      },
      async delete(companyId, id) {
        return remove(clients, companyId, id);
      },
      async invoiceRows(companyId, ids) {
        return invoices.filter((i) => i.companyId === companyId && ids.includes(i.clientId)).map(({ companyId: _ignored, ...row }) => row);
      },
      async recentOrders(companyId, clientId, limit) {
        const rows = orders.filter((o) => o.companyId === companyId && o.clientId === clientId).reverse();
        return { items: rows.slice(0, limit).map(({ companyId: _a, clientId: _b, ...order }) => order), total: rows.length };
      },
    },
    vehicleKinds: {
      async list(companyId, status) {
        return [...kinds.values()]
          .filter((k) => k.companyId === companyId && activeOk(status, k.isActive))
          .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
          .map((k) => ({ ...k }));
      },
      async findById(companyId, id) {
        const row = own(kinds, companyId, id);
        return row === null ? null : { ...row };
      },
      async create(companyId, input) {
        if ([...kinds.values()].some((k) => k.companyId === companyId && k.code === input.code)) throw new ApiError(409, "CODE_IN_USE");
        const record: VehicleKindRecord = { ...input, id: nextId("kind"), companyId, createdAt: now(), updatedAt: now() };
        kinds.set(record.id, record);
        return { ...record };
      },
      async update(companyId, id, patch) {
        const row = own(kinds, companyId, id);
        if (row === null) return null;
        Object.assign(row, definedOnly(patch));
        return { ...row };
      },
      async delete(companyId, id) {
        const row = own(kinds, companyId, id);
        if (row !== null && [...vehicles.values()].some((v) => v.kindId === id)) return "in_use";
        return remove(kinds, companyId, id);
      },
    },
    vehicles: {
      async list(companyId, query) {
        const rows = companyVehicles(companyId)
          .filter(
            (v) =>
              activeOk(query.status, v.isActive) &&
              (query.kindId === null || v.kindId === query.kindId) &&
              (query.q === null ||
                (normalizePlate(query.q) !== "" && v.plate.includes(normalizePlate(query.q))) ||
                matches(query.q, v.make, v.model, v.gpsDeviceId, v.vin)),
          )
          .sort((a, b) => a.plate.localeCompare(b.plate));
        return pageOf(rows.map((v) => ({ ...v })), query);
      },
      async findById(companyId, id) {
        const row = own(vehicles, companyId, id);
        return row === null ? null : { ...row };
      },
      async createWithinLimit(companyId, input, maxActive) {
        const used = companyVehicles(companyId).filter((v) => v.isActive).length;
        if (maxActive !== null && input.isActive && used >= maxActive) return { ok: false, used };
        assertVehicleUnique(companyId, input.plate, input.gpsDeviceId, null);
        const record: VehicleRecord = { ...input, id: nextId("vehicle"), companyId, kind: kindSummary(input.kindId) };
        vehicles.set(record.id, record);
        return { ok: true, vehicle: { ...record } };
      },
      async update(companyId, id, patch) {
        const row = own(vehicles, companyId, id);
        if (row === null) return null;
        assertVehicleUnique(companyId, patch.plate, patch.gpsDeviceId, id);
        Object.assign(row, definedOnly(patch));
        if (patch.kindId !== undefined) row.kind = kindSummary(patch.kindId);
        return { ...row };
      },
      async delete(companyId, id) {
        return remove(vehicles, companyId, id);
      },
    },
    drivers: {
      async list(companyId, query) {
        const rows = companyDrivers(companyId)
          .filter((d) => activeOk(query.status, d.isActive) && matches(query.q, d.fullName, d.phone, d.licenseNumber))
          .sort((a, b) => a.fullName.localeCompare(b.fullName));
        return pageOf(rows.map((d) => ({ ...d })), query);
      },
      async findById(companyId, id) {
        const row = own(drivers, companyId, id);
        return row === null ? null : { ...row };
      },
      async findByUserId(companyId, userId) {
        const row = companyDrivers(companyId).find((d) => d.userId === userId);
        return row === undefined ? null : { ...row };
      },
      async create(companyId, input) {
        assertDriverUnique(companyId, input.phone, input.userId, null);
        const record: DriverRecord = { ...input, id: nextId("driver"), companyId, user: linkedUser(input.userId) };
        drivers.set(record.id, record);
        return { ...record };
      },
      async update(companyId, id, patch) {
        const row = own(drivers, companyId, id);
        if (row === null) return null;
        assertDriverUnique(companyId, patch.phone, patch.userId, id);
        Object.assign(row, definedOnly(patch));
        if (patch.userId !== undefined) row.user = linkedUser(patch.userId);
        return { ...row };
      },
      async delete(companyId, id) {
        return remove(drivers, companyId, id);
      },
      async listLinkableUsers(companyId) {
        const linked = new Set(companyDrivers(companyId).map((d) => d.userId));
        return [...world.users.values()]
          .filter((u) => u.companyId === companyId && u.role === "DRIVER" && u.status !== "BLOCKED" && !linked.has(u.id))
          .map((u) => ({ id: u.id, fullName: u.fullName, phone: u.phone }));
      },
    },
    documents: {
      async earliestExpiryByOwner(companyId, owner: DocumentOwner, ids) {
        const result = new Map<string, Date>();
        for (const doc of documents) {
          const ownerId = owner === "vehicle" ? doc.vehicleId : doc.driverId;
          if (doc.companyId !== companyId || doc.deletedAt !== null || doc.expiresAt === null || ownerId === null || !ids.includes(ownerId)) continue;
          const current = result.get(ownerId);
          if (current === undefined || doc.expiresAt < current) result.set(ownerId, doc.expiresAt);
        }
        return result;
      },
      async warnDays(companyId) {
        return warnDays.get(companyId) ?? 30;
      },
      async listExpiring(companyId, until) {
        return documents
          .flatMap((doc) =>
            doc.companyId === companyId && doc.deletedAt === null && doc.expiresAt !== null && doc.expiresAt <= until
              ? [{ id: doc.id, type: "OTHER" as const, title: doc.title, expiresAt: doc.expiresAt, vehicleId: doc.vehicleId, driverId: doc.driverId, clientId: doc.clientId, orderId: doc.orderId }]
              : [],
          )
          .sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime());
      },
    },
    plans: {
      async subscription(companyId) {
        return subscriptions.get(companyId) ?? null;
      },
      async countActiveVehicles(companyId) {
        return companyVehicles(companyId).filter((v) => v.isActive).length;
      },
      async countSeatUsers(companyId) {
        return [...world.users.values()].filter((u) => u.companyId === companyId && (u.status === "ACTIVE" || u.status === "PENDING")).length;
      },
    },
  };

  const dispatch = (
    handlers: {
      list: (r: Request, d: DomainDeps) => Promise<Response>;
      create: (r: Request, d: DomainDeps) => Promise<Response>;
      get?: (r: Request, d: DomainDeps, id: string) => Promise<Response>;
      update: (r: Request, d: DomainDeps, id: string) => Promise<Response>;
      remove: (r: Request, d: DomainDeps, id: string) => Promise<Response>;
    },
    method: string,
    request: Request,
    id: string | undefined,
  ): Promise<Response> => {
    if (id === undefined) return method === "GET" ? handlers.list(request, deps) : handlers.create(request, deps);
    if (method === "GET" && handlers.get !== undefined) return handlers.get(request, deps, id);
    if (method === "PATCH") return handlers.update(request, deps, id);
    if (method === "DELETE") return handlers.remove(request, deps, id);
    return Promise.resolve(jsonResponse({ error: { code: "METHOD_NOT_ALLOWED" } }, 405));
  };

  const setPlan: DomainWorld["setPlan"] = (companyId, plan = TRIAL_PLAN, options = {}) => {
    const trialEndsAt = options.trialEndsAt === undefined ? new Date(now().getTime() + 14 * DAY_MS) : options.trialEndsAt;
    subscriptions.set(companyId, {
      status: options.status ?? "TRIAL",
      trialEndsAt,
      currentPeriodEnd: new Date(now().getTime() + 14 * DAY_MS),
      plan,
    });
  };

  return {
    world,
    deps,
    async call(method, path, options = {}) {
      const request = jsonRequest(method, path, options);
      const [, , resource, id] = new URL(request.url).pathname.split("/");
      const verb = method.toUpperCase();
      switch (resource) {
        case "clients":
          return dispatch({ list: handleListClients, create: handleCreateClient, get: handleGetClient, update: handleUpdateClient, remove: handleDeleteClient }, verb, request, id);
        case "vehicles":
          return dispatch({ list: handleListVehicles, create: handleCreateVehicle, get: handleGetVehicle, update: handleUpdateVehicle, remove: handleDeleteVehicle }, verb, request, id);
        case "vehicle-kinds":
          return dispatch({ list: handleListVehicleKinds, create: handleCreateVehicleKind, update: handleUpdateVehicleKind, remove: handleDeleteVehicleKind }, verb, request, id);
        case "drivers":
          if (id === "linkable-users") return handleLinkableUsers(request, deps);
          return dispatch({ list: handleListDrivers, create: handleCreateDriver, get: handleGetDriver, update: handleUpdateDriver, remove: handleDeleteDriver }, verb, request, id);
        case "plans":
          return handlePlanUsage(request, deps);
        default:
          throw new Error(`no route for ${path}`);
      }
    },
    async makeCompany(name, phone) {
      const { companyId, ownerId } = world.addCompany(name, phone);
      setPlan(companyId);
      return { companyId, ownerId, cookie: await world.cookieFor(ownerId) };
    },
    async login(companyId, role, phone) {
      const user = world.addUser({ companyId, role, phone });
      return { userId: user.id, cookie: await world.cookieFor(user.id) };
    },
    setPlan,
    clearSubscription: (companyId) => {
      subscriptions.delete(companyId);
    },
    markInUse: (id) => {
      inUse.add(id);
    },
    addClient(companyId, name, overrides = {}) {
      const record: ClientRecord = {
        id: nextId("client"), companyId, name, legalName: null, tin: null, contactPerson: null, phone: null, email: null,
        address: null, city: null, country: "UZ", notes: null, isActive: true, createdAt: now(), updatedAt: now(), ...overrides,
      };
      clients.set(record.id, record);
      return record;
    },
    addKind(companyId, code, overrides = {}) {
      const record: VehicleKindRecord = {
        id: nextId("kind"), companyId, code, name: code, nameRu: null, nameEn: null, sortOrder: 1, isActive: true,
        createdAt: now(), updatedAt: now(), ...overrides,
      };
      kinds.set(record.id, record);
      return record;
    },
    addVehicle(companyId, kindId, plate, overrides = {}) {
      const record: VehicleRecord = {
        id: nextId("vehicle"), companyId, kindId, kind: kindSummary(kindId), plate, make: null, model: null, year: null, vin: null,
        capacityKg: 10_000, capacityVolumeM3: null, odometerKm: 0, gpsDeviceId: null, isActive: true, notes: null, ...overrides,
      };
      vehicles.set(record.id, record);
      return record;
    },
    addDriver(companyId, fullName, phone, overrides = {}) {
      const record: DriverRecord = {
        id: nextId("driver"), companyId, fullName, phone, licenseNumber: null, licenseExpiresAt: null, hireDate: null,
        userId: null, isActive: true, notes: null, user: null, ...overrides,
      };
      drivers.set(record.id, record);
      return record;
    },
    addInvoice(companyId, clientId, row) {
      invoices.push({ companyId, clientId, ...row });
    },
    addOrder(companyId, clientId, number) {
      const type: OrderType = "LOCAL";
      const status: OrderStatus = "NEW";
      orders.push({
        companyId, clientId, id: nextId("order"), number, type, status, originCity: "Toshkent", destinationCity: "Samarqand",
        priceMinor: 1_500_000n, currency: "UZS", plannedPickupAt: now(),
      });
    },
    addDocument(companyId, input) {
      documents.push({
        id: nextId("doc"), companyId, vehicleId: input.vehicleId ?? null, driverId: input.driverId ?? null, clientId: null, orderId: null,
        title: input.title ?? "Document", expiresAt: input.expiresAt, deletedAt: input.deletedAt ?? null,
      });
    },
  };
}