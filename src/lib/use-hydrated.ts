import { useSyncExternalStore } from "react";

function subscribe(): () => void {
  return () => undefined;
}

/** False during server render and the first client render, true after hydration. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}