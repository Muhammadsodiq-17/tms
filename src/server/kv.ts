import type Redis from "ioredis";

export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  del(...keys: string[]): Promise<void>;
  /** Fixed window counter: the TTL is set when the key is created and is never extended. */
  incr(key: string, ttlSeconds: number): Promise<number>;
  /** Seconds left; -2 when the key does not exist, -1 when it has no expiry. */
  ttl(key: string): Promise<number>;
}

interface Entry {
  value: string;
  expiresAt: number | null;
}

export function createMemoryKv(now: () => number = () => Date.now()): KeyValueStore {
  const store = new Map<string, Entry>();

  function live(key: string): Entry | undefined {
    const entry = store.get(key);
    if (entry === undefined) return undefined;
    if (entry.expiresAt !== null && entry.expiresAt <= now()) {
      store.delete(key);
      return undefined;
    }
    return entry;
  }

  return {
    async get(key) {
      return live(key)?.value ?? null;
    },
    async set(key, value, ttlSeconds) {
      store.set(key, { value, expiresAt: ttlSeconds === undefined ? null : now() + ttlSeconds * 1000 });
    },
    async del(...keys) {
      for (const key of keys) store.delete(key);
    },
    async incr(key, ttlSeconds) {
      const entry = live(key);
      if (entry === undefined) {
        store.set(key, { value: "1", expiresAt: now() + ttlSeconds * 1000 });
        return 1;
      }
      const next = Number(entry.value) + 1;
      entry.value = String(next);
      return next;
    },
    async ttl(key) {
      const entry = live(key);
      if (entry === undefined) return -2;
      if (entry.expiresAt === null) return -1;
      return Math.max(1, Math.ceil((entry.expiresAt - now()) / 1000));
    },
  };
}

// Atomic: the expiry is set in the same step that creates the counter, so a crash can never leave a key without TTL.
const INCR_WITH_TTL = "local n = redis.call('INCR', KEYS[1]) if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end return n";

export function createRedisKv(getClient: () => Redis): KeyValueStore {
  return {
    get: (key) => getClient().get(key),
    async set(key, value, ttlSeconds) {
      if (ttlSeconds === undefined) {
        await getClient().set(key, value);
      } else {
        await getClient().set(key, value, "EX", ttlSeconds);
      }
    },
    async del(...keys) {
      if (keys.length > 0) await getClient().del(...keys);
    },
    async incr(key, ttlSeconds) {
      return Number(await getClient().eval(INCR_WITH_TTL, 1, key, String(ttlSeconds)));
    },
    ttl: (key) => getClient().ttl(key),
  };
}