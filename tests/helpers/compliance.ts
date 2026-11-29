import type { DocumentType, Role } from "@prisma/client";
import { CARGO_CATEGORIES, VEHICLE_KINDS, buildDefaultCargoRules } from "@/lib/defaults";
import { handleCheckAssignment } from "@/server/assignment/handlers";
import {
  handleCreateCategory,
  handleDeleteCategory,
  handleGetRules,
  handleListCategories,
  handleUpdateCategory,
  handleUpdateRules,
} from "@/server/cargo/handlers";
import type {
  CargoRepo,
  CategoryRecord,
  ComplianceDeps,
  DocumentControlRepo,
  PolicyRecord,
  RuleCell,
  SubjectDocument,
  SubjectKind,
} from "@/server/compliance/ports";
import { handleGetPolicy, handleUpdatePolicy } from "@/server/documents/policy-handlers";
import { ApiError } from "@/server/http";
import { createDomainWorld, type DomainWorld } from "./domain";
import { jsonRequest, type RequestOptions } from "./memory";

export interface DocInput {
  subject: SubjectKind;
  ownerId: string;
  type: DocumentType;
  expiresAt: Date | null;
  required?: boolean;
  title?: string;
  deletedAt?: Date | null;
}

interface StoredDoc extends DocInput {
  id: string;
  companyId: string;
  title: string;
  required: boolean;
  deletedAt: Date | null;
}

export interface SeededIds {
  kindId(code: string): string;
  categoryId(code: string): string;
}

export interface ComplianceWorld {
  dw: DomainWorld;
  deps: ComplianceDeps;
  call(method: string, path: string, options?: RequestOptions): Promise<Response>;
  makeCompany(name: string, phone: string): Promise<{ companyId: string; ownerId: string; cookie: string }>;
  login(companyId: string, role: Role, phone: string): Promise<{ userId: string; cookie: string }>;
  addCategory(companyId: string, code: string, overrides?: Partial<CategoryRecord>): CategoryRecord;
  setRule(companyId: string, categoryId: string, kindId: string, allowed: boolean): void;
  hasRule(categoryId: string, kindId: string, companyId?: string): boolean;
  markCategoryInUse(categoryId: string): void;
  addDoc(companyId: string, input: DocInput): string;
  setPolicy(companyId: string, patch: Partial<PolicyRecord>): void;
  /** Built-in vehicle kinds, cargo categories and compatibility rules, like a freshly created company. */
  seedDefaults(companyId: string): SeededIds;
}

const DEFAULT_POLICY: PolicyRecord = {
  mode: "WARN_ONLY",
  warnDaysBeforeExpiry: 30,
  requiredTypes: ["DRIVER_LICENSE", "VEHICLE_REGISTRATION", "INSURANCE"],
};

function lookup(map: ReadonlyMap<string, string>, code: string): string {
  const value = map.get(code);
  if (value === undefined) throw new Error(`unknown code ${code}`);
  return value;
}

export function createComplianceWorld(): ComplianceWorld {
  const dw = createDomainWorld();
  const categories = new Map<string, CategoryRecord>();
  const rules = new Map<string, RuleCell & { companyId: string }>();
  const policies = new Map<string, PolicyRecord>();
  const documents: StoredDoc[] = [];
  const inUse = new Set<string>();
  let seq = 0;

  const nextId = (prefix: string): string => {
    seq += 1;
    return `${prefix}_c${seq}`;
  };

  const ruleKey = (categoryId: string, kindId: string): string => `${categoryId}|${kindId}`;

  const ownCategory = (companyId: string, id: string): CategoryRecord | null => {
    const row = categories.get(id);
    return row !== undefined && row.companyId === companyId ? row : null;
  };

  const activeOk = (status: "active" | "archived" | "all", isActive: boolean): boolean =>
    status === "all" || (status === "active") === isActive;

  const addCategory: ComplianceWorld["addCategory"] = (companyId, code, overrides = {}) => {
    const record: CategoryRecord = {
      id: nextId("cat"),
      companyId,
      code,
      name: code,
      nameRu: null,
      nameEn: null,
      isUnrestricted: false,
      sortOrder: 1,
      isActive: true,
      ...overrides,
    };
    categories.set(record.id, record);
    return record;
  };

  const setRule: ComplianceWorld["setRule"] = (companyId, categoryId, kindId, allowed) => {
    rules.set(ruleKey(categoryId, kindId), { companyId, categoryId, kindId, allowed });
  };

  const cargo: CargoRepo = {
    async listCategories(companyId, status) {
      return [...categories.values()]
        .filter((c) => c.companyId === companyId && activeOk(status, c.isActive))
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
        .map((c) => ({ ...c }));
    },

    async findCategory(companyId, id) {
      const row = ownCategory(companyId, id);
      return row === null ? null : { ...row };
    },

    async createCategory(companyId, input) {
      if ([...categories.values()].some((c) => c.companyId === companyId && c.code === input.code)) {
        throw new ApiError(409, "CODE_IN_USE");
      }
      return { ...addCategory(companyId, input.code, input) };
    },

    async updateCategory(companyId, id, patch) {
      const row = ownCategory(companyId, id);
      if (row === null) return null;
      if (
        patch.code !== undefined &&
        [...categories.values()].some((c) => c.companyId === companyId && c.id !== id && c.code === patch.code)
      ) {
        throw new ApiError(409, "CODE_IN_USE");
      }
      Object.assign(row, Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)));
      return { ...row };
    },

    async deleteCategory(companyId, id) {
      if (ownCategory(companyId, id) === null) return "not_found";
      if (inUse.has(id)) return "in_use";
      categories.delete(id);
      for (const [key, rule] of rules) {
        if (rule.categoryId === id) rules.delete(key);
      }
      return "deleted";
    },

    async listRules(companyId) {
      return [...rules.values()]
        .filter((r) => r.companyId === companyId)
        .map(({ categoryId, kindId, allowed }) => ({ categoryId, kindId, allowed }));
    },

    async carryFacts(companyId, categoryId, kindId) {
      const category = ownCategory(companyId, categoryId);
      const kind = await dw.deps.vehicleKinds.findById(companyId, kindId);
      const rule = rules.get(ruleKey(categoryId, kindId));
      return {
        category: category === null ? null : { isUnrestricted: category.isUnrestricted, isActive: category.isActive },
        kindExists: kind !== null,
        allowed: rule !== undefined && rule.companyId === companyId ? rule.allowed : null,
      };
    },

    async saveRules(companyId, changes, audit) {
      for (const change of changes) {
        if (ownCategory(companyId, change.categoryId) === null) {
          throw new ApiError(404, "CATEGORY_NOT_FOUND");
        }
        if ((await dw.deps.vehicleKinds.findById(companyId, change.kindId)) === null) {
          throw new ApiError(404, "KIND_NOT_FOUND");
        }
      }
      for (const change of changes) {
        setRule(companyId, change.categoryId, change.kindId, change.allowed);
      }
      dw.world.auditLog.push(audit);
    },
  };

  const documentControl: DocumentControlRepo = {
    async getPolicy(companyId) {
      const policy = policies.get(companyId);
      return policy === undefined ? null : { ...policy, requiredTypes: [...policy.requiredTypes] };
    },

    async savePolicy(companyId, policy, audit) {
      policies.set(companyId, { ...policy, requiredTypes: [...policy.requiredTypes] });
      dw.world.auditLog.push(audit);
      return { ...policy, requiredTypes: [...policy.requiredTypes] };
    },

    async documentsFor(companyId, subject, ids) {
      const result = new Map<string, SubjectDocument[]>();
      for (const doc of documents) {
        if (
          doc.companyId !== companyId ||
          doc.subject !== subject ||
          doc.deletedAt !== null ||
          !ids.includes(doc.ownerId)
        ) {
          continue;
        }
        const list = result.get(doc.ownerId) ?? [];
        list.push({ id: doc.id, type: doc.type, title: doc.title, expiresAt: doc.expiresAt, required: doc.required });
        result.set(doc.ownerId, list);
      }
      return result;
    },

    async activeSubjects(companyId) {
      const query = { q: null, status: "active" as const, limit: 1000, offset: 0 };
      const [vehicles, drivers] = await Promise.all([
        dw.deps.vehicles.list(companyId, { ...query, kindId: null }),
        dw.deps.drivers.list(companyId, query),
      ]);
      return {
        vehicles: vehicles.items.map((v) => ({ id: v.id, label: v.plate, licenseExpiresAt: null })),
        drivers: drivers.items.map((d) => ({ id: d.id, label: d.fullName, licenseExpiresAt: d.licenseExpiresAt })),
      };
    },
  };

  const deps: ComplianceDeps = { ...dw.deps, audit: dw.world.deps.audit, cargo, documentControl };

  return {
    dw,
    deps,

    async call(method, path, options = {}) {
      const request = jsonRequest(method, path, options);
      const parts = new URL(request.url).pathname.split("/").filter(Boolean);
      const [area, name, id] = parts[0] === "api" ? parts.slice(1) : parts;
      const verb = method.toUpperCase();

      if (area === "cargo" && name === "rules") {
        return verb === "GET" ? handleGetRules(request, deps) : handleUpdateRules(request, deps);
      }
      if (area === "cargo" && name === "categories") {
        if (id === undefined) {
          return verb === "GET" ? handleListCategories(request, deps) : handleCreateCategory(request, deps);
        }
        return verb === "PATCH" ? handleUpdateCategory(request, deps, id) : handleDeleteCategory(request, deps, id);
      }
      if (area === "documents" && name === "policy") {
        return verb === "GET" ? handleGetPolicy(request, deps) : handleUpdatePolicy(request, deps);
      }
      if (area === "assignments" && name === "check") {
        return handleCheckAssignment(request, deps);
      }
      throw new Error(`no route for ${path}`);
    },

    makeCompany: (name, phone) => dw.makeCompany(name, phone),
    login: (companyId, role, phone) => dw.login(companyId, role, phone),
    addCategory,
    setRule,

    hasRule(categoryId, kindId, companyId) {
      const rule = rules.get(ruleKey(categoryId, kindId));
      if (rule === undefined) return false;
      return companyId === undefined || rule.companyId === companyId;
    },

    markCategoryInUse(categoryId) {
      inUse.add(categoryId);
    },

    addDoc(companyId, input) {
      const stored: StoredDoc = {
        ...input,
        id: nextId("doc"),
        companyId,
        title: input.title ?? input.type,
        required: input.required ?? false,
        deletedAt: input.deletedAt ?? null,
      };
      documents.push(stored);
      return stored.id;
    },

    setPolicy(companyId, patch) {
      policies.set(companyId, { ...(policies.get(companyId) ?? DEFAULT_POLICY), ...patch });
    },

    seedDefaults(companyId) {
      const kindIds = new Map<string, string>();
      const categoryIds = new Map<string, string>();
      for (const kind of VEHICLE_KINDS) {
        kindIds.set(
          kind.code,
          dw.addKind(companyId, kind.code, {
            name: kind.name,
            nameRu: kind.nameRu,
            nameEn: kind.nameEn,
            sortOrder: kind.sortOrder,
          }).id,
        );
      }
      for (const category of CARGO_CATEGORIES) {
        categoryIds.set(
          category.code,
          addCategory(companyId, category.code, {
            name: category.name,
            isUnrestricted: category.isUnrestricted,
            sortOrder: category.sortOrder,
          }).id,
        );
      }
      for (const rule of buildDefaultCargoRules()) {
        setRule(companyId, lookup(categoryIds, rule.categoryCode), lookup(kindIds, rule.kindCode), rule.allowed);
      }
      return {
        kindId: (code) => lookup(kindIds, code),
        categoryId: (code) => lookup(categoryIds, code),
      };
    },
  };
}