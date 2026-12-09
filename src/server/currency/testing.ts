import type { Role } from "@prisma/client";
import type { CurrencyCode } from "@/lib/money";
import { APP_URL, NOW, sessionRequest } from "@/server/notifications/testing";
import type { PermissionEngine } from "@/server/permissions/engine";
import type { UserRecord, UserRepo } from "@/server/ports";
import type { CurrencyDeps, CurrencyRepo, HistoryRecord, RateRecord } from "./ports";

export { APP_URL, NOW, sessionRequest };

interface StoredRate {
  companyId: string;
  currency: CurrencyCode;
  rateScaled: bigint;
  updatedAt: Date;
  updatedById: string | null;
}

interface StoredHistory {
  id: string;
  companyId: string;
  currency: CurrencyCode;
  oldRateScaled: bigint | null;
  newRateScaled: bigint;
  reason: string | null;
  changedById: string | null;
  changedAt: Date;
}

/** Company A has base UZS, company B has base USD, so tenant mix-ups show up as wrong currency lists. */
export function createCurrencyWorld() {
  const clock = { now: NOW };
  const bases = new Map<string, CurrencyCode>([
    ["company-a", "UZS"],
    ["company-b", "USD"],
  ]);
  const user = (id: string, companyId: string, role: Role): UserRecord => ({
    id,
    companyId,
    role,
    status: "ACTIVE",
    fullName: id,
    phone: null,
    email: null,
    locale: "uz",
    inviteExpiresAt: null,
  });
  const users: UserRecord[] = [
    user("owner-a", "company-a", "OWNER"),
    user("manager-a", "company-a", "MANAGER"),
    user("accountant-a", "company-a", "ACCOUNTANT"),
    user("dispatcher-a", "company-a", "DISPATCHER"),
    user("driver-a", "company-a", "DRIVER"),
    user("owner-b", "company-b", "OWNER"),
    user("manager-b", "company-b", "MANAGER"),
  ];
  // The OWNER is always allowed; everyone else only through the matrix.
  const grants = new Set<string>([
    "company-a|MANAGER|FINANCE|VIEW",
    "company-a|MANAGER|FINANCE|EDIT",
    "company-a|ACCOUNTANT|FINANCE|VIEW",
    "company-b|MANAGER|FINANCE|VIEW",
    "company-b|MANAGER|FINANCE|EDIT",
  ]);

  const rates: StoredRate[] = [];
  const history: StoredHistory[] = [];
  const prefs = new Map<string, string>();
  const nameOf = (id: string | null): string | null => users.find((item) => item.id === id)?.fullName ?? null;

  const toRate = (row: StoredRate): RateRecord => ({
    currency: row.currency,
    rateScaled: row.rateScaled,
    updatedAt: row.updatedAt,
    updatedByName: nameOf(row.updatedById),
  });

  const repo: CurrencyRepo = {
    async baseCurrency(companyId) {
      return bases.get(companyId) ?? null;
    },
    async listRates(companyId) {
      return rates.filter((row) => row.companyId === companyId).map(toRate);
    },
    async setRate(companyId, input) {
      const existing = rates.find((row) => row.companyId === companyId && row.currency === input.currency);
      if (existing !== undefined && existing.rateScaled === input.rateScaled) {
        return { changed: false, rate: toRate(existing) };
      }
      // Read the previous value before the write, like the real repo does: `existing` is the stored
      // row itself here, so it must not be read again after it has been updated.
      const previousRateScaled = existing === undefined ? null : existing.rateScaled;
      const saved: StoredRate = {
        companyId,
        currency: input.currency,
        rateScaled: input.rateScaled,
        updatedAt: input.now,
        updatedById: input.userId,
      };
      if (existing === undefined) rates.push(saved);
      else Object.assign(existing, saved);
      history.push({
        id: `h-${history.length + 1}`,
        companyId,
        currency: input.currency,
        oldRateScaled: previousRateScaled,
        newRateScaled: input.rateScaled,
        reason: input.reason,
        changedById: input.userId,
        changedAt: input.now,
      });
      return { changed: true, rate: toRate(saved) };
    },
    async history(companyId, query) {
      return history
        .filter(
          (row) =>
            row.companyId === companyId &&
            (query.currency === null || row.currency === query.currency) &&
            (query.before === null || row.changedAt < query.before),
        )
        .sort((a, b) => b.changedAt.getTime() - a.changedAt.getTime() || b.id.localeCompare(a.id))
        .slice(0, query.limit)
        .map(
          (row): HistoryRecord => ({
            id: row.id,
            currency: row.currency,
            oldRateScaled: row.oldRateScaled,
            newRateScaled: row.newRateScaled,
            reason: row.reason,
            changedById: row.changedById,
            changedByName: nameOf(row.changedById),
            changedAt: row.changedAt,
          }),
        );
    },
  };

  const deps: CurrencyDeps = {
    appUrl: APP_URL,
    now: () => clock.now,
    repo,
    kv: { get: async (key: string) => prefs.get(key) ?? null },
    sessions: {
      create: async (userId) => ({ token: userId, expiresAt: NOW }),
      read: async (token) => (users.some((item) => item.id === token) ? { userId: token } : null),
      destroy: async () => {},
    },
    users: { findById: async (id: string) => users.find((item) => item.id === id) ?? null } as unknown as UserRepo,
    engine: {
      can: async (companyId: string, role: Role, area: string, action: string) =>
        role === "OWNER" || grants.has(`${companyId}|${role}|${area}|${action}`),
    } as unknown as PermissionEngine,
  };

  return { deps, rates, history, prefs, users, grants, clock };
}

export type CurrencyWorld = ReturnType<typeof createCurrencyWorld>;