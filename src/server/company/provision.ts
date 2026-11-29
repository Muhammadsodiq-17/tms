import type { DocumentType, NotificationChannel } from "@prisma/client";
import {
  CARGO_CATEGORIES,
  DEFAULT_DOCUMENT_POLICY,
  DEFAULT_NOTIFICATION_CHANNELS,
  VEHICLE_KINDS,
  buildDefaultCargoRules,
  buildDefaultPermissionRows,
} from "@/lib/defaults";
import type { CargoCategorySeed, CargoRuleSeed, PermissionRow, VehicleKindSeed } from "@/lib/defaults";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface Provisioning {
  trial: { startsAt: Date; endsAt: Date };
  permissionRows: PermissionRow[];
  vehicleKinds: readonly VehicleKindSeed[];
  cargoCategories: readonly CargoCategorySeed[];
  cargoRules: CargoRuleSeed[];
  documentPolicy: { mode: "WARN_ONLY" | "BLOCK_EXPIRED" | "STRICT"; warnDaysBeforeExpiry: number; requiredTypes: DocumentType[] };
  onboarding: { completedSteps: string[]; currentStep: string };
  ownerNotificationPreferences: Array<{ companyId: string; userId: string; channel: NotificationChannel; enabled: boolean }>;
}

/** Everything a new company starts with. Pure, so the Prisma repository only has to write it. */
export function buildProvisioning(input: {
  companyId: string;
  ownerId: string;
  now: Date;
  trialDays: number;
}): Provisioning {
  const channels = Object.keys(DEFAULT_NOTIFICATION_CHANNELS) as NotificationChannel[];
  return {
    trial: { startsAt: input.now, endsAt: new Date(input.now.getTime() + input.trialDays * DAY_MS) },
    permissionRows: buildDefaultPermissionRows(input.companyId),
    vehicleKinds: VEHICLE_KINDS,
    cargoCategories: CARGO_CATEGORIES,
    cargoRules: buildDefaultCargoRules(),
    documentPolicy: {
      mode: DEFAULT_DOCUMENT_POLICY.mode,
      warnDaysBeforeExpiry: DEFAULT_DOCUMENT_POLICY.warnDaysBeforeExpiry,
      requiredTypes: [...DEFAULT_DOCUMENT_POLICY.requiredTypes],
    },
    onboarding: { completedSteps: [], currentStep: "company_profile" },
    ownerNotificationPreferences: channels.map((channel) => ({
      companyId: input.companyId,
      userId: input.ownerId,
      channel,
      enabled: DEFAULT_NOTIFICATION_CHANNELS[channel],
    })),
  };
}