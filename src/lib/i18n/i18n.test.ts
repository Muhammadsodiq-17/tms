import { describe, expect, it } from "vitest";
import {
  DEFAULT_LOCALE,
  LOCALES,
  createTranslator,
  fromDbLocale,
  isAppLocale,
  messages,
  resolveLocale,
  toDbLocale,
  translate,
} from "./index";

function placeholders(text: string): string {
  return (text.match(/\{\w+\}/g) ?? []).sort().join(",");
}

describe("locale helpers", () => {
  it("defaults to Uzbek", () => {
    expect(DEFAULT_LOCALE).toBe("uz");
    expect(LOCALES).toEqual(["uz", "ru", "en"]);
  });

  it("resolves plain, upper-case and regional codes", () => {
    expect(resolveLocale("ru")).toBe("ru");
    expect(resolveLocale("EN")).toBe("en");
    expect(resolveLocale("ru-RU")).toBe("ru");
    expect(resolveLocale("uz-Latn-UZ")).toBe("uz");
  });

  it("falls back to the default for unknown or missing values", () => {
    expect(resolveLocale(undefined)).toBe("uz");
    expect(resolveLocale(null)).toBe("uz");
    expect(resolveLocale("")).toBe("uz");
    expect(resolveLocale("de")).toBe("uz");
  });

  it("narrows unknown values", () => {
    expect(isAppLocale("en")).toBe(true);
    expect(isAppLocale("EN")).toBe(false);
    expect(isAppLocale(5)).toBe(false);
  });

  it("maps to and from the database enum", () => {
    expect(toDbLocale("uz")).toBe("UZ");
    expect(toDbLocale("ru")).toBe("RU");
    expect(toDbLocale("en")).toBe("EN");
    expect(fromDbLocale("UZ")).toBe("uz");
    expect(fromDbLocale("RU")).toBe("ru");
    expect(fromDbLocale("EN")).toBe("en");
  });
});

describe("message catalogues", () => {
  const uzKeys = Object.keys(messages.uz).sort();

  it("has identical keys in every locale", () => {
    expect(Object.keys(messages.ru).sort()).toEqual(uzKeys);
    expect(Object.keys(messages.en).sort()).toEqual(uzKeys);
  });

  it("has no empty messages", () => {
    for (const locale of LOCALES) {
      for (const key of uzKeys) {
        const value = (messages[locale] as Readonly<Record<string, string>>)[key];
        expect(value, `${locale}:${key}`).toBeTruthy();
      }
    }
  });

  it("uses the same placeholders in every locale", () => {
    for (const key of uzKeys) {
      const reference = placeholders((messages.uz as Readonly<Record<string, string>>)[key] ?? "");
      expect(placeholders((messages.ru as Readonly<Record<string, string>>)[key] ?? ""), key).toBe(reference);
      expect(placeholders((messages.en as Readonly<Record<string, string>>)[key] ?? ""), key).toBe(reference);
    }
  });

  it("really translates the hero title", () => {
    expect(messages.uz["hero.title"]).not.toBe(messages.ru["hero.title"]);
    expect(messages.uz["hero.title"]).not.toBe(messages.en["hero.title"]);
  });
});

describe("translate", () => {
  it("returns the plain message without params", () => {
    expect(translate("uz", "nav.plans")).toBe("Tariflar");
    expect(translate("ru", "nav.plans")).toBe("Тарифы");
    expect(translate("en", "nav.plans")).toBe("Plans");
  });

  it("fills placeholders with strings and numbers", () => {
    expect(translate("uz", "footer.rights", { year: 2026, name: "Yo'lnoma" })).toBe(
      "© 2026 Yo'lnoma. Barcha huquqlar himoyalangan.",
    );
    expect(translate("en", "plans.vehicles", { count: 10 })).toBe("Up to 10 vehicles");
  });

  it("leaves unknown placeholders untouched", () => {
    expect(translate("en", "plans.vehicles", { other: 1 })).toBe("Up to {count} vehicles");
  });

  it("builds a bound translator", () => {
    const t = createTranslator("ru");
    expect(t("plans.trialDays", { days: 14 })).toBe("пробный период 14 дней");
  });
});