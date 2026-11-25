export const THEME_PREFERENCES = ["light", "dark", "system"] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];
export type ResolvedTheme = "light" | "dark";

export const DEFAULT_THEME_PREFERENCE: ThemePreference = "system";
export const THEME_CHANGE_EVENT = "tms:theme-change";

export interface ThemeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ThemeRoot {
  classList: { toggle(token: string, force?: boolean): boolean };
  style: { colorScheme: string };
}

/** One key per user, so two people sharing a browser keep their own choice. Guests share "guest". */
export function themeStorageKey(userId: string | null): string {
  return `tms:theme:${userId ?? "guest"}`;
}

export function parseThemePreference(raw: string | null | undefined): ThemePreference {
  return raw === "light" || raw === "dark" || raw === "system" ? raw : DEFAULT_THEME_PREFERENCE;
}

export function resolveTheme(preference: ThemePreference, systemPrefersDark: boolean): ResolvedTheme {
  if (preference === "system") return systemPrefersDark ? "dark" : "light";
  return preference;
}

export function readThemePreference(storage: ThemeStorage | null, userId: string | null): ThemePreference {
  if (storage === null) return DEFAULT_THEME_PREFERENCE;
  try {
    return parseThemePreference(storage.getItem(themeStorageKey(userId)));
  } catch {
    return DEFAULT_THEME_PREFERENCE;
  }
}

export function writeThemePreference(
  storage: ThemeStorage | null,
  userId: string | null,
  preference: ThemePreference,
): void {
  if (storage === null) return;
  try {
    storage.setItem(themeStorageKey(userId), preference);
  } catch {
    // Storage can be full or blocked; the theme still applies for this page view.
  }
}

export function applyTheme(root: ThemeRoot, theme: ResolvedTheme): void {
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
}

/** Inline script that runs before first paint so the page never flashes the wrong theme. */
export function buildThemeInitScript(userId: string | null): string {
  const key = JSON.stringify(themeStorageKey(userId)).replace(/</g, "\\u003c");
  return (
    "(function(){try{" +
    `var p=window.localStorage.getItem(${key});` +
    'if(p!=="light"&&p!=="dark"){p="system";}' +
    'var d=p==="dark"||(p==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);' +
    "var r=document.documentElement;" +
    'r.classList.toggle("dark",d);' +
    'r.style.colorScheme=d?"dark":"light";' +
    "}catch(e){}})();"
  );
}