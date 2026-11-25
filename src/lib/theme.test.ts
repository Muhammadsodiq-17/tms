import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import {
  applyTheme,
  buildThemeInitScript,
  parseThemePreference,
  readThemePreference,
  resolveTheme,
  themeStorageKey,
  writeThemePreference,
  type ThemeStorage,
} from "./theme";

function memoryStorage(): ThemeStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

const brokenStorage: ThemeStorage = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("blocked");
  },
};

describe("preference parsing and resolving", () => {
  it("keeps valid values and falls back to system", () => {
    expect(parseThemePreference("light")).toBe("light");
    expect(parseThemePreference("dark")).toBe("dark");
    expect(parseThemePreference("system")).toBe("system");
    expect(parseThemePreference("blue")).toBe("system");
    expect(parseThemePreference(null)).toBe("system");
    expect(parseThemePreference(undefined)).toBe("system");
  });

  it("resolves system from the OS setting and keeps explicit choices", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });
});

describe("per-user storage", () => {
  it("uses a separate key per user and one shared guest key", () => {
    expect(themeStorageKey(null)).toBe("tms:theme:guest");
    expect(themeStorageKey("user_1")).toBe("tms:theme:user_1");
    expect(themeStorageKey("user_1")).not.toBe(themeStorageKey("user_2"));
  });

  it("stores and reads each user's choice independently", () => {
    const storage = memoryStorage();
    writeThemePreference(storage, "user_1", "dark");
    writeThemePreference(storage, "user_2", "light");
    expect(readThemePreference(storage, "user_1")).toBe("dark");
    expect(readThemePreference(storage, "user_2")).toBe("light");
    expect(readThemePreference(storage, null)).toBe("system");
  });

  it("never throws when storage is missing or blocked", () => {
    expect(readThemePreference(null, null)).toBe("system");
    expect(readThemePreference(brokenStorage, "user_1")).toBe("system");
    expect(() => writeThemePreference(null, null, "dark")).not.toThrow();
    expect(() => writeThemePreference(brokenStorage, "user_1", "dark")).not.toThrow();
  });
});

describe("applyTheme", () => {
  it("toggles the dark class and sets color-scheme", () => {
    const calls: Array<[string, boolean | undefined]> = [];
    const root = {
      classList: {
        toggle: (token: string, force?: boolean) => {
          calls.push([token, force]);
          return force === true;
        },
      },
      style: { colorScheme: "" },
    };
    applyTheme(root, "dark");
    expect(calls).toEqual([["dark", true]]);
    expect(root.style.colorScheme).toBe("dark");
    applyTheme(root, "light");
    expect(calls[1]).toEqual(["dark", false]);
    expect(root.style.colorScheme).toBe("light");
  });
});

describe("buildThemeInitScript", () => {
  function run(stored: string | null, systemDark: boolean): { dark: boolean | null; scheme: string } {
    let dark: boolean | null = null;
    const root = {
      classList: {
        toggle: (_token: string, force?: boolean) => {
          dark = force === true;
          return dark;
        },
      },
      style: { colorScheme: "" },
    };
    runInNewContext(buildThemeInitScript(null), {
      window: {
        localStorage: { getItem: () => stored },
        matchMedia: () => ({ matches: systemDark }),
      },
      document: { documentElement: root },
    });
    return { dark, scheme: root.style.colorScheme };
  }

  it("applies an explicit dark or light choice", () => {
    expect(run("dark", false)).toEqual({ dark: true, scheme: "dark" });
    expect(run("light", true)).toEqual({ dark: false, scheme: "light" });
  });

  it("follows the system when nothing valid is stored", () => {
    expect(run(null, true)).toEqual({ dark: true, scheme: "dark" });
    expect(run("system", false)).toEqual({ dark: false, scheme: "light" });
    expect(run("garbage", true)).toEqual({ dark: true, scheme: "dark" });
  });

  it("reads the guest key and escapes markup in user ids", () => {
    expect(buildThemeInitScript(null)).toContain('"tms:theme:guest"');
    expect(buildThemeInitScript("</script><b>")).not.toContain("</script>");
  });
});