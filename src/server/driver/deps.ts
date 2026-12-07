import { prisma } from "@/lib/prisma";
import { createStorageFromEnv, type DocumentStorage } from "@/server/documents/storage";
import { getOrdersDeps } from "@/server/orders/deps";
import type { PodDeps } from "./pod";

let storage: DocumentStorage | undefined;

export function getPodDeps(): PodDeps {
  const base = getOrdersDeps();
  storage ??= createStorageFromEnv({
    STORAGE_DRIVER: process.env.STORAGE_DRIVER,
    STORAGE_LOCAL_DIR: process.env.STORAGE_LOCAL_DIR,
  });
  return {
    sessions: base.sessions,
    users: base.users,
    engine: base.engine,
    now: base.now,
    appUrl: base.appUrl,
    orders: base.orders,
    drivers: base.drivers,
    storage,
    podDocuments: {
      findByUpload(companyId, orderId, keySuffix) {
        return prisma.document.findFirst({
          where: { companyId, orderId, type: "POD", deletedAt: null, fileKey: { endsWith: keySuffix } },
          select: { id: true },
        });
      },
      create(companyId, input) {
        return prisma.document.create({ data: { ...input, companyId, type: "POD" }, select: { id: true } });
      },
    },
  };
}