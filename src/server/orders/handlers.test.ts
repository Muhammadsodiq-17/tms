import { describe, expect, it } from "vitest";
import { TENANT_ROLES, isDefaultAllowed } from "@/server/permissions/defaults";
import { json } from "../../../tests/helpers/domain";
import { day, iso, createOrdersWorld, type OrderJson, type OrdersWorld, type Setup } from "../../../tests/helpers/orders";

interface ListJson {
  items: OrderJson[];
  total: number;
}
interface DetailJson {
  order: OrderJson;
  events: Array<{ type: string; fromStatus: string | null; toStatus: string | null; note: string | null; actorName: string | null }>;
  nextStatuses: string[];
}
const errorCode = async (response: Response): Promise<string> => (await json<{ error: { code: string } }>(response)).error.code;

async function setup() {
  const ow = await createOrdersWorld();
  const a = await ow.setup("A", "+998900000001");
  const b = await ow.setup("B", "+998900000002");
  return { ow, a, b };
}
const setStatus = (ow: OrdersWorld, s: Setup, id: string, status: string, body: Record<string, unknown> = {}, cookie = s.cookie) =>
  ow.call("PATCH", `/api/orders/${id}/status`, { cookie, body: { status, ...body } });
const assignPair = (ow: OrdersWorld, s: Setup, id: string) =>
  ow.call("POST", `/api/orders/${id}/assign`, { cookie: s.cookie, body: { vehicleId: s.truckId, driverId: s.driverId } });

describe("create, read and update", () => {
  it("creates a LOCAL order in the session company, with a number and a CREATED event", async () => {
    const { ow, a } = await setup();
    const order = await ow.create(a);
    expect(order).toMatchObject({ number: "2026-000001", status: "NEW", type: "LOCAL", priceMinor: "150000000", currency: "UZS", originCountry: "UZ", destinationCountry: "UZ", clientName: "A Client" });
    const detail = await json<DetailJson>(await ow.call("GET", `/api/orders/${order.id}`, { cookie: a.cookie }));
    expect(detail.events.map((e) => `${e.type}:${e.toStatus}`)).toEqual(["CREATED:NEW"]);
    expect(detail.nextStatuses).toEqual(["CANCELLED"]);
  });

  it("creates an INTERNATIONAL order with its border, customs and CMR data", async () => {
    const { ow, a } = await setup();
    const body = ow.localBody(a, { type: "INTERNATIONAL", destinationCountry: "KZ", destinationCity: "Almaty", borderCrossing: "Gisht Kuprik", cmrNumber: "CMR-9", customsNotes: "Plomba 123" });
    const response = await ow.call("POST", "/api/orders", { cookie: a.cookie, body });
    expect(response.status).toBe(201);
    expect((await json<{ order: OrderJson }>(response)).order).toMatchObject({ type: "INTERNATIONAL", destinationCountry: "KZ" });
    const missing = await ow.call("POST", "/api/orders", { cookie: a.cookie, body: { ...body, cmrNumber: "" } });
    expect(missing.status).toBe(400);
    expect((await json<{ error: { issues: Array<{ path: string; message: string }> } }>(missing)).error.issues).toEqual([{ path: "cmrNumber", message: "REQUIRED" }]);
  });

  it("rejects unknown clients and categories, archived ones, other companies' ids and smuggled keys", async () => {
    const { ow, a, b } = await setup();
    const post = (overrides: Record<string, unknown>) => ow.call("POST", "/api/orders", { cookie: a.cookie, body: ow.localBody(a, overrides) });
    expect(await errorCode(await post({ clientId: "client_missing" }))).toBe("CLIENT_NOT_FOUND");
    expect(await errorCode(await post({ clientId: b.clientId }))).toBe("CLIENT_NOT_FOUND");
    expect(await errorCode(await post({ cargoCategoryId: b.ids.categoryId("GENERAL") }))).toBe("CATEGORY_NOT_FOUND");
    ow.cw.dw.addClient(a.companyId, "Old", { isActive: false });
    const archived = ow.cw.dw.addClient(a.companyId, "Archived", { isActive: false });
    expect(await errorCode(await post({ clientId: archived.id }))).toBe("CLIENT_INACTIVE");
    for (const extra of [{ companyId: b.companyId }, { status: "PAID" }, { vehicleId: a.truckId }]) expect((await post(extra)).status).toBe(400);
    expect(ow.allOrders(a.companyId)).toHaveLength(0);
  });

  it("updates a NEW order, keeps untouched fields, and re-checks the cross-field rules", async () => {
    const { ow, a } = await setup();
    const order = await ow.create(a);
    const ok = await ow.call("PATCH", `/api/orders/${order.id}`, { cookie: a.cookie, body: { notes: "Muzlatgich", weightKg: 5000 } });
    expect(ok.status).toBe(200);
    const bad = await ow.call("PATCH", `/api/orders/${order.id}`, { cookie: a.cookie, body: { plannedDeliveryAt: iso(0) } });
    expect(bad.status).toBe(400);
    expect((await json<{ error: { issues: Array<{ message: string }> } }>(bad)).error.issues[0]?.message).toBe("BEFORE_PICKUP");
    expect((await ow.call("PATCH", `/api/orders/${order.id}`, { cookie: a.cookie, body: { cmrNumber: "X" } })).status).toBe(400);
    expect((await ow.call("PATCH", `/api/orders/${order.id}`, { cookie: a.cookie, body: { type: "INTERNATIONAL" } })).status).toBe(400);
    expect((await ow.call("PATCH", `/api/orders/${order.id}`, { cookie: a.cookie, body: {} })).status).toBe(400);
  });

  it("locks scheduling fields once assigned and everything once loading starts", async () => {
    const { ow, a } = await setup();
    const order = await ow.create(a);
    await assignPair(ow, a, order.id);
    const patch = (body: Record<string, unknown>) => ow.call("PATCH", `/api/orders/${order.id}`, { cookie: a.cookie, body });
    expect(await errorCode(await patch({ plannedPickupAt: iso(1, 9) }))).toBe("FIELD_LOCKED");
    expect(await errorCode(await patch({ cargoCategoryId: a.ids.categoryId("OTHER") }))).toBe("FIELD_LOCKED");
    expect((await patch({ notes: "ok", priceMinor: "200000000" })).status).toBe(200);
    await setStatus(ow, a, order.id, "LOADING");
    expect(await errorCode(await patch({ notes: "late" }))).toBe("ORDER_LOCKED");
  });
});

describe("status changes", () => {
  it("walks NEW to DELIVERED, writes an OrderEvent for every step and stamps the actual times", async () => {
    const { ow, a } = await setup();
    const order = await ow.create(a);
    await assignPair(ow, a, order.id);
    ow.clock.value = day(1, 9).getTime();
    expect((await setStatus(ow, a, order.id, "LOADING")).status).toBe(200);
    ow.clock.value = day(1, 11).getTime();
    expect((await json<{ order: OrderJson }>(await setStatus(ow, a, order.id, "IN_TRANSIT"))).order.actualPickupAt).toBe(iso(1, 11));
    ow.clock.value = day(2, 7).getTime();
    expect((await json<{ order: OrderJson }>(await setStatus(ow, a, order.id, "DELIVERED"))).order).toMatchObject({ status: "DELIVERED", actualDeliveryAt: iso(2, 7) });
    expect(ow.events(order.id).filter((e) => e.type === "STATUS_CHANGE").map((e) => `${e.fromStatus}>${e.toStatus}`)).toEqual(["NEW>ASSIGNED", "ASSIGNED>LOADING", "LOADING>IN_TRANSIT", "IN_TRANSIT>DELIVERED"]);
    expect(ow.events(order.id).every((e) => e.actorId === a.ownerId)).toBe(true);
  });

  it("rejects skipping and going back with INVALID_TRANSITION, and writes nothing", async () => {
    const { ow, a } = await setup();
    const order = await ow.create(a);
    expect(await errorCode(await setStatus(ow, a, order.id, "LOADING"))).toBe("INVALID_TRANSITION");
    expect(await errorCode(await setStatus(ow, a, order.id, "DELIVERED"))).toBe("INVALID_TRANSITION");
    expect(ow.events(order.id)).toHaveLength(1);
    await assignPair(ow, a, order.id);
    expect(await errorCode(await setStatus(ow, a, order.id, "NEW"))).toBe("INVALID_TRANSITION");
  });

  it("sends ASSIGNED through the assign route and INVOICED and PAID to finance", async () => {
    const { ow, a } = await setup();
    const order = await ow.create(a);
    expect(await errorCode(await setStatus(ow, a, order.id, "ASSIGNED"))).toBe("ASSIGN_REQUIRED");
    const delivered = ow.insert(a, { status: "DELIVERED" });
    expect(await errorCode(await setStatus(ow, a, delivered, "INVOICED"))).toBe("STATUS_MANAGED_BY_FINANCE");
    expect(await errorCode(await setStatus(ow, a, delivered, "PAID"))).toBe("STATUS_MANAGED_BY_FINANCE");
  });

  it("cancels from every state before DELIVERED with a reason, and never later", async () => {
    const { ow, a } = await setup();
    for (const status of ["NEW", "ASSIGNED", "LOADING", "IN_TRANSIT"] as const) {
      const id = ow.insert(a, { status });
      const response = await setStatus(ow, a, id, "CANCELLED", { reason: "Mijoz rad etdi" });
      expect(response.status, status).toBe(200);
      expect((await json<{ order: OrderJson }>(response)).order).toMatchObject({ status: "CANCELLED", cancelReason: "Mijoz rad etdi" });
      expect(ow.events(id).at(-1)).toMatchObject({ type: "STATUS_CHANGE", fromStatus: status, toStatus: "CANCELLED", note: "Mijoz rad etdi" });
    }
    for (const status of ["DELIVERED", "INVOICED", "PAID", "CANCELLED"] as const) {
      expect(await errorCode(await setStatus(ow, a, ow.insert(a, { status }), "CANCELLED"))).toBe("INVALID_TRANSITION");
    }
  });

  it("frees the vehicle and driver of a cancelled order", async () => {
    const { ow, a } = await setup();
    const first = await ow.create(a);
    const second = await ow.create(a);
    await assignPair(ow, a, first.id);
    expect((await assignPair(ow, a, second.id)).status).toBe(409);
    await setStatus(ow, a, first.id, "CANCELLED");
    expect((await assignPair(ow, a, second.id)).status).toBe(200);
  });
});

describe("list, search and overdue", () => {
  it("filters by tab, status, client, text and window, and pages the results", async () => {
    const { ow, a } = await setup();
    await ow.create(a, { originCity: "Namangan" });
    await ow.create(a, { type: "INTERNATIONAL", destinationCountry: "KZ", borderCrossing: "Gisht Kuprik", cmrNumber: "CMR-77" });
    const third = await ow.create(a, { plannedPickupAt: iso(10, 8), plannedDeliveryAt: iso(11, 8) });
    await assignPair(ow, a, third.id);
    const list = async (query: string) => json<ListJson>(await ow.call("GET", `/api/orders${query}`, { cookie: a.cookie }));
    expect((await list("")).total).toBe(3);
    expect((await list("?type=LOCAL")).total).toBe(2);
    expect((await list("?type=INTERNATIONAL")).items.map((o) => o.type)).toEqual(["INTERNATIONAL"]);
    expect((await list("?status=ASSIGNED")).items.map((o) => o.id)).toEqual([third.id]);
    expect((await list("?q=cmr-77")).total).toBe(1);
    expect((await list("?q=namangan")).total).toBe(1);
    expect((await list("?q=a%20client")).total).toBe(3);
    expect((await list(`?from=${iso(9)}&to=${iso(12)}`)).items.map((o) => o.id)).toEqual([third.id]);
    expect((await list("?limit=2&offset=2")).items).toHaveLength(1);
    expect((await ow.call("GET", "/api/orders?status=WEIRD", { cookie: a.cookie })).status).toBe(400);
  });

  it("detects overdue orders and filters them", async () => {
    const { ow, a } = await setup();
    const late = await ow.create(a);
    const fine = await ow.create(a, { plannedPickupAt: iso(8, 8), plannedDeliveryAt: iso(9, 8) });
    ow.clock.value = day(1, 9).getTime();
    const all = await json<ListJson>(await ow.call("GET", "/api/orders", { cookie: a.cookie }));
    expect(all.items.find((o) => o.id === late.id)?.overdue).toBe("pickup");
    expect(all.items.find((o) => o.id === fine.id)?.overdue).toBeNull();
    ow.clock.value = day(2, 9).getTime();
    const overdue = await json<ListJson>(await ow.call("GET", "/api/orders?overdue=1", { cookie: a.cookie }));
    expect(overdue.items.map((o) => `${o.id}:${o.overdue}`)).toEqual([`${late.id}:delivery`]);
  });
});

describe("drivers", () => {
  async function withDrivers() {
    const { ow, a, b } = await setup();
    const login = await ow.login(a.companyId, "DRIVER", "+998900000020");
    const mine = ow.cw.dw.addDriver(a.companyId, "My Driver", "+998901110020", { userId: login.userId, licenseExpiresAt: day(300) });
    const myOrder = await ow.create(a);
    await ow.call("POST", `/api/orders/${myOrder.id}/assign`, { cookie: a.cookie, body: { vehicleId: a.truckId, driverId: mine.id } });
    const otherOrder = await ow.create(a, { plannedPickupAt: iso(3, 8), plannedDeliveryAt: iso(4, 8) });
    await assignPair(ow, a, otherOrder.id);
    const unassigned = await ow.create(a);
    return { ow, a, b, cookie: login.cookie, userId: login.userId, myOrder, otherOrder, unassigned };
  }

  it("sees only their own orders, never someone else's or unassigned ones", async () => {
    const { ow, cookie, myOrder, otherOrder, unassigned } = await withDrivers();
    expect((await json<ListJson>(await ow.call("GET", "/api/orders", { cookie }))).items.map((o) => o.id)).toEqual([myOrder.id]);
    expect((await ow.call("GET", `/api/orders/${myOrder.id}`, { cookie })).status).toBe(200);
    for (const id of [otherOrder.id, unassigned.id]) expect((await ow.call("GET", `/api/orders/${id}`, { cookie })).status).toBe(404);
    expect((await ow.call("GET", "/api/orders?driverId=" + otherOrder.driverId, { cookie })).status).toBe(200);
    expect((await json<ListJson>(await ow.call("GET", `/api/orders?driverId=${otherOrder.driverId}`, { cookie }))).items.map((o) => o.id)).toEqual([myOrder.id]);
  });

  it("may only move their own order to LOADING, IN_TRANSIT and DELIVERED, in order", async () => {
    const { ow, a, cookie, userId, myOrder } = await withDrivers();
    const move = (status: string, id = myOrder.id) => setStatus(ow, a, id, status, {}, cookie);
    expect(await errorCode(await move("DELIVERED"))).toBe("INVALID_TRANSITION");
    expect((await move("LOADING")).status).toBe(200);
    expect((await move("IN_TRANSIT")).status).toBe(200);
    expect((await move("DELIVERED")).status).toBe(200);
    expect(ow.events(myOrder.id).filter((e) => e.type === "STATUS_CHANGE").slice(-3).every((e) => e.actorId === userId)).toBe(true);
  });

  it("is refused every other status, cancelling and other people's orders", async () => {
    const { ow, a, cookie, myOrder, otherOrder, unassigned } = await withDrivers();
    for (const status of ["CANCELLED", "ASSIGNED", "INVOICED", "PAID", "NEW"]) {
      const response = await setStatus(ow, a, myOrder.id, status, {}, cookie);
      expect(response.status, status).toBe(403);
      expect(await errorCode(response)).toBe("DRIVER_STATUS_FORBIDDEN");
    }
    for (const id of [otherOrder.id, unassigned.id]) expect((await setStatus(ow, a, id, "LOADING", {}, cookie)).status).toBe(404);
    expect(ow.allOrders(a.companyId).find((o) => o.id === myOrder.id)?.status).toBe("ASSIGNED");
  });

  it("cannot create, edit, assign or look up availability, and shows only the next steps they may take", async () => {
    const { ow, a, cookie, myOrder } = await withDrivers();
    expect((await ow.call("POST", "/api/orders", { cookie, body: ow.localBody(a) })).status).toBe(403);
    expect((await ow.call("PATCH", `/api/orders/${myOrder.id}`, { cookie, body: { notes: "x" } })).status).toBe(403);
    expect((await ow.call("POST", `/api/orders/${myOrder.id}/assign`, { cookie, body: { vehicleId: a.truckId, driverId: a.driverId } })).status).toBe(403);
    expect((await ow.call("GET", "/api/orders/availability", { cookie })).status).toBe(403);
    expect((await json<DetailJson>(await ow.call("GET", `/api/orders/${myOrder.id}`, { cookie }))).nextStatuses).toEqual(["LOADING"]);
  });

  it("sees nothing when the user has no driver profile", async () => {
    const { ow, a } = await setup();
    await ow.create(a);
    const stray = await ow.login(a.companyId, "DRIVER", "+998900000030");
    expect((await json<ListJson>(await ow.call("GET", "/api/orders", { cookie: stray.cookie }))).total).toBe(0);
    expect((await setStatus(ow, a, ow.insert(a, { status: "ASSIGNED" }), "LOADING", {}, stray.cookie)).status).toBe(404);
  });

  it("loses access when the owner removes ORDERS VIEW from drivers", async () => {
    const { ow, a, cookie } = await withDrivers();
    const cell = ow.cw.dw.world.permissionCells.get(a.companyId)?.find((c) => c.role === "DRIVER" && c.area === "ORDERS" && c.action === "VIEW");
    if (cell === undefined) throw new Error("cell");
    cell.allowed = false;
    await ow.cw.dw.world.deps.engine.invalidate(a.companyId);
    expect((await ow.call("GET", "/api/orders", { cookie })).status).toBe(403);
  });
});

describe("permission matrix per role", () => {
  it.each(TENANT_ROLES)("%s gets what ORDERS and SCHEDULE allow", async (role) => {
    const { ow, a } = await setup();
    const order = await ow.create(a);
    const index = TENANT_ROLES.indexOf(role);
    const cookie = role === "OWNER" ? a.cookie : (await ow.login(a.companyId, role, `+99890400000${index}`)).cookie;
    const staff = role !== "DRIVER";
    const edit = staff && isDefaultAllowed(role, "ORDERS", "EDIT");
    const view = isDefaultAllowed(role, "ORDERS", "VIEW");
    expect((await ow.call("GET", "/api/orders", { cookie })).status, "list").toBe(view ? 200 : 403);
    expect((await ow.call("POST", "/api/orders", { cookie, body: ow.localBody(a) })).status, "create").toBe(edit ? 201 : 403);
    expect((await ow.call("PATCH", `/api/orders/${order.id}`, { cookie, body: { notes: "x" } })).status, "update").toBe(edit ? 200 : 403);
    expect((await ow.call("GET", "/api/orders/availability", { cookie })).status, "availability").toBe(edit ? 200 : 403);
    expect((await ow.call("GET", "/api/orders/import/template", { cookie })).status, "template").toBe(edit ? 200 : 403);
    expect((await ow.call("GET", "/api/schedule", { cookie })).status, "schedule").toBe(isDefaultAllowed(role, "SCHEDULE", "VIEW") ? 200 : 403);
    const moved = (await setStatus(ow, a, order.id, "CANCELLED", {}, cookie)).status;
    expect(moved, "cancel").toBe(role === "DRIVER" ? (view ? 404 : 403) : edit ? 200 : 403);
  });

  it("answers 401 to anonymous callers on every route", async () => {
    const { ow, a } = await setup();
    const order = await ow.create(a);
    const calls = [
      ow.call("GET", "/api/orders"), ow.call("POST", "/api/orders", { body: ow.localBody(a) }), ow.call("GET", `/api/orders/${order.id}`),
      ow.call("PATCH", `/api/orders/${order.id}`, { body: { notes: "x" } }), ow.call("PATCH", `/api/orders/${order.id}/status`, { body: { status: "CANCELLED" } }),
      ow.call("GET", "/api/orders/availability"), ow.call("GET", "/api/orders/import/template"), ow.call("GET", "/api/schedule"),
    ];
    expect((await Promise.all(calls)).map((r) => r.status)).toEqual(Array(8).fill(401));
  });

  it("rejects a foreign origin on writes", async () => {
    const { ow, a } = await setup();
    const response = await ow.call("POST", "/api/orders", { cookie: a.cookie, body: ow.localBody(a), origin: "https://evil.example" });
    expect(response.status).toBe(403);
  });
});

describe("tenant isolation", () => {
  it("company A cannot read or write company B's orders", async () => {
    const { ow, a, b } = await setup();
    const aOrder = await ow.create(a);
    const bOrder = await ow.create(b);
    for (const [method, path, body] of [
      ["GET", `/api/orders/${aOrder.id}`, undefined],
      ["PATCH", `/api/orders/${aOrder.id}`, { notes: "hijack" }],
      ["PATCH", `/api/orders/${aOrder.id}/status`, { status: "CANCELLED" }],
    ] as const) {
      expect((await ow.call(method, path, { cookie: b.cookie, body })).status, `${method} ${path}`).toBe(404);
    }
    expect((await json<ListJson>(await ow.call("GET", "/api/orders", { cookie: b.cookie }))).items.map((o) => o.id)).toEqual([bOrder.id]);
    expect((await json<ListJson>(await ow.call("GET", `/api/orders?q=${aOrder.number}`, { cookie: b.cookie }))).items.map((o) => o.id)).toEqual([bOrder.id]);
    expect(ow.allOrders(a.companyId).find((o) => o.id === aOrder.id)).toMatchObject({ status: "NEW" });
  });

  it("never takes the company from the body or query", async () => {
    const { ow, a, b } = await setup();
    expect((await ow.call("POST", "/api/orders", { cookie: a.cookie, body: ow.localBody(a, { companyId: b.companyId }) })).status).toBe(400);
    await ow.create(a);
    expect((await json<ListJson>(await ow.call("GET", `/api/orders?companyId=${a.companyId}`, { cookie: b.cookie }))).total).toBe(0);
  });
});