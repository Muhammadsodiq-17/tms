import { z } from "zod";
import { LOCALES } from "@/lib/i18n/locales";
import type { AppLocale } from "@/lib/i18n/locales";
import { CURRENCIES, isCurrencyCode } from "@/lib/money";
import type { CurrencyCode } from "@/lib/money";
import { THEME_PREFERENCES, parseThemePreference } from "@/lib/theme";
import type { ThemePreference } from "@/lib/theme";
import { requireUser } from "@/server/auth/guards";
import { assertSameOrigin, handle, jsonResponse, readJson, zEnum } from "@/server/http";
import type { AppDeps, UserRecord } from "@/server/ports";

export interface Preferences {
  locale: AppLocale;
  theme: ThemePreference;
  currencyView: CurrencyCode;
}

const patchSchema = z
  .object({
    locale: zEnum(LOCALES).optional(),
    theme: zEnum(THEME_PREFERENCES).optional(),
    currencyView: zEnum(CURRENCIES).optional(),
  })
  .strict()
  .refine((value) => value.locale !== undefined || value.theme !== undefined || value.currencyView !== undefined, {
    message: "EMPTY_PATCH",
  });

const storedSchema = z.object({ theme: z.string().optional(), currencyView: z.string().optional() });

// Keyed by the session user id only. Locale lives on User.locale; theme and currency view have no
// column in the approved schema, so they are kept in Redis (no TTL) until a later part adds columns.
const prefsKey = (userId: string): string => `prefs:user:${userId}`;

interface StoredPrefs {
  theme?: ThemePreference;
  currencyView?: CurrencyCode;
}

async function readStored(deps: AppDeps, userId: string): Promise<StoredPrefs> {
  const raw = await deps.kv.get(prefsKey(userId));
  if (raw === null) return {};
  try {
    const parsed = storedSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return {};
    const result: StoredPrefs = {};
    if (parsed.data.theme !== undefined) result.theme = parseThemePreference(parsed.data.theme);
    if (parsed.data.currencyView !== undefined && isCurrencyCode(parsed.data.currencyView)) {
      result.currencyView = parsed.data.currencyView;
    }
    return result;
  } catch {
    return {};
  }
}

async function baseCurrencyOf(deps: AppDeps, user: UserRecord): Promise<CurrencyCode> {
  if (user.companyId === null) return "UZS";
  const company = await deps.companies.findById(user.companyId);
  return company !== null && isCurrencyCode(company.baseCurrency) ? company.baseCurrency : "UZS";
}

async function buildPreferences(deps: AppDeps, user: UserRecord, locale: AppLocale, stored: StoredPrefs): Promise<Preferences> {
  return {
    locale,
    theme: stored.theme ?? "system",
    currencyView: stored.currencyView ?? (await baseCurrencyOf(deps, user)),
  };
}

export function handleGetPreferences(request: Request, deps: AppDeps): Promise<Response> {
  return handle(async () => {
    const user = await requireUser(request, deps);
    const stored = await readStored(deps, user.id);
    return jsonResponse({ preferences: await buildPreferences(deps, user, user.locale, stored) });
  });
}

export function handleUpdatePreferences(request: Request, deps: AppDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const user = await requireUser(request, deps);
    const patch = await readJson(request, patchSchema);

    const stored = await readStored(deps, user.id);
    if (patch.theme !== undefined) stored.theme = patch.theme;
    if (patch.currencyView !== undefined) stored.currencyView = patch.currencyView;
    if (patch.theme !== undefined || patch.currencyView !== undefined) {
      await deps.kv.set(prefsKey(user.id), JSON.stringify(stored));
    }

    let locale = user.locale;
    if (patch.locale !== undefined) {
      await deps.users.setLocale(user.id, patch.locale);
      locale = patch.locale;
    }
    return jsonResponse({ preferences: await buildPreferences(deps, user, locale, stored) });
  });
}