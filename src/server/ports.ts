import type { PermissionAction, PermissionArea, Role, UserStatus } from "@prisma/client";
import type { AppLocale } from "@/lib/i18n/locales";
import type { SessionStore } from "@/server/auth/session";
import type { OtpSender } from "@/server/auth/otp-sender";
import type { SmsProvider } from "@/server/auth/sms-provider";
import type { EmailProvider } from "@/server/email/provider";
import type { KeyValueStore } from "@/server/kv";
import type { PermissionEngine } from "@/server/permissions/engine";

export type AuditJson = string | number | boolean | AuditJson[] | { [key: string]: AuditJson };

export interface AuditEntry {
  companyId: string | null;
  actorId: string | null;
  actorRole: Role | null;
  action: string;
  entityType: string;
  entityId: string | null;
  before?: AuditJson;
  after?: AuditJson;
  ip: string | null;
  userAgent: string | null;
}

export interface UserRecord {
  id: string;
  companyId: string | null;
  role: Role;
  status: UserStatus;
  fullName: string;
  phone: string | null;
  email: string | null;
  locale: AppLocale;
  inviteExpiresAt: Date | null;
}

export interface NewInvite {
  companyId: string;
  role: Role;
  fullName: string;
  phone: string | null;
  email: string | null;
  via: "PHONE" | "EMAIL";
  tokenHash: string | null;
  expiresAt: Date;
  invitedById: string;
}

export interface RefreshInvite {
  role: Role;
  fullName: string;
  tokenHash: string | null;
  expiresAt: Date;
  invitedById: string;
}

export interface UserRepo {
  findById(id: string): Promise<UserRecord | null>;
  findByPhone(phone: string): Promise<UserRecord | null>;
  findByEmail(email: string): Promise<UserRecord | null>;
  findByInviteTokenHash(tokenHash: string): Promise<UserRecord | null>;
  listByCompany(companyId: string): Promise<UserRecord[]>;
  createInvite(input: NewInvite): Promise<UserRecord>;
  /** Scoped: only a PENDING user of this company can be refreshed. */
  refreshInvite(companyId: string, userId: string, input: RefreshInvite): Promise<UserRecord>;
  /** Activates a pending user, optionally binding a verified phone, and stamps the login time. */
  completeLogin(userId: string, options: { phone?: string; now: Date }): Promise<UserRecord>;
  setLocale(userId: string, locale: AppLocale): Promise<void>;
}

export interface CreateCompanyInput {
  companyName: string;
  fullName: string;
  phone: string;
  locale: AppLocale;
  now: Date;
}

export interface CreatedCompany {
  company: { id: string; name: string };
  user: UserRecord;
}

export interface CompanyRepo {
  /** Creates the company, its OWNER and all trial defaults in one transaction. */
  createWithOwner(input: CreateCompanyInput): Promise<CreatedCompany>;
  findById(companyId: string): Promise<{ id: string; name: string; baseCurrency: string } | null>;
}

export interface PermissionCell {
  role: Role;
  area: PermissionArea;
  action: PermissionAction;
  allowed: boolean;
}

export interface PermissionRepo {
  listByCompany(companyId: string): Promise<PermissionCell[]>;
  /** Applies the changes and writes the audit entry in the same transaction. */
  applyChanges(companyId: string, changes: readonly PermissionCell[], audit: AuditEntry): Promise<void>;
}

export interface AuditRepo {
  write(entry: AuditEntry): Promise<void>;
}

export interface AppDeps {
  readonly kv: KeyValueStore;
  readonly users: UserRepo;
  readonly companies: CompanyRepo;
  readonly permissions: PermissionRepo;
  readonly audit: AuditRepo;
  readonly sessions: SessionStore;
  readonly engine: PermissionEngine;
  readonly sms: SmsProvider;
  /** The sign-in code channel. When absent, codes go through `sms`. */
  readonly otp?: OtpSender | undefined;
  readonly email: EmailProvider;
  readonly secret: string;
  readonly appUrl: string;
  readonly isProduction: boolean;
  readonly now: () => Date;
}