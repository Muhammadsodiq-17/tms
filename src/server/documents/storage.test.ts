import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildStorageKey, createLocalStorage, createMemoryStorage, createStorageFromEnv, isValidStorageKey } from "./storage";

const UUID = "123e4567-e89b-42d3-a456-426614174000";
const UUID_2 = "123e4567-e89b-42d3-a456-426614174001";
const bytes = new TextEncoder().encode("%PDF-1.4 test");
const temporary: string[] = [];

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "tms-storage-"));
  temporary.push(dir);
  return dir;
}

describe("storage keys", () => {
  it("accept only the generated shape", () => {
    expect(isValidStorageKey(buildStorageKey("company_1", 2026, UUID, "pdf"))).toBe(true);
    for (const bad of [
      `../company/2026/${UUID}.pdf`,
      `company/2026/${UUID}.exe`,
      `company/2026/../${UUID}.pdf`,
      `/company/2026/${UUID}.pdf`,
      `company\\2026\\${UUID}.pdf`,
      "company/2026/name.pdf",
      `co mpany/2026/${UUID}.pdf`,
      "",
    ]) {
      expect(isValidStorageKey(bad), bad).toBe(false);
    }
    expect(() => buildStorageKey("../x", 2026, UUID, "pdf")).toThrow();
  });
});

describe("local storage", () => {
  it("writes, reads and deletes under the root", async () => {
    const root = await tempDir();
    const storage = createLocalStorage(root);
    const key = buildStorageKey("company_1", 2026, UUID, "pdf");
    await storage.put(key, bytes);
    expect(await storage.get(key)).toEqual(bytes);
    expect(await readdir(path.join(root, "company_1", "2026"))).toEqual([`${UUID}.pdf`]);
    await storage.delete(key);
    expect(await storage.get(key)).toBeNull();
    await storage.delete(key);
  });

  it("never overwrites an existing file", async () => {
    const storage = createLocalStorage(await tempDir());
    const key = buildStorageKey("company_1", 2026, UUID, "pdf");
    await storage.put(key, bytes);
    await expect(storage.put(key, new Uint8Array([1, 2, 3]))).rejects.toThrow();
    expect(await storage.get(key)).toEqual(bytes);
  });

  it("returns null for a missing file and refuses keys that escape", async () => {
    const storage = createLocalStorage(await tempDir());
    expect(await storage.get(buildStorageKey("company_1", 2026, UUID_2, "png"))).toBeNull();
    await expect(storage.put(`../x/2026/${UUID}.pdf`, bytes)).rejects.toThrow();
    await expect(storage.get(`../../etc/passwd`)).rejects.toThrow();
  });
});

describe("memory storage and env choice", () => {
  it("keeps files in memory and hands out copies", async () => {
    const storage = createMemoryStorage();
    const key = buildStorageKey("company_1", 2026, UUID, "jpg");
    await storage.put(key, bytes);
    const first = await storage.get(key);
    first?.fill(0);
    expect(await storage.get(key)).toEqual(bytes);
    expect(storage.keys()).toEqual([key]);
    await storage.delete(key);
    expect(storage.keys()).toEqual([]);
  });

  it("picks the driver from STORAGE_DRIVER and rejects unknown ones", () => {
    expect(createStorageFromEnv({ STORAGE_DRIVER: "memory" }).name).toBe("memory");
    expect(createStorageFromEnv({ STORAGE_DRIVER: "local", STORAGE_LOCAL_DIR: os.tmpdir() }).name).toBe("local");
    expect(createStorageFromEnv({}).name).toBe("local");
    expect(() => createStorageFromEnv({ STORAGE_DRIVER: "s3" })).toThrow('Unknown STORAGE_DRIVER "s3"');
  });
});
