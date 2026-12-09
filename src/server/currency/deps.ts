import { prisma } from "@/lib/prisma";
import { getDeps } from "@/server/deps";
import type { CurrencyDeps } from "./ports";
import { createPrismaCurrencyRepo } from "./prisma-repos";

let cached: CurrencyDeps | undefined;

/** Built from the app-level deps because the view currency preference needs their key-value store. */
export function getCurrencyDeps(): CurrencyDeps {
  if (cached !== undefined) return cached;
  const base = getDeps();
  cached = {
    sessions: base.sessions,
    users: base.users,
    engine: base.engine,
    now: base.now,
    kv: base.kv,
    get appUrl() {
      return base.appUrl;
    },
    repo: createPrismaCurrencyRepo(prisma),
  };
  return cached;
}