import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Where uploaded document bytes live. Callers pass server-generated keys only; the file name a
 * user sends never becomes part of a key. A cloud implementation can be added behind the same
 * interface later without touching the service.
 */
export interface DocumentStorage {
  readonly name: "local" | "memory";
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  delete(key: string): Promise<void>;
}

/** `<companyId>/<year>/<uuid>.<ext>`: the only key shape this module accepts. */
const KEY_PATTERN = /^[A-Za-z0-9_-]{1,64}\/[0-9]{4}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:pdf|jpg|png)$/;

export function isValidStorageKey(key: string): boolean {
  return KEY_PATTERN.test(key);
}

export function buildStorageKey(companyId: string, year: number, uuid: string, ext: "pdf" | "jpg" | "png"): string {
  const key = `${companyId}/${String(year).padStart(4, "0")}/${uuid}.${ext}`;
  if (!isValidStorageKey(key)) throw new Error("invalid storage key parts");
  return key;
}

function assertKey(key: string): void {
  if (!isValidStorageKey(key)) throw new Error("invalid storage key");
}

export function createMemoryStorage(): DocumentStorage & { readonly keys: () => string[] } {
  const files = new Map<string, Uint8Array>();
  return {
    name: "memory",
    async put(key, bytes) {
      assertKey(key);
      if (files.has(key)) throw new Error("storage key already exists");
      files.set(key, new Uint8Array(bytes));
    },
    async get(key) {
      assertKey(key);
      const found = files.get(key);
      return found === undefined ? null : new Uint8Array(found);
    },
    async delete(key) {
      assertKey(key);
      files.delete(key);
    },
    keys: () => [...files.keys()],
  };
}

export function createLocalStorage(rootDir: string): DocumentStorage {
  if (rootDir.trim() === "") throw new Error("local storage needs a directory");
  const root = path.resolve(rootDir);

  /** The key shape already forbids dots and separators tricks; the prefix check is a second wall. */
  const locate = (key: string): string => {
    assertKey(key);
    const full = path.resolve(root, ...key.split("/"));
    if (!full.startsWith(root + path.sep)) throw new Error("storage key escapes the root");
    return full;
  };

  return {
    name: "local",
    async put(key, bytes) {
      const full = locate(key);
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, bytes, { flag: "wx", mode: 0o600 });
    },
    async get(key) {
      const full = locate(key);
      try {
        return new Uint8Array(await readFile(full));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
    async delete(key) {
      await rm(locate(key), { force: true });
    },
  };
}

export interface StorageEnv {
  STORAGE_DRIVER?: string | undefined;
  STORAGE_LOCAL_DIR?: string | undefined;
}

/** STORAGE_DRIVER = "local" (default) or "memory" (tests only, data is lost on restart). */
export function createStorageFromEnv(env: StorageEnv): DocumentStorage {
  const driver = env.STORAGE_DRIVER === undefined || env.STORAGE_DRIVER === "" ? "local" : env.STORAGE_DRIVER;
  if (driver === "memory") return createMemoryStorage();
  if (driver === "local") {
    const dir = env.STORAGE_LOCAL_DIR === undefined || env.STORAGE_LOCAL_DIR.trim() === "" ? ".data/uploads" : env.STORAGE_LOCAL_DIR;
    return createLocalStorage(dir);
  }
  throw new Error(`Unknown STORAGE_DRIVER "${driver}"`);
}
