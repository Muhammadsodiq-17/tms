import type { PermissionAction, PermissionArea, Role } from "@prisma/client";
import { z } from "zod";
import type { KeyValueStore } from "@/server/kv";
import type { PermissionCell, PermissionRepo } from "@/server/ports";
import { PERMISSION_ACTIONS, PERMISSION_AREAS, TENANT_ROLES } from "./defaults";

export type AreaGrants = Partial<Record<PermissionArea, PermissionAction[]>>;
type GrantMap = Partial<Record<Role, AreaGrants>>;

export interface MatrixRow extends PermissionCell {
  readOnly: boolean;
}

export interface PermissionEngine {
  /** OWNER is always allowed, whatever the stored rows say. */
  can(companyId: string, role: Role, area: PermissionArea, action: PermissionAction): Promise<boolean>;
  grantsFor(companyId: string, role: Role): Promise<AreaGrants>;
  /** Complete, uncached matrix for the settings screen (OWNER rows are synthetic and read-only). */
  loadMatrix(companyId: string): Promise<MatrixRow[]>;
  /** Call after every matrix change. */
  invalidate(companyId: string): Promise<void>;
}

export const PERMISSION_CACHE_TTL_SECONDS = 300;
const GENERATION_TTL_SECONDS = 24 * 60 * 60;

const cacheShape = z.record(z.string(), z.record(z.string(), z.array(z.string())));

function fullGrants(): AreaGrants {
  const grants: AreaGrants = {};
  for (const area of PERMISSION_AREAS) grants[area] = [...PERMISSION_ACTIONS];
  return grants;
}

function toGrantMap(cells: readonly PermissionCell[]): GrantMap {
  const map: GrantMap = {};
  for (const cell of cells) {
    if (!cell.allowed || cell.role === "OWNER") continue;
    const areas = (map[cell.role] ??= {});
    const actions = (areas[cell.area] ??= []);
    if (!actions.includes(cell.action)) actions.push(cell.action);
  }
  return map;
}

function parseGrantMap(raw: string): GrantMap | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = cacheShape.safeParse(json);
  if (!parsed.success) return null;
  const map: GrantMap = {};
  for (const role of TENANT_ROLES) {
    const areas = parsed.data[role];
    if (areas === undefined) continue;
    const grants: AreaGrants = {};
    for (const area of PERMISSION_AREAS) {
      const actions = areas[area];
      if (actions === undefined) continue;
      grants[area] = PERMISSION_ACTIONS.filter((action) => actions.includes(action));
    }
    map[role] = grants;
  }
  return map;
}

export interface PermissionEngineOptions {
  kv: KeyValueStore;
  repo: PermissionRepo;
  cacheTtlSeconds?: number;
}

/**
 * Grants are cached in Redis under a per-company generation number. `invalidate` bumps the
 * generation, so a reader that loaded rows before a change can only write into the old
 * generation, which nobody reads again. That closes the stale-write race of a plain delete.
 */
export function createPermissionEngine(options: PermissionEngineOptions): PermissionEngine {
  const { kv, repo } = options;
  const ttl = options.cacheTtlSeconds ?? PERMISSION_CACHE_TTL_SECONDS;
  const generationKey = (companyId: string): string => `perm:gen:${companyId}`;

  async function loadGrantMap(companyId: string): Promise<GrantMap> {
    const generation = (await kv.get(generationKey(companyId))) ?? "0";
    const cacheKey = `perm:grants:${companyId}:${generation}`;
    const cached = await kv.get(cacheKey);
    if (cached !== null) {
      const parsed = parseGrantMap(cached);
      if (parsed !== null) return parsed;
    }
    const map = toGrantMap(await repo.listByCompany(companyId));
    await kv.set(cacheKey, JSON.stringify(map), ttl);
    return map;
  }

  return {
    async can(companyId, role, area, action) {
      if (role === "OWNER") return true;
      const map = await loadGrantMap(companyId);
      return map[role]?.[area]?.includes(action) ?? false;
    },
    async grantsFor(companyId, role) {
      if (role === "OWNER") return fullGrants();
      const map = await loadGrantMap(companyId);
      return map[role] ?? {};
    },
    async loadMatrix(companyId) {
      const cells = await repo.listByCompany(companyId);
      const lookup = new Map(cells.map((cell) => [`${cell.role}|${cell.area}|${cell.action}`, cell.allowed] as const));
      const rows: MatrixRow[] = [];
      for (const role of TENANT_ROLES) {
        for (const area of PERMISSION_AREAS) {
          for (const action of PERMISSION_ACTIONS) {
            const stored = lookup.get(`${role}|${area}|${action}`) ?? false;
            rows.push({ role, area, action, allowed: role === "OWNER" ? true : stored, readOnly: role === "OWNER" });
          }
        }
      }
      return rows;
    },
    async invalidate(companyId) {
      await kv.incr(generationKey(companyId), GENERATION_TTL_SECONDS);
    },
  };
}