import type { DocumentMode, DocumentType, Role } from "@prisma/client";
import type { ActiveFilter, DeleteResult, DomainDeps } from "@/server/domain/ports";
import type { AuditEntry, AuditRepo } from "@/server/ports";

export interface Actor {
  companyId: string;
  userId: string;
  role: Role;
  ip: string | null;
  userAgent: string | null;
}

// ───── Cargo categories and compatibility rules ─────
export interface CategoryRecord {
  id: string;
  companyId: string;
  code: string;
  name: string;
  nameRu: string | null;
  nameEn: string | null;
  isUnrestricted: boolean;
  sortOrder: number;
  isActive: boolean;
}
export type CategoryInput = Omit<CategoryRecord, "id" | "companyId">;

export interface RuleCell {
  categoryId: string;
  kindId: string;
  allowed: boolean;
}

export interface CarryFacts {
  category: { isUnrestricted: boolean; isActive: boolean } | null;
  kindExists: boolean;
  /** null when no rule row exists for the pair. */
  allowed: boolean | null;
}

// Every method takes companyId first and only ever touches that company's rows.
export interface CargoRepo {
  listCategories(companyId: string, status: ActiveFilter): Promise<CategoryRecord[]>;
  findCategory(companyId: string, id: string): Promise<CategoryRecord | null>;
  createCategory(companyId: string, input: CategoryInput): Promise<CategoryRecord>;
  updateCategory(companyId: string, id: string, patch: Partial<CategoryInput>): Promise<CategoryRecord | null>;
  deleteCategory(companyId: string, id: string): Promise<DeleteResult>;
  listRules(companyId: string): Promise<RuleCell[]>;
  carryFacts(companyId: string, categoryId: string, kindId: string): Promise<CarryFacts>;
  /** Upserts the cells and writes the audit entry in one transaction; categories and kinds must belong to the company. */
  saveRules(companyId: string, changes: readonly RuleCell[], audit: AuditEntry): Promise<void>;
}

// ───── Document control ─────
export interface PolicyRecord {
  mode: DocumentMode;
  warnDaysBeforeExpiry: number;
  requiredTypes: DocumentType[];
}
export type SubjectKind = "vehicle" | "driver";
export interface SubjectDocument {
  id: string;
  type: DocumentType;
  title: string;
  expiresAt: Date | null;
  required: boolean;
}
export interface SubjectRef {
  id: string;
  label: string;
  licenseExpiresAt: Date | null;
}
export interface DocumentControlRepo {
  getPolicy(companyId: string): Promise<PolicyRecord | null>;
  /** Saves the policy and the audit entry in one transaction. */
  savePolicy(companyId: string, policy: PolicyRecord, audit: AuditEntry): Promise<PolicyRecord>;
  /** Documents that are not deleted, grouped by the vehicle or driver they belong to. */
  documentsFor(companyId: string, subject: SubjectKind, ids: readonly string[]): Promise<Map<string, SubjectDocument[]>>;
  activeSubjects(companyId: string): Promise<{ vehicles: SubjectRef[]; drivers: SubjectRef[] }>;
}

export interface ComplianceDeps extends DomainDeps {
  readonly audit: AuditRepo;
  readonly cargo: CargoRepo;
  readonly documentControl: DocumentControlRepo;
}