import type { Role } from "@prisma/client";
import { SESSION_COOKIE } from "@/server/auth/session";
import type { PermissionEngine } from "@/server/permissions/engine";
import type { UserRecord, UserRepo } from "@/server/ports";
import type { PositionEvent } from "@/server/realtime/bus";
import type { GpsDeps, GpsRepo, KeyRecord, NewKey, NewPoint } from "./ports";
import { createMemoryRateLimiter } from "./rate-limit";

export const NOW = new Date("2026-12-04T06:00:00.000Z");
export const APP_URL = "http://localhost:3000";

type StoredKey = KeyRecord & { companyId: string; apiKeyHash: string; active: boolean };

export function createTestWorld(options: { limit?: number } = {}) {
  const keys: StoredKey[] = [];
  const points: Array<NewPoint & { companyId: string }> = [];
  const vehicles = [
    { id: "veh-a", companyId: "company-a", plate: "01A111AA", deviceId: "DEV-A" as string | null },
    { id: "veh-b", companyId: "company-b", plate: "01B222BB", deviceId: "DEV-B" as string | null },
  ];
  const addOns = new Set(["company-a", "company-b"]);
  const published: Array<{ companyId: string; positions: PositionEvent[] }> = [];
  const audits: string[] = [];

  const addKey = (companyId: string, key: NewKey): KeyRecord => {
    const record: StoredKey = {
      id: `key-${keys.length + 1}`,
      companyId,
      name: key.name,
      apiKeyHash: key.apiKeyHash,
      apiKeyPrefix: key.apiKeyPrefix,
      createdAt: NOW,
      lastUsedAt: null,
      active: true,
    };
    keys.push(record);
    return record;
  };
  const activeOf = (companyId: string) => keys.filter((key) => key.companyId === companyId && key.active);
  const own = (companyId: string) => points.filter((point) => point.companyId === companyId);

  const repo: GpsRepo = {
    async findActiveKeyByHash(hash) {
      const found = keys.find((key) => key.apiKeyHash === hash && key.active);
      return found === undefined ? null : { id: found.id, companyId: found.companyId };
    },
    async touchKey(companyId, id, at) {
      const found = keys.find((key) => key.companyId === companyId && key.id === id);
      if (found !== undefined) found.lastUsedAt = at;
    },
    async activeKey(companyId) {
      return activeOf(companyId)[0] ?? null;
    },
    async createKey(companyId, key) {
      return activeOf(companyId).length > 0 ? null : addKey(companyId, key);
    },
    async rotateKey(companyId, key) {
      const current = activeOf(companyId);
      if (current.length === 0) return null;
      for (const item of current) item.active = false;
      return addKey(companyId, key);
    },
    async revokeKeys(companyId) {
      const current = activeOf(companyId);
      for (const item of current) item.active = false;
      return current.length;
    },
    async vehiclesByDevice(companyId, deviceIds) {
      return vehicles.flatMap((vehicle) =>
        vehicle.companyId === companyId && vehicle.deviceId !== null && deviceIds.includes(vehicle.deviceId)
          ? [{ vehicleId: vehicle.id, deviceId: vehicle.deviceId }]
          : [],
      );
    },
    async recordedTimes(companyId, deviceId, from, to) {
      return own(companyId)
        .filter((point) => point.deviceId === deviceId && point.recordedAt >= from && point.recordedAt <= to)
        .map((point) => point.recordedAt)
        .sort((a, b) => a.getTime() - b.getTime());
    },
    async insertPoints(companyId, incoming) {
      points.push(...incoming.map((point) => ({ ...point, companyId })));
      return incoming.length;
    },
    async latestPositions(companyId) {
      return vehicles
        .filter((vehicle) => vehicle.companyId === companyId)
        .map((vehicle) => {
          const latest = own(companyId)
            .filter((point) => point.vehicleId === vehicle.id)
            .sort((a, b) => b.recordedAt.getTime() - a.recordedAt.getTime())[0];
          return { vehicleId: vehicle.id, plate: vehicle.plate, deviceId: vehicle.deviceId, position: latest ?? null };
        });
    },
    async setDevice(companyId, vehicleId, deviceId) {
      const vehicle = vehicles.find((item) => item.id === vehicleId && item.companyId === companyId);
      if (vehicle === undefined) return "NOT_FOUND";
      const taken = vehicles.some(
        (item) => item.companyId === companyId && item.id !== vehicleId && deviceId !== null && item.deviceId === deviceId,
      );
      if (taken) return "TAKEN";
      vehicle.deviceId = deviceId;
      return "OK";
    },
    async status(companyId) {
      const mine = vehicles.filter((vehicle) => vehicle.companyId === companyId);
      const times = own(companyId).map((point) => point.recordedAt.getTime());
      return {
        vehiclesWithDevice: mine.filter((vehicle) => vehicle.deviceId !== null).length,
        vehiclesReporting: mine.filter((vehicle) => own(companyId).some((point) => point.vehicleId === vehicle.id)).length,
        lastPointAt: times.length === 0 ? null : new Date(Math.max(...times)),
      };
    },
  };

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
  const users = new Map(
    [
      user("owner-a", "company-a", "OWNER"),
      user("owner-b", "company-b", "OWNER"),
      user("manager-a", "company-a", "MANAGER"),
      user("driver-a", "company-a", "DRIVER"),
    ].map((item) => [item.id, item]),
  );

  const deps: GpsDeps = {
    repo,
    limiter: createMemoryRateLimiter(options.limit ?? 1000),
    appUrl: APP_URL,
    now: () => NOW,
    sessions: {
      create: async (userId) => ({ token: userId, expiresAt: NOW }),
      read: async (token) => (users.has(token) ? { userId: token } : null),
      destroy: async () => {},
    },
    users: { findById: async (id: string) => users.get(id) ?? null } as unknown as UserRepo,
    engine: { can: async (_companyId: string, role: Role) => role !== "STAFF" } as unknown as PermissionEngine,
    audit: {
      write: async (entry) => {
        audits.push(entry.action);
      },
    },
    hasGps: async (companyId) => addOns.has(companyId),
    publish: (companyId, positions) => {
      published.push({ companyId, positions });
    },
  };

  return { deps, keys, points, vehicles, addOns, published, audits };
}

export function sessionRequest(userId: string, path: string, body?: unknown): Request {
  return new Request(`${APP_URL}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { cookie: `${SESSION_COOKIE}=${userId}`, origin: APP_URL, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export function ingestRequest(apiKey: string, body: unknown): Request {
  return new Request(`${APP_URL}/api/gps/ingest`, {
    method: "POST",
    headers: { "x-api-key": apiKey, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}