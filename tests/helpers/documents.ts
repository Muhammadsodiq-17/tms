import type { InvoiceStatus, OrderStatus, OrderType, Role } from "@prisma/client";
import { handlePublicVerify, handleDeleteDocument, handleDownloadDocument, handleGetDocument, handleListDocuments, handleOrderPdf, handleUpdateDocument, handleUploadDocument } from "@/server/documents/handlers";
import type {
  DocumentFileRepo, DocumentListQuery, DocumentRecord, DocumentsDeps, PdfOrderData, PublicDocumentFacts, VerifyDeps,
} from "@/server/documents/ports";
import { createMemoryStorage } from "@/server/documents/storage";
import { jsonResponse } from "@/server/http";
import { createDomainWorld, type DomainWorld } from "./domain";
import { APP_URL, jsonRequest, type RequestOptions } from "./memory";

export const PDF_BYTES = (extra = ""): Uint8Array => new TextEncoder().encode(`%PDF-1.4\n${extra}\n%%EOF`);
export const PNG_BYTES = (): Uint8Array => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
export const JPG_BYTES = (): Uint8Array => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

export interface DocJson {
  id: string;
  type: string;
  title: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  expiresAt: string | null;
  expiry: string;
  required: boolean;
  orderId: string | null;
  vehicleId: string | null;
  driverId: string | null;
  clientId: string | null;
  notes: string | null;
  qrToken: string;
  verifyPath: string;
}

export interface DocSetup {
  companyId: string;
  ownerId: string;
  cookie: string;
  clientId: string;
  vehicleId: string;
  driverId: string;
  localOrderId: string;
  intlOrderId: string;
}

export interface UploadOptions {
  cookie?: string;
  bytes?: Uint8Array;
  name?: string;
  fields?: Record<string, string>;
  origin?: string | null;
  omitFile?: boolean;
  extraFiles?: number;
}

export interface OrderSeed {
  type?: OrderType;
  status?: OrderStatus;
  number?: string;
  cmrNumber?: string | null;
  clientName?: string;
  driverName?: string | null;
  plate?: string | null;
}

export interface DocumentsWorld {
  dw: DomainWorld;
  deps: DocumentsDeps;
  verifyDeps: VerifyDeps;
  storage: ReturnType<typeof createMemoryStorage>;
  clock: { value: number };
  state: { failNextCreate: boolean; publicLookups: number };
  call(method: string, path: string, options?: RequestOptions): Promise<Response>;
  upload(options?: UploadOptions): Promise<Response>;
  uploadOk(setup: DocSetup, options?: UploadOptions): Promise<DocJson>;
  setup(name: string, phone: string): Promise<DocSetup>;
  login(companyId: string, role: Role, phone: string): Promise<{ userId: string; cookie: string }>;
  addOrder(companyId: string, seed?: OrderSeed): string;
  attachInvoice(documentId: string, invoice: { number: string; status: InvoiceStatus }): void;
  storedRecord(documentId: string): DocumentRecord | undefined;
}

export const json = async <T>(response: Response): Promise<T> => (await response.json()) as T;

export function createDocumentsWorld(): DocumentsWorld {
  const dw = createDomainWorld();
  const storage = createMemoryStorage();
  const state = { failNextCreate: false, publicLookups: 0 };
  const docs = new Map<string, { record: DocumentRecord; deletedAt: Date | null }>();
  const orders = new Map<string, { companyId: string; data: PdfOrderData }>();
  const invoices = new Map<string, { number: string; status: InvoiceStatus }>();
  const clock = dw.world.clock;
  let seq = 0;
  const now = (): Date => dw.world.deps.now();

  const uuid = (): string => {
    seq += 1;
    return `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
  };

  const matchesList = (record: DocumentRecord, query: DocumentListQuery): boolean => {
    const needle = query.q === null ? null : query.q.toLowerCase();
    const expiry = record.expiresAt;
    return (
      (query.type === null || record.type === query.type) &&
      (query.orderId === null || record.orderId === query.orderId) &&
      (query.vehicleId === null || record.vehicleId === query.vehicleId) &&
      (query.clientId === null || record.clientId === query.clientId) &&
      (query.onlyDriverId !== null ? record.driverId === query.onlyDriverId : query.driverId === null || record.driverId === query.driverId) &&
      (query.expiry !== "expired" || (expiry !== null && expiry.getTime() < query.today.getTime())) &&
      (query.expiry !== "soon" || (expiry !== null && expiry.getTime() >= query.today.getTime() && expiry.getTime() <= query.soonUntil.getTime())) &&
      (needle === null || record.title.toLowerCase().includes(needle) || record.fileName.toLowerCase().includes(needle))
    );
  };

  const files: DocumentFileRepo = {
    async list(companyId, query) {
      const rows = [...docs.values()]
        .filter((entry) => entry.record.companyId === companyId && entry.deletedAt === null && matchesList(entry.record, query))
        .map((entry) => entry.record)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
      return { items: rows.slice(query.offset, query.offset + query.limit).map((row) => ({ ...row })), total: rows.length };
    },
    async find(companyId, id) {
      const entry = docs.get(id);
      return entry !== undefined && entry.record.companyId === companyId && entry.deletedAt === null ? { ...entry.record } : null;
    },
    async create(companyId, input) {
      if (state.failNextCreate) {
        state.failNextCreate = false;
        throw new Error("database is down");
      }
      seq += 1;
      const record: DocumentRecord = { ...input, id: `doc_t${seq}`, companyId, invoiceId: null, createdAt: now(), updatedAt: now() };
      docs.set(record.id, { record, deletedAt: null });
      return { ...record };
    },
    async update(companyId, id, patch) {
      const entry = docs.get(id);
      if (entry === undefined || entry.record.companyId !== companyId || entry.deletedAt !== null) return null;
      Object.assign(entry.record, Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)));
      return { ...entry.record };
    },
    async softDelete(companyId, id, at) {
      const entry = docs.get(id);
      if (entry === undefined || entry.record.companyId !== companyId || entry.deletedAt !== null) return false;
      entry.deletedAt = at;
      return true;
    },
    async checkLinks(companyId, links) {
      const order = links.orderId === null ? null : orders.get(links.orderId);
      return {
        orderOk: links.orderId === null || (order !== undefined && order !== null && order.companyId === companyId),
        vehicleOk: links.vehicleId === null || (await dw.deps.vehicles.findById(companyId, links.vehicleId)) !== null,
        driverOk: links.driverId === null || (await dw.deps.drivers.findById(companyId, links.driverId)) !== null,
        clientOk: links.clientId === null || (await dw.deps.clients.findById(companyId, links.clientId)) !== null,
      };
    },
    async findPublicFacts(qrToken): Promise<PublicDocumentFacts | null> {
      state.publicLookups += 1;
      const entry = [...docs.values()].find((candidate) => candidate.record.qrToken === qrToken && candidate.deletedAt === null);
      if (entry === undefined) return null;
      const company = await dw.world.deps.companies.findById(entry.record.companyId);
      if (company === null) return null;
      const order = entry.record.orderId === null ? undefined : orders.get(entry.record.orderId);
      const invoice = invoices.get(entry.record.id);
      return {
        type: entry.record.type,
        expiresAt: entry.record.expiresAt,
        companyName: company.name,
        orderNumber: order === undefined ? null : order.data.order.number,
        orderCmrNumber: order === undefined ? null : order.data.order.cmrNumber,
        invoiceNumber: invoice === undefined ? null : invoice.number,
        invoiceStatus: invoice === undefined ? null : invoice.status,
      };
    },
    async orderForPdf(companyId, orderId) {
      const order = orders.get(orderId);
      return order !== undefined && order.companyId === companyId ? order.data : null;
    },
    async recentOrders(companyId, limit) {
      return [...orders.values()]
        .filter((order) => order.companyId === companyId && order.data.order.status !== "CANCELLED")
        .slice(0, limit)
        .map(({ data }) => ({ id: data.order.id, number: data.order.number, type: data.order.type, status: data.order.status, clientName: data.client.name }));
    },
  };

  const deps: DocumentsDeps = { ...dw.deps, files, storage, randomUuid: uuid };
  const verifyDeps: VerifyDeps = { files, now };

  const dispatch = async (request: Request): Promise<Response> => {
    const parts = new URL(request.url).pathname.split("/").filter(Boolean);
    const [, area, second, third] = parts;
    const verb = request.method.toUpperCase();
    if (area === "public" && second === "verify" && third !== undefined) return handlePublicVerify(request, verifyDeps, third);
    if (area === "documents") {
      if (second === undefined) return verb === "GET" ? handleListDocuments(request, deps) : handleUploadDocument(request, deps);
      if ((second === "ttn" || second === "cmr") && third !== undefined) return handleOrderPdf(request, deps, third, second);
      if (parts[3] === "file") return handleDownloadDocument(request, deps, second);
      if (verb === "GET") return handleGetDocument(request, deps, second);
      if (verb === "PATCH") return handleUpdateDocument(request, deps, second);
      if (verb === "DELETE") return handleDeleteDocument(request, deps, second);
    }
    return jsonResponse({ error: { code: "NO_ROUTE" } }, 404);
  };

  const world: DocumentsWorld = {
    dw,
    deps,
    verifyDeps,
    storage,
    clock,
    state,
    call: (method, path, options) => dispatch(jsonRequest(method, path, options)),
    upload(options = {}) {
      const form = new FormData();
      if (options.omitFile !== true) {
        const bytes = options.bytes ?? PDF_BYTES();
        form.append("file", new File([new Uint8Array(bytes)], options.name ?? "hujjat.pdf", { type: "application/pdf" }));
        for (let extra = 0; extra < (options.extraFiles ?? 0); extra += 1) form.append("file", new File([new Uint8Array(bytes)], `extra${extra}.pdf`));
      }
      for (const [key, value] of Object.entries(options.fields ?? { type: "OTHER", title: "Shartnoma" })) form.append(key, value);
      const headers = new Headers();
      if (options.cookie !== undefined) headers.set("cookie", options.cookie);
      if (options.origin !== null) headers.set("origin", options.origin ?? APP_URL);
      return dispatch(new Request(`${APP_URL}/api/documents`, { method: "POST", headers, body: form }));
    },
    async uploadOk(setup, options = {}) {
      const response = await world.upload({ cookie: setup.cookie, ...options });
      if (response.status !== 201) throw new Error(`upload failed: ${response.status} ${await response.text()}`);
      return (await json<{ document: DocJson }>(response)).document;
    },
    async setup(name, phone) {
      const owner = await dw.makeCompany(name, phone);
      const kind = dw.addKind(owner.companyId, "TRUCK");
      const vehicle = dw.addVehicle(owner.companyId, kind.id, `01${name.charAt(0)}111AA`);
      const driver = dw.addDriver(owner.companyId, `${name} Driver`, `+99890111${phone.slice(-4)}`);
      const client = dw.addClient(owner.companyId, `${name} Client`);
      const localOrderId = world.addOrder(owner.companyId, { number: `${name}-LOCAL-1`, clientName: client.name });
      const intlOrderId = world.addOrder(owner.companyId, { number: `${name}-INTL-1`, type: "INTERNATIONAL", cmrNumber: `CMR-${name}-1`, clientName: client.name });
      return { companyId: owner.companyId, ownerId: owner.ownerId, cookie: owner.cookie, clientId: client.id, vehicleId: vehicle.id, driverId: driver.id, localOrderId, intlOrderId };
    },
    login: (companyId, role, phone) => dw.login(companyId, role, phone),
    addOrder(companyId, seed = {}) {
      seq += 1;
      const id = `order_t${seq}`;
      const type = seed.type ?? "LOCAL";
      const data: PdfOrderData = {
        company: { name: "Namuna Yuk", legalName: "Namuna Yuk MChJ", tin: "123456789", address: "Amir Temur 1", city: "Toshkent", phone: "+998901234567", timezone: "Asia/Tashkent" },
        client: { name: seed.clientName ?? "Client", legalName: null, tin: null, address: null, city: "Samarqand" },
        order: {
          id, number: seed.number ?? `2026-${String(seq).padStart(6, "0")}`, type, status: seed.status ?? "NEW", cmrNumber: seed.cmrNumber ?? null,
          cargoDescription: "Konteyner yuki", weightKg: 10_000, volumeM3: null,
          originCountry: "UZ", originCity: "Toshkent", originAddress: null,
          destinationCountry: type === "LOCAL" ? "UZ" : "KZ", destinationCity: type === "LOCAL" ? "Samarqand" : "Almaty", destinationAddress: null,
          plannedPickupAt: new Date(Date.UTC(2026, 10, 26, 8)), plannedDeliveryAt: new Date(Date.UTC(2026, 10, 27, 8)),
          actualPickupAt: null, actualDeliveryAt: null,
          borderCrossing: type === "LOCAL" ? null : "Gisht Kuprik", customsNotes: null, notes: null,
        },
        vehicle: seed.plate === null ? null : { plate: seed.plate ?? "01A111AA", make: null, model: null },
        driver: seed.driverName === null ? null : { fullName: seed.driverName ?? "Driver One", licenseNumber: null },
      };
      orders.set(id, { companyId, data });
      return id;
    },
    attachInvoice(documentId, invoice) {
      invoices.set(documentId, invoice);
    },
    storedRecord: (documentId) => docs.get(documentId)?.record,
  };
  return world;
}
