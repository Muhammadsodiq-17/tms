import type { DocumentType, InvoiceStatus, OrderStatus, OrderType } from "@prisma/client";
import type { DomainDeps, Page } from "@/server/domain/ports";
import type { DocumentStorage } from "./storage";

export interface DocumentLinks {
  orderId: string | null;
  vehicleId: string | null;
  driverId: string | null;
  clientId: string | null;
}

export interface DocumentRecord extends DocumentLinks {
  id: string;
  companyId: string;
  type: DocumentType;
  title: string;
  fileKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  expiresAt: Date | null;
  required: boolean;
  qrToken: string;
  invoiceId: string | null;
  uploadedById: string | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewDocument extends DocumentLinks {
  type: DocumentType;
  title: string;
  fileKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  expiresAt: Date | null;
  required: boolean;
  qrToken: string;
  uploadedById: string;
  notes: string | null;
}

export interface DocumentPatch {
  title?: string;
  expiresAt?: Date | null;
  required?: boolean;
  notes?: string | null;
}

export interface DocumentListQuery extends DocumentLinks {
  q: string | null;
  type: DocumentType | null;
  /** "expired": expiry before today; "soon": expiry from today up to `soonUntil`. */
  expiry: "expired" | "soon" | null;
  today: Date;
  soonUntil: Date;
  /** Set for drivers: only documents linked to this driver profile. */
  onlyDriverId: string | null;
  limit: number;
  offset: number;
}

/** The only facts the public check page may see. Nothing else is ever selected for it. */
export interface PublicDocumentFacts {
  type: DocumentType;
  expiresAt: Date | null;
  companyName: string;
  orderNumber: string | null;
  orderCmrNumber: string | null;
  invoiceNumber: string | null;
  invoiceStatus: InvoiceStatus | null;
}

export interface PdfCompany {
  name: string;
  legalName: string | null;
  tin: string | null;
  address: string | null;
  city: string | null;
  phone: string | null;
  timezone: string;
}

export interface PdfOrderData {
  company: PdfCompany;
  client: { name: string; legalName: string | null; tin: string | null; address: string | null; city: string | null };
  order: {
    id: string;
    number: string;
    type: OrderType;
    status: OrderStatus;
    cmrNumber: string | null;
    cargoDescription: string;
    weightKg: number;
    volumeM3: number | null;
    originCountry: string;
    originCity: string;
    originAddress: string | null;
    destinationCountry: string;
    destinationCity: string;
    destinationAddress: string | null;
    plannedPickupAt: Date;
    plannedDeliveryAt: Date;
    actualPickupAt: Date | null;
    actualDeliveryAt: Date | null;
    borderCrossing: string | null;
    customsNotes: string | null;
    notes: string | null;
  };
  vehicle: { plate: string; make: string | null; model: string | null } | null;
  driver: { fullName: string; licenseNumber: string | null } | null;
}

export interface OrderChoice {
  id: string;
  number: string;
  type: OrderType;
  status: OrderStatus;
  clientName: string;
}

export interface LinkCheck {
  orderOk: boolean;
  vehicleOk: boolean;
  driverOk: boolean;
  clientOk: boolean;
}

// Every method takes companyId first and only touches that company's rows, except findPublicFacts:
// the unguessable qrToken is the capability there, and it returns a narrow projection.
export interface DocumentFileRepo {
  list(companyId: string, query: DocumentListQuery): Promise<Page<DocumentRecord>>;
  find(companyId: string, id: string): Promise<DocumentRecord | null>;
  create(companyId: string, input: NewDocument): Promise<DocumentRecord>;
  update(companyId: string, id: string, patch: DocumentPatch): Promise<DocumentRecord | null>;
  /** Soft delete; the stored file stays for the retention job. */
  softDelete(companyId: string, id: string, at: Date): Promise<boolean>;
  checkLinks(companyId: string, links: DocumentLinks): Promise<LinkCheck>;
  findPublicFacts(qrToken: string): Promise<PublicDocumentFacts | null>;
  orderForPdf(companyId: string, orderId: string): Promise<PdfOrderData | null>;
  recentOrders(companyId: string, limit: number): Promise<OrderChoice[]>;
}

export interface DocumentsDeps extends DomainDeps {
  readonly files: DocumentFileRepo;
  readonly storage: DocumentStorage;
  readonly randomUuid: () => string;
}

export type VerifyDeps = Pick<DocumentsDeps, "files" | "now">;

export interface DocumentsActor {
  companyId: string;
  userId: string;
  role: import("@prisma/client").Role;
  /** The Driver profile linked to the user; only set for the DRIVER role. */
  driverId: string | null;
}

/** What read-only paths need from the caller; pages do not have a user id at hand. */
export type DocumentsReader = Pick<DocumentsActor, "companyId" | "role" | "driverId">;
