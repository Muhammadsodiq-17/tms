import { createHash, randomBytes, randomInt } from "node:crypto";
import {
  PrismaClient,
  type PermissionAction,
  type PermissionArea,
  type Role,
  type SubscriptionStatus,
} from "@prisma/client";
import { Redis } from "ioredis";
import { ADD_ONS, PLANS } from "../../src/lib/catalog";

export const E2E_DATABASE_URL = "postgresql://e2e:e2e@localhost:5432/yolnoma_e2e";
export const E2E_REDIS_URL = "redis://localhost:6379";

const DAY_MS = 86_400_000;

export interface E2eServices {
  prisma: PrismaClient;
  store: Redis;
}

export function connectServices(): E2eServices {
  return { prisma: new PrismaClient({ datasourceUrl: E2E_DATABASE_URL }), store: new Redis(E2E_REDIS_URL) };
}

export async function disconnectServices(services: E2eServices | undefined): Promise<void> {
  await services?.prisma.$disconnect();
  services?.store.disconnect();
}

/** Insert-only, exactly like prisma/seed.ts: never overwrites prices edited later. */
export async function ensureCatalog(prisma: PrismaClient): Promise<void> {
  for (const plan of PLANS) await prisma.plan.upsert({ where: { code: plan.code }, update: {}, create: plan });
  for (const addOn of ADD_ONS) await prisma.addOn.upsert({ where: { code: addOn.code }, update: {}, create: addOn });
}

export function randomPhone(operator: "90" | "91" | "93" = "90"): string {
  return `+998${operator}${randomInt(1_000_000, 9_999_999)}`;
}

/** Same session format the app writes: only the SHA-256 of the token is the Redis key. */
export async function createSession(store: Redis, userId: string, ttlSeconds = 3600): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await store.set(
    `session:${createHash("sha256").update(token).digest("hex")}`,
    JSON.stringify({ userId, createdAt: new Date().toISOString() }),
    "EX",
    ttlSeconds,
  );
  return token;
}

export interface SeededCompany {
  companyId: string;
  ownerId: string;
  ownerToken: string;
}

/** A company with an ACTIVE OWNER, a subscription (TRIAL by default) and a ready session cookie value. */
export async function seedCompany(
  services: E2eServices,
  suffix: string,
  status: SubscriptionStatus = "TRIAL",
  planCode = "TRIAL",
): Promise<SeededCompany> {
  const { prisma, store } = services;
  const { id: companyId } = await prisma.company.create({ data: { name: `E2E ${suffix}` } });
  const owner = await prisma.user.create({
    data: { companyId, role: "OWNER", status: "ACTIVE", fullName: "E2E Owner", phone: randomPhone() },
  });
  const plan = await prisma.plan.findUniqueOrThrow({ where: { code: planCode } });
  const now = Date.now();
  await prisma.subscription.create({
    data: {
      companyId,
      planId: plan.id,
      status,
      trialEndsAt: status === "TRIAL" ? new Date(now + 14 * DAY_MS) : null,
      currentPeriodStart: new Date(now - DAY_MS),
      currentPeriodEnd: new Date(now + (status === "TRIAL" ? 14 : status === "ACTIVE" ? 30 : -1) * DAY_MS),
      expiredAt: status === "EXPIRED" ? new Date(now - DAY_MS) : null,
    },
  });
  return { companyId, ownerId: owner.id, ownerToken: await createSession(store, owner.id) };
}

export interface SeededUser {
  userId: string;
  token: string;
  phone: string;
}

/** An ACTIVE user of the company with the given role and a ready session. */
export async function seedUser(
  services: E2eServices,
  companyId: string,
  role: Role,
  fullName: string,
): Promise<SeededUser> {
  const phone = randomPhone("91");
  const user = await services.prisma.user.create({ data: { companyId, role, status: "ACTIVE", fullName, phone } });
  return { userId: user.id, token: await createSession(services.store, user.id), phone };
}

/** Writes allowed permission rows for a role. Everything not listed stays denied. */
export async function grantRole(
  prisma: PrismaClient,
  companyId: string,
  role: Role,
  cells: ReadonlyArray<{ area: PermissionArea; action: PermissionAction }>,
): Promise<void> {
  for (const cell of cells) {
    await prisma.rolePermission.create({ data: { companyId, role, area: cell.area, action: cell.action, allowed: true } });
  }
}