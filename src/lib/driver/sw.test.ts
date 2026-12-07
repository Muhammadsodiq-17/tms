import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

interface Item {
  id: number;
  url: string;
  contentType: string;
  body: ArrayBuffer;
}

function load() {
  let items: Item[] = [];
  let next = 1;
  const net = { online: true, status: 200, sent: [] as string[] };
  const self = {
    __store: {
      add: async (item: Omit<Item, "id">) => void items.push({ ...item, id: next++ }),
      all: async () => [...items],
      remove: async (id: number) => void (items = items.filter((item) => item.id !== id)),
    },
    __queue: undefined as unknown as { handleSend(r: Request): Promise<Response>; flush(): Promise<void> },
    clients: { matchAll: async () => [] },
    addEventListener: () => {},
  };
  const fetch = async (url: string) => {
    if (!net.online) throw new TypeError("offline");
    net.sent.push(new URL(url).search);
    return new Response(null, { status: net.status });
  };
  const source = readFileSync(fileURLToPath(new URL("../../../public/sw.js", import.meta.url)), "utf8");
  runInNewContext(source, { self, fetch, Response, URL });
  const post = (n: number) =>
    self.__queue.handleSend(
      new Request(`http://localhost/api/driver/status?n=${n}`, { method: "POST", body: "{}" }),
    );
  return { net, post, flush: () => self.__queue.flush(), size: () => items.length };
}

describe("service worker queue", () => {
  it("queues while offline and replays in order", async () => {
    const sw = load();
    sw.net.online = false;
    expect((await sw.post(1)).status).toBe(202);
    sw.net.online = true;
    expect((await sw.post(2)).status).toBe(202);
    await sw.flush();
    expect(sw.net.sent).toEqual(["?n=1", "?n=2"]);
    expect(sw.size()).toBe(0);
  });

  it("keeps items on server errors and drops permanent rejections", async () => {
    const sw = load();
    sw.net.status = 500;
    await sw.post(1);
    await sw.flush();
    expect(sw.size()).toBe(1);
    sw.net.status = 409;
    await sw.flush();
    expect(sw.size()).toBe(0);
  });

  it("passes a direct answer through when online", async () => {
    const sw = load();
    expect((await sw.post(1)).status).toBe(200);
    expect(sw.size()).toBe(0);
  });
});