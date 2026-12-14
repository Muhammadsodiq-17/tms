import { expect, type Page } from "@playwright/test";

export interface ApiResult {
  status: number;
  body: unknown;
}

/**
 * Calls the API from inside the page: same origin, the browser's session cookie and an Origin header,
 * which is how the app's own screens call it (writes check the origin). Open any app page first.
 */
export async function apiJson(
  page: Page,
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
  path: string,
  payload?: unknown,
): Promise<ApiResult> {
  return page.evaluate(
    async (call) => {
      const hasBody = call.payload !== undefined;
      const response = await fetch(call.path, {
        method: call.method,
        headers: hasBody ? { "content-type": "application/json" } : undefined,
        body: hasBody ? JSON.stringify(call.payload) : undefined,
      });
      const text = await response.text();
      let body: unknown = null;
      try {
        body = text === "" ? null : (JSON.parse(text) as unknown);
      } catch {
        body = text.slice(0, 2000);
      }
      return { status: response.status, body };
    },
    { method, path, payload },
  );
}

export function errorCode(result: ApiResult): string | null {
  if (typeof result.body !== "object" || result.body === null) return null;
  const error = (result.body as { error?: unknown }).error;
  if (typeof error !== "object" || error === null) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}

export function describeResult(result: ApiResult): string {
  return `HTTP ${result.status} ${JSON.stringify(result.body).slice(0, 300)}`;
}

export function expectSuccess(result: ApiResult, label: string): void {
  expect(result.status >= 200 && result.status < 300, `${label}: ${describeResult(result)}`).toBe(true);
}