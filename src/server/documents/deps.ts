import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { getDomainDeps } from "@/server/domain/deps";
import type { DocumentsDeps } from "./ports";
import { createDocumentFileRepo } from "./prisma-repos";
import { createStorageFromEnv } from "./storage";

let cached: DocumentsDeps | undefined;

/** Reuses the domain composition root; adds the document repo and the storage chosen by STORAGE_DRIVER. */
export function getDocumentsDeps(): DocumentsDeps {
  if (cached !== undefined) return cached;
  const domain = getDomainDeps();
  cached = {
    ...domain,
    files: createDocumentFileRepo(prisma),
    storage: createStorageFromEnv({ STORAGE_DRIVER: process.env.STORAGE_DRIVER, STORAGE_LOCAL_DIR: process.env.STORAGE_LOCAL_DIR }),
    randomUuid: randomUUID,
  };
  return cached;
}
