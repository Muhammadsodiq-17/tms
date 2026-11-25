"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useHydrated } from "@/lib/use-hydrated";
import {
  DEFAULT_THEME_PREFERENCE,
  THEME_CHANGE_EVENT,
  THEME_PREFERENCES,
  applyTheme,
  readThemePreference,
  resolveTheme,
  writeThemePreference,
  type ThemePreference,
} from "@/lib/theme";

interface ThemeToggleProps {
  groupLabel: string;
  labels: Readonly<Record<ThemePreference, string>>;
  userId?: string | null;
}

const GLYPHS: Readonly<Record<ThemePreference, string>> = {
  light: "☀",
  dark: "☾",
  system: "◐",
};

function getStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(THEME_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(THEME_CHANGE_EVENT, onChange);
  };
}

function getServerSnapshot(): ThemePreference {
  return DEFAULT_THEME_PREFERENCE;
}

export function ThemeToggle({ groupLabel, labels, userId = null }: ThemeToggleProps) {
  const hydrated = useHydrated();
  const getSnapshot = useCallback(() => readThemePreference(getStorage(), userId), [userId]);
  const preference = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = (): void => {
      applyTheme(document.documentElement, resolveTheme(preference, media.matches));
    };
    sync();
    if (preference !== "system") return undefined;
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [preference]);

  function choose(next: ThemePreference): void {
    writeThemePreference(getStorage(), userId, next);
    window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
  }

  return (
    <div
      role="group"
      aria-label={groupLabel}
      data-testid="theme-toggle"
      data-ready={hydrated ? "true" : "false"}
      className="inline-flex rounded-lg border border-line bg-surface p-0.5 text-sm"
    >
      {THEME_PREFERENCES.map((option) => (
        <button
          key={option}
          type="button"
          data-testid={`theme-${option}`}
          aria-pressed={preference === option}
          aria-label={labels[option]}
          title={labels[option]}
          onClick={() => choose(option)}
          className={
            preference === option
              ? "h-8 w-8 rounded-md bg-accent text-accent-ink"
              : "h-8 w-8 rounded-md text-muted hover:text-ink"
          }
        >
          <span aria-hidden="true">{GLYPHS[option]}</span>
        </button>
      ))}
    </div>
  );
}