import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

type Handler = (event: unknown) => void;

function load() {
  const handlers = new Map<string, Handler>();
  const shown: Array<{ title: string; options: { body: string; data: { url: string } } }> = [];
  const opened: string[] = [];
  const self = {
    addEventListener: (type: string, handler: Handler) => void handlers.set(type, handler),
    registration: {
      showNotification: async (title: string, options: { body: string; data: { url: string } }) => {
        shown.push({ title, options });
      },
    },
    clients: { openWindow: async (url: string) => void opened.push(url), claim: async () => {} },
    skipWaiting: () => {},
  };
  const source = readFileSync(fileURLToPath(new URL("../../../public/push/sw.js", import.meta.url)), "utf8");
  runInNewContext(source, { self });
  const waits: Array<Promise<unknown>> = [];
  const push = async (json: () => unknown) => {
    handlers.get("push")?.({ data: { json }, waitUntil: (promise: Promise<unknown>) => waits.push(promise) });
    await Promise.all(waits.splice(0));
  };
  const click = async (url: string) => {
    handlers.get("notificationclick")?.({
      notification: { close: () => {}, data: { url } },
      waitUntil: (promise: Promise<unknown>) => waits.push(promise),
    });
    await Promise.all(waits.splice(0));
  };
  return { push, click, shown, opened };
}

describe("push service worker", () => {
  it("shows the pushed title and body", async () => {
    const sw = load();
    await sw.push(() => ({ title: "Hello", body: "World", url: "/orders" }));
    expect(sw.shown).toMatchObject([{ title: "Hello", options: { body: "World", data: { url: "/orders" } } }]);
  });

  it("falls back to a safe default for broken or hostile payloads", async () => {
    const sw = load();
    await sw.push(() => {
      throw new Error("not json");
    });
    await sw.push(() => ({ title: 5, body: null, url: "//evil.test/x" }));
    await sw.push(() => ({ url: "https://evil.test" }));
    expect(sw.shown.map((item) => item.options.data.url)).toEqual(["/", "/", "/"]);
    expect(sw.shown.every((item) => item.title === "Yoʻlnoma")).toBe(true);
  });

  it("opens the stored path on click", async () => {
    const sw = load();
    await sw.click("/map");
    expect(sw.opened).toEqual(["/map"]);
  });
});