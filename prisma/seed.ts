import { NotificationChannel, PrismaClient } from "@prisma/client";
import { ADD_ONS, PLANS } from "../src/lib/catalog";
import {
  CARGO_CATEGORIES,
  DEFAULT_DOCUMENT_POLICY,
  DEFAULT_NOTIFICATION_CHANNELS,
  DEMO_COMPANY,
  DEMO_COMPANY_ID,
  DEMO_EXCHANGE_RATES,
  DEMO_USERS,
  VEHICLE_KINDS,
  buildDefaultCargoRules,
  buildDefaultPermissionRows,
} from "../src/lib/defaults";
import { parseRate } from "../src/lib/money";

const prisma = new PrismaClient();

const DAY_MS = 24 * 60 * 60 * 1000;

function requireId(ids: ReadonlyMap<string, string>, code: string): string {
  const id = ids.get(code);
  if (id === undefined) {
    throw new Error(`Seed error: missing id for code ${code}`);
  }
  return id;
}

async function seedCatalog(): Promise<{ trialPlanId: string; trialDays: number }> {
  let trialPlanId: string | null = null;
  let trialDays = 0;

  // Insert-only (update: {}) so re-running the seed never overwrites prices edited later.
  for (const plan of PLANS) {
    const row = await prisma.plan.upsert({
      where: { code: plan.code },
      update: {},
      create: plan,
    });
    if (plan.code === "TRIAL") {
      trialPlanId = row.id;
      trialDays = plan.trialDays;
    }
  }

  for (const addOn of ADD_ONS) {
    await prisma.addOn.upsert({
      where: { code: addOn.code },
      update: {},
      create: addOn,
    });
  }

  if (trialPlanId === null) {
    throw new Error("Seed error: the TRIAL plan is missing from the catalogue");
  }
  return { trialPlanId, trialDays };
}

async function seedDemoCompany(trial: { trialPlanId: string; trialDays: number }): Promise<void> {
  const companyId = DEMO_COMPANY_ID;

  await prisma.company.upsert({
    where: { id: companyId },
    update: {},
    create: {
      id: companyId,
      name: DEMO_COMPANY.name,
      legalName: DEMO_COMPANY.legalName,
      city: DEMO_COMPANY.city,
      address: DEMO_COMPANY.address,
      baseCurrency: "UZS",
      defaultLocale: "UZ",
      timezone: "Asia/Tashkent",
    },
  });

  // Users (passwordHash stays null: credentials are issued by the auth part).
  const userIds = new Map<string, string>();
  for (const demo of DEMO_USERS) {
    const user = await prisma.user.upsert({
      where: { phone: demo.phone },
      update: {},
      create: {
        companyId: demo.companyScoped ? companyId : null,
        role: demo.role,
        status: "ACTIVE",
        fullName: demo.fullName,
        phone: demo.phone,
        email: demo.email,
        locale: "UZ",
      },
    });
    userIds.set(demo.key, user.id);

    if (demo.driverProfile) {
      await prisma.driver.upsert({
        where: { companyId_phone: { companyId, phone: demo.phone } },
        update: {},
        create: {
          companyId,
          userId: user.id,
          fullName: demo.fullName,
          phone: demo.phone,
        },
      });
    }
  }

  // Permission matrix (never overwrites rows an owner already customised).
  const permissions = await prisma.rolePermission.createMany({
    data: buildDefaultPermissionRows(companyId),
    skipDuplicates: true,
  });

  // Vehicle kinds
  const kindIds = new Map<string, string>();
  for (const kind of VEHICLE_KINDS) {
    const row = await prisma.vehicleKind.upsert({
      where: { companyId_code: { companyId, code: kind.code } },
      update: {},
      create: {
        companyId,
        code: kind.code,
        name: kind.name,
        nameRu: kind.nameRu,
        nameEn: kind.nameEn,
        sortOrder: kind.sortOrder,
      },
    });
    kindIds.set(kind.code, row.id);
  }

  // Cargo categories
  const categoryIds = new Map<string, string>();
  for (const category of CARGO_CATEGORIES) {
    const row = await prisma.cargoCategory.upsert({
      where: { companyId_code: { companyId, code: category.code } },
      update: {},
      create: {
        companyId,
        code: category.code,
        name: category.name,
        nameRu: category.nameRu,
        nameEn: category.nameEn,
        isUnrestricted: category.isUnrestricted,
        sortOrder: category.sortOrder,
      },
    });
    categoryIds.set(category.code, row.id);
  }

  // Cargo / vehicle compatibility rules
  const rules = await prisma.cargoVehicleRule.createMany({
    data: buildDefaultCargoRules().map((rule) => ({
      companyId,
      cargoCategoryId: requireId(categoryIds, rule.categoryCode),
      vehicleKindId: requireId(kindIds, rule.kindCode),
      allowed: rule.allowed,
    })),
    skipDuplicates: true,
  });

  // Document policy
  await prisma.documentPolicy.upsert({
    where: { companyId },
    update: {},
    create: {
      companyId,
      mode: DEFAULT_DOCUMENT_POLICY.mode,
      warnDaysBeforeExpiry: DEFAULT_DOCUMENT_POLICY.warnDaysBeforeExpiry,
      requiredTypes: [...DEFAULT_DOCUMENT_POLICY.requiredTypes],
    },
  });

  // Onboarding
  await prisma.onboardingProgress.upsert({
    where: { companyId },
    update: {},
    create: { companyId, completedSteps: [], currentStep: "company_profile" },
  });

  // Subscription: free trial
  const now = new Date();
  const trialEnd = new Date(now.getTime() + trial.trialDays * DAY_MS);
  await prisma.subscription.upsert({
    where: { companyId },
    update: {},
    create: {
      companyId,
      planId: trial.trialPlanId,
      status: "TRIAL",
      trialEndsAt: trialEnd,
      currentPeriodStart: now,
      currentPeriodEnd: trialEnd,
    },
  });

  // Notification preferences
  const preferenceRows = [...userIds.entries()]
    .filter(([key]) => key !== "superadmin")
    .flatMap(([, userId]) =>
      Object.values(NotificationChannel).map((channel) => ({
        companyId,
        userId,
        channel,
        enabled: DEFAULT_NOTIFICATION_CHANNELS[channel],
      })),
    );
  const preferences = await prisma.notificationPreference.createMany({
    data: preferenceRows,
    skipDuplicates: true,
  });

  // Exchange rates + history (only when the rate does not exist yet)
  const ownerId = requireId(userIds, "owner");
  let ratesCreated = 0;
  for (const entry of DEMO_EXCHANGE_RATES) {
    const existing = await prisma.exchangeRate.findUnique({
      where: { companyId_currency: { companyId, currency: entry.currency } },
    });
    if (existing !== null) continue;

    const rateScaled = parseRate(entry.rate);
    await prisma.exchangeRate.create({
      data: { companyId, currency: entry.currency, rateScaled, updatedById: ownerId },
    });
    await prisma.exchangeRateHistory.create({
      data: {
        companyId,
        currency: entry.currency,
        oldRateScaled: null,
        newRateScaled: rateScaled,
        reason: "seed",
        changedById: ownerId,
      },
    });
    ratesCreated += 1;
  }

  console.log(
    [
      `Seeded company ${DEMO_COMPANY.name} (${companyId})`,
      `  users: ${DEMO_USERS.length} (existing rows are kept)`,
      `  permission rows created: ${permissions.count}`,
      `  cargo rules created: ${rules.count}`,
      `  notification preferences created: ${preferences.count}`,
      `  exchange rates created: ${ratesCreated}`,
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const trial = await seedCatalog();
  await seedDemoCompany(trial);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });