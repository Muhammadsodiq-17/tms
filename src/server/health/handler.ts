/**
 * Readiness probe. It is public by design (Docker and uptime monitors call it without a session),
 * so it reports only "ok" or "fail" per dependency: no error text, host names, versions or counts.
 */

export const HEALTH_TIMEOUT_MS = 2_000;

export type CheckResult = "ok" | "fail";

export interface HealthReport {
  status: "ok" | "degraded";
  checks: { database: CheckResult; redis: CheckResult };
}

export interface HealthDeps {
  pingDatabase: () => Promise<unknown>;
  pingRedis: () => Promise<unknown>;
  timeoutMs?: number;
}

function timeoutAfter(ms: number): { promise: Promise<never>; cancel: () => void } {
  let id: ReturnType<typeof setTimeout> | undefined;
  const promise = new Promise<never>((_resolve, reject) => {
    id = setTimeout(() => reject(new Error("timeout")), ms);
  });
  return { promise, cancel: () => clearTimeout(id) };
}

/** Any rejection, synchronous throw or hang past the timeout counts as "fail". The error is dropped. */
async function probe(run: () => Promise<unknown>, timeoutMs: number): Promise<CheckResult> {
  const timeout = timeoutAfter(timeoutMs);
  try {
    await Promise.race([run(), timeout.promise]);
    return "ok";
  } catch {
    return "fail";
  } finally {
    timeout.cancel();
  }
}

export async function checkHealth(deps: HealthDeps): Promise<HealthReport> {
  const timeoutMs = deps.timeoutMs ?? HEALTH_TIMEOUT_MS;
  const [database, redis] = await Promise.all([
    probe(deps.pingDatabase, timeoutMs),
    probe(deps.pingRedis, timeoutMs),
  ]);
  return {
    status: database === "ok" && redis === "ok" ? "ok" : "degraded",
    checks: { database, redis },
  };
}

export async function handleHealth(deps: HealthDeps): Promise<Response> {
  const report = await checkHealth(deps);
  return new Response(JSON.stringify(report), {
    status: report.status === "ok" ? 200 : 503,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}