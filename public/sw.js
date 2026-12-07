/* eslint-disable no-undef */
const CACHE = "driver-shell-v1";
const DB_NAME = "driver-queue";
const STORE_NAME = "requests";
const QUEUED_PATHS = ["/api/driver/status", "/api/driver/pod"];

function idbStore() {
  const open = () =>
    new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE_NAME, { keyPath: "id", autoIncrement: true });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  const run = async (mode, action) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, mode);
      const request = action(transaction.objectStore(STORE_NAME));
      transaction.oncomplete = () => {
        db.close();
        resolve(request.result);
      };
      transaction.onerror = () => {
        db.close();
        reject(transaction.error);
      };
    });
  };
  return {
    add: (item) => run("readwrite", (store) => store.add(item)),
    all: () => run("readonly", (store) => store.getAll()),
    remove: (id) => run("readwrite", (store) => store.delete(id)),
  };
}

const queue = self.__store || idbStore();
const retryable = (status) => status === 401 || status === 408 || status === 429 || status >= 500;

const send = (item) =>
  fetch(item.url, {
    method: "POST",
    headers: { "content-type": item.contentType },
    body: item.body,
    credentials: "same-origin",
  });

async function notify(message) {
  const windows = await self.clients.matchAll({ type: "window" });
  for (const client of windows) client.postMessage(message);
}

async function drain() {
  let rejected = 0;
  for (;;) {
    const [item] = await queue.all();
    if (!item) break;
    let response;
    try {
      response = await send(item);
    } catch {
      break;
    }
    if (retryable(response.status)) break;
    await queue.remove(item.id);
    if (!response.ok) rejected += 1;
  }
  await notify({ type: "queue", pending: (await queue.all()).length, rejected });
}

let draining = null;
function flush() {
  if (!draining) {
    draining = drain().finally(() => {
      draining = null;
    });
  }
  return draining;
}

async function handleSend(request) {
  const item = {
    url: request.url,
    contentType: request.headers.get("content-type") || "",
    body: await request.arrayBuffer(),
  };
  // Order matters: while something is waiting, new actions go behind it.
  if ((await queue.all()).length === 0) {
    try {
      const response = await send(item);
      if (response.status === 401 || !retryable(response.status)) return response;
    } catch {
      // Offline: fall through to the queue.
    }
  }
  await queue.add(item);
  return new Response(JSON.stringify({ queued: true }), {
    status: 202,
    headers: { "content-type": "application/json" },
  });
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok && !response.redirected) await cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw error;
  }
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (event.request.method === "POST" && QUEUED_PATHS.includes(url.pathname)) {
    const response = handleSend(event.request);
    event.respondWith(response);
    event.waitUntil(response.then(() => flush()));
    return;
  }
  const shell =
    (event.request.mode === "navigate" && url.pathname === "/driver") ||
    url.pathname.startsWith("/_next/static/") ||
    url.pathname === "/manifest.webmanifest" ||
    url.pathname === "/driver-icon.svg";
  if (event.request.method === "GET" && shell) event.respondWith(networkFirst(event.request));
});

self.addEventListener("sync", (event) => {
  if (event.tag === "driver-queue") event.waitUntil(flush());
});

self.addEventListener("message", (event) => {
  if (event.data === "flush") event.waitUntil(flush());
});

self.__queue = { handleSend, flush };