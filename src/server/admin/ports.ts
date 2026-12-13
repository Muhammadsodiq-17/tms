import type { SubscriptionStatus } from "@prisma/client";
import type { AuditRecord } from "@/server/audit/port";
import type { GuardDeps } from "@/server/auth/guards";

/** The only company fields a superadmin may see. */
export interface AdminCompany {
  id: string;
  name: string;
  isActive: boolean;
  createdAt: Date;
  planCode: string | null;
  subscriptionStatus: SubscriptionStatus | null;
  currentPeriodEnd: Date | null;
  userCount: number;
  vehicleCount: number;
}

export interface AdminRepo {
  list(input: { q: string; skip: number; take: number }): Promise<{ items: AdminCompany[]; total: number }>;
  find(id: string): Promise<AdminCompany | null>;
  /** False when the company is already in that state; nothing is written then. */
  setActive(id: string, active: boolean, audit: AuditRecord): Promise<boolean>;
  changePlan(id: string, planCode: string, audit: AuditRecord): Promise<"OK" | "NO_SUBSCRIPTION" | "UNKNOWN_PLAN">;
}

export interface AdminDeps extends Pick<GuardDeps, "sessions" | "users"> {
  readonly admin: AdminRepo;
  readonly appUrl: string;
}