import { connect } from "node:net";

const CONNECT_TIMEOUT_MS = 1000;

/** Host and port of a connection URL; null when the value is missing or not a valid URL. */
export function hostAndPort(value: string | undefined, defaultPort: number): { host: string; port: number } | null {
  if (value === undefined || value.trim() === "") return null;
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const port = url.port === "" ? defaultPort : Number(url.port);
    if (host === "" || !Number.isInteger(port) || port < 1 || port > 65535) return null;
    return { host, port };
  } catch {
    return null;
  }
}

/** Plain TCP connect, so no client library prints connection errors. */
export function canConnect(target: { host: string; port: number } | null): Promise<boolean> {
  if (target === null) return Promise.resolve(false);
  return new Promise((resolve) => {
    const socket = connect({ host: target.host, port: target.port });
    let settled = false;
    const finish = (reachable: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(reachable);
    };
    const timer = setTimeout(() => finish(false), CONNECT_TIMEOUT_MS);
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

export async function servicesReachable(): Promise<boolean> {
  const [postgres, redis] = await Promise.all([
    canConnect(hostAndPort(process.env.DATABASE_URL, 5432)),
    canConnect(hostAndPort(process.env.REDIS_URL, 6379)),
  ]);
  return postgres && redis;
}