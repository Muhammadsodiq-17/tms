import { describe, expect, it } from "vitest";
import { TENANT_ROLES, isDefaultAllowed } from "@/server/permissions/defaults";
import { createDocumentsWorld, json, JPG_BYTES, PDF_BYTES, PNG_BYTES, type DocJson, type DocumentsWorld, type DocSetup } from "../../../tests/helpers/documents";
import { MAX_UPLOAD_BYTES } from "./file-check";

interface ListJson {
  items: DocJson[];
  total: number;
}
interface ErrorJson {
  error: { code: string; issues?: Array<{ path: string; message: string }> };
}
const errorCode = async (response: Response): Promise<string> => (await json<ErrorJson>(response)).error.code;

async function setup() {
  const world = createDocumentsWorld();
  const a = await world.setup("A", "+998900000001");
  const b = await world.setup("B", "+998900000002");
  return { world, a, b };
}

async function driverLogin(world: DocumentsWorld, s: DocSetup, phone: string) {
  const login = await world.login(s.companyId, "DRIVER", phone);
  const profile = world.dw.addDriver(s.companyId, "My Driver", `+99890222${phone.slice(-4)}`, { userId: login.userId });
  const cell = world.dw.world.permissionCells.get(s.companyId)?.find((c) => c.role === "DRIVER" && c.area === "DOCUMENTS" && c.action === "VIEW");
  if (cell === undefined) throw new Error("matrix cell missing");
  cell.allowed = true;
  await world.dw.world.deps.engine.invalidate(s.companyId);
  return { ...login, driverProfileId: profile.id };
}

describe("upload", () => {
  it("stores the file under a generated key and returns the record without internals", async () => {
    const { world, a } = await setup();
    const response = await world.upload({
      cookie: a.cookie,
      name: "../../evil.exe",
      bytes: PDF_BYTES("hello"),
      fields: { type: "CONTRACT", title: "Shartnoma 1", expiresAt: "2027-01-31", required: "true", notes: "Asl nusxa", clientId: a.clientId },
    });
    expect(response.status).toBe(201);
    const { document } = await json<{ document: DocJson & Record<string, unknown> }>(response);
    expect(document).toMatchObject({
      type: "CONTRACT", title: "Shartnoma 1", fileName: "evil.pdf", mimeType: "application/pdf", expiresAt: "2027-01-31", expiry: "ok",
      required: true, notes: "Asl nusxa", clientId: a.clientId, orderId: null,
    });
    expect(document.sizeBytes).toBe(PDF_BYTES("hello").length);
    expect(document.qrToken).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(document.verifyPath).toBe(`/verify/${document.qrToken}`);
    for (const hidden of ["fileKey", "companyId", "uploadedById", "invoiceId", "deletedAt"]) expect(document, hidden).not.toHaveProperty(hidden);

    const [key] = world.storage.keys();
    expect(world.storage.keys()).toHaveLength(1);
    expect(key?.startsWith(`${a.companyId}/2026/`)).toBe(true);
    expect(key?.endsWith(".pdf")).toBe(true);
    expect(key).not.toContain("evil");
    expect(world.storedRecord(document.id)).toMatchObject({ companyId: a.companyId, uploadedById: a.ownerId, fileKey: key });
  });

  it("lets the bytes decide the type: a text file named .pdf is refused, a jpg named .txt is kept as jpg", async () => {
    const { world, a } = await setup();
    const fake = await world.upload({ cookie: a.cookie, name: "scan.pdf", bytes: new TextEncoder().encode("MZ not a pdf") });
    expect(fake.status).toBe(415);
    expect(await errorCode(fake)).toBe("UNSUPPORTED_FILE_TYPE");
    const html = await world.upload({ cookie: a.cookie, name: "page.pdf", bytes: new TextEncoder().encode("<html><script>1</script>") });
    expect(html.status).toBe(415);
    expect(world.storage.keys()).toHaveLength(0);

    const jpg = await world.uploadOk(a, { name: "photo.txt", bytes: JPG_BYTES() });
    expect(jpg).toMatchObject({ mimeType: "image/jpeg", fileName: "photo.jpg" });
    const png = await world.uploadOk(a, { name: "stamp", bytes: PNG_BYTES() });
    expect(png).toMatchObject({ mimeType: "image/png", fileName: "stamp.png" });
  });

  it("accepts exactly 10 MiB and refuses one byte more, and refuses empty files", async () => {
    const { world, a } = await setup();
    const limit = new Uint8Array(MAX_UPLOAD_BYTES);
    limit.set(PDF_BYTES());
    expect((await world.upload({ cookie: a.cookie, bytes: limit })).status).toBe(201);
    const over = new Uint8Array(MAX_UPLOAD_BYTES + 1);
    over.set(PDF_BYTES());
    const tooBig = await world.upload({ cookie: a.cookie, bytes: over });
    expect(tooBig.status).toBe(413);
    expect(await errorCode(tooBig)).toBe("FILE_TOO_LARGE");
    const empty = await world.upload({ cookie: a.cookie, bytes: new Uint8Array(0) });
    expect(empty.status).toBe(400);
    expect(await errorCode(empty)).toBe("EMPTY_FILE");
    expect(world.storage.keys()).toHaveLength(1);
  });

  it("needs exactly one file and a multipart body", async () => {
    const { world, a } = await setup();
    expect(await errorCode(await world.upload({ cookie: a.cookie, omitFile: true }))).toBe("FILE_REQUIRED");
    expect(await errorCode(await world.upload({ cookie: a.cookie, extraFiles: 1 }))).toBe("FILE_REQUIRED");
    const asJson = await world.call("POST", "/api/documents", { cookie: a.cookie, body: { type: "OTHER", title: "x" } });
    expect(asJson.status).toBe(415);
    expect(await errorCode(asJson)).toBe("UNSUPPORTED_MEDIA_TYPE");
  });

    it("refuses smuggled fields: the company, the key, the token and the uploader are never taken from the request", async () => {
    const { world, a, b } = await setup();
    const smuggled: Array<Record<string, string>> = [
      { companyId: b.companyId },
      { fileKey: "x/2026/y.pdf" },
      { qrToken: "00000000-0000-4000-8000-000000000001" },
      { uploadedById: b.ownerId },
      { deletedAt: "2026-01-01" },
      { invoiceId: "inv_1" },
    ];
    for (const extra of smuggled) {
      const response = await world.upload({ cookie: a.cookie, fields: { type: "OTHER", title: "Shartnoma", ...extra } });
      expect(response.status, JSON.stringify(extra)).toBe(400);
      expect(await errorCode(response)).toBe("VALIDATION_FAILED");
    }
    expect(world.storage.keys()).toHaveLength(0);
  });

   it("validates the text fields", async () => {
    const { world, a } = await setup();
    const cases: Array<Record<string, string>> = [
      { type: "OTHER", title: "x" },
      { type: "SECRET", title: "Shartnoma" },
      { type: "OTHER", title: "Shartnoma", expiresAt: "2026-02-30" },
      { type: "OTHER", title: "Shartnoma", required: "yes" },
      { title: "Shartnoma" },
    ];
    for (const fields of cases) {
      expect((await world.upload({ cookie: a.cookie, fields })).status, JSON.stringify(fields)).toBe(400);
    }
    expect(world.storage.keys()).toHaveLength(0);
  });

  it("requires the owner a document type belongs to", async () => {
    const { world, a } = await setup();
    for (const [type, path] of [["DRIVER_LICENSE", "driverId"], ["VEHICLE_REGISTRATION", "vehicleId"], ["INSURANCE", "vehicleId"], ["CMR", "orderId"], ["TTN", "orderId"]] as const) {
      const response = await world.upload({ cookie: a.cookie, fields: { type, title: "Hujjat" } });
      expect(response.status, type).toBe(400);
      expect((await json<ErrorJson>(response)).error.issues).toEqual([{ path, message: "REQUIRED" }]);
    }
    expect((await world.upload({ cookie: a.cookie, fields: { type: "DRIVER_LICENSE", title: "Guvohnoma", driverId: a.driverId } })).status).toBe(201);
    expect((await world.upload({ cookie: a.cookie, fields: { type: "CMR", title: "CMR", orderId: a.intlOrderId } })).status).toBe(201);
  });

  it("refuses links to another company's order, vehicle, driver or client", async () => {
    const { world, a, b } = await setup();
    const cases = [["orderId", b.localOrderId, "ORDER_NOT_FOUND"], ["vehicleId", b.vehicleId, "VEHICLE_NOT_FOUND"], ["driverId", b.driverId, "DRIVER_NOT_FOUND"], ["clientId", b.clientId, "CLIENT_NOT_FOUND"]] as const;
    for (const [key, id, code] of cases) {
      const response = await world.upload({ cookie: a.cookie, fields: { type: "OTHER", title: "Hujjat", [key]: id } });
      expect(response.status, key).toBe(404);
      expect(await errorCode(response)).toBe(code);
    }
    expect(world.storage.keys()).toHaveLength(0);
  });

  it("removes the stored file when saving the record fails", async () => {
    const { world, a } = await setup();
    world.state.failNextCreate = true;
    const response = await world.upload({ cookie: a.cookie });
    expect(response.status).toBe(500);
    expect(world.storage.keys()).toHaveLength(0);
  });

  it("reports expired and soon-to-expire documents using the company's warning period", async () => {
    const { world, a } = await setup();
    const make = (expiresAt: string) => world.uploadOk(a, { fields: { type: "OTHER", title: "Hujjat", expiresAt } });
    expect((await make("2026-11-24")).expiry).toBe("expired");
    expect((await make("2026-11-25")).expiry).toBe("soon");
    expect((await make("2026-12-20")).expiry).toBe("soon");
    expect((await make("2027-03-01")).expiry).toBe("ok");
    expect((await world.uploadOk(a)).expiry).toBe("none");
  });
});

describe("read, update, delete and download", () => {
  it("downloads the stored bytes as an attachment with safe headers", async () => {
    const { world, a } = await setup();
    const document = await world.uploadOk(a, { name: "Hujjat ñ.pdf", bytes: PDF_BYTES("content") });
    const response = await world.call("GET", `/api/documents/${document.id}/file`, { cookie: a.cookie });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="Hujjat_.pdf"');
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PDF_BYTES("content"));
  });

  it("answers 404 FILE_MISSING when the record exists but the file is gone", async () => {
    const { world, a } = await setup();
    const document = await world.uploadOk(a);
    const key = world.storedRecord(document.id)?.fileKey;
    if (key === undefined) throw new Error("no key");
    await world.storage.delete(key);
    const response = await world.call("GET", `/api/documents/${document.id}/file`, { cookie: a.cookie });
    expect(response.status).toBe(404);
    expect(await errorCode(response)).toBe("FILE_MISSING");
  });

  it("updates title, expiry, required flag and notes, and clears the expiry with an empty date", async () => {
    const { world, a } = await setup();
    const document = await world.uploadOk(a, { fields: { type: "OTHER", title: "Eski nom", expiresAt: "2027-01-31" } });
    const patch = await world.call("PATCH", `/api/documents/${document.id}`, { cookie: a.cookie, body: { title: "Yangi nom", required: true, notes: "Izoh" } });
    expect(patch.status).toBe(200);
    expect((await json<{ document: DocJson }>(patch)).document).toMatchObject({ title: "Yangi nom", required: true, notes: "Izoh", expiresAt: "2027-01-31" });
    const cleared = await world.call("PATCH", `/api/documents/${document.id}`, { cookie: a.cookie, body: { expiresAt: "" } });
    expect((await json<{ document: DocJson }>(cleared)).document).toMatchObject({ expiresAt: null, expiry: "none" });
  });

  it("refuses to change the type, the links, the file or the token, and empty patches", async () => {
    const { world, a } = await setup();
    const document = await world.uploadOk(a);
    for (const body of [{ type: "CMR" }, { orderId: a.localOrderId }, { fileKey: "x" }, { qrToken: "x" }, { companyId: "x" }, {}]) {
      expect((await world.call("PATCH", `/api/documents/${document.id}`, { cookie: a.cookie, body })).status, JSON.stringify(body)).toBe(400);
    }
  });

  it("soft-deletes: the record disappears everywhere but the stored file stays for retention", async () => {
    const { world, a } = await setup();
    const document = await world.uploadOk(a);
    expect((await world.call("DELETE", `/api/documents/${document.id}`, { cookie: a.cookie })).status).toBe(200);
    for (const [method, path] of [["GET", `/api/documents/${document.id}`], ["GET", `/api/documents/${document.id}/file`], ["PATCH", `/api/documents/${document.id}`], ["DELETE", `/api/documents/${document.id}`]] as const) {
      expect((await world.call(method, path, { cookie: a.cookie, body: method === "PATCH" ? { title: "Yangi nom" } : undefined })).status, `${method} ${path}`).toBe(404);
    }
    expect((await json<ListJson>(await world.call("GET", "/api/documents", { cookie: a.cookie }))).total).toBe(0);
    expect(world.storage.keys()).toHaveLength(1);
  });

  it("answers 404 to malformed ids", async () => {
    const { world, a } = await setup();
    expect((await world.call("GET", "/api/documents/..%2Fx", { cookie: a.cookie })).status).toBe(404);
    expect((await world.call("GET", `/api/documents/${"a".repeat(80)}`, { cookie: a.cookie })).status).toBe(404);
  });
});

describe("list", () => {
  it("filters by type, text, expiry and links, and pages the results", async () => {
    const { world, a } = await setup();
    await world.uploadOk(a, { fields: { type: "CONTRACT", title: "Shartnoma Alfa", clientId: a.clientId } });
    await world.uploadOk(a, { fields: { type: "INSURANCE", title: "Sug'urta", vehicleId: a.vehicleId, expiresAt: "2026-11-20" } });
    await world.uploadOk(a, { fields: { type: "CMR", title: "CMR 1", orderId: a.intlOrderId, expiresAt: "2026-12-10" } });
    const list = async (query: string) => json<ListJson>(await world.call("GET", `/api/documents${query}`, { cookie: a.cookie }));
    expect((await list("")).total).toBe(3);
    expect((await list("?type=CMR")).items.map((d) => d.title)).toEqual(["CMR 1"]);
    expect((await list("?q=alfa")).items.map((d) => d.title)).toEqual(["Shartnoma Alfa"]);
    expect((await list("?expiry=expired")).items.map((d) => d.title)).toEqual(["Sug'urta"]);
    expect((await list("?expiry=soon")).items.map((d) => d.title)).toEqual(["CMR 1"]);
    expect((await list(`?orderId=${a.intlOrderId}`)).total).toBe(1);
    expect((await list(`?vehicleId=${a.vehicleId}`)).total).toBe(1);
    expect((await list("?limit=2&offset=2")).items).toHaveLength(1);
    expect((await list("?type=&q=")).total).toBe(3);
    for (const bad of ["?type=WEIRD", "?expiry=never", "?limit=0", "?limit=1000", "?orderId=a%20b"]) {
      expect((await world.call("GET", `/api/documents${bad}`, { cookie: a.cookie })).status, bad).toBe(400);
    }
  });
});

describe("draft PDFs", () => {
  it("builds a TTN draft for any live order and a CMR draft for international orders only", async () => {
    const { world, a } = await setup();
    const ttn = await world.call("GET", `/api/documents/ttn/${a.localOrderId}`, { cookie: a.cookie });
    expect(ttn.status).toBe(200);
    expect(ttn.headers.get("content-type")).toBe("application/pdf");
    expect(ttn.headers.get("content-disposition")).toBe('attachment; filename="TTN-draft-A-LOCAL-1.pdf"');
    expect(new TextDecoder().decode((await ttn.arrayBuffer()).slice(0, 5))).toBe("%PDF-");

    const cmr = await world.call("GET", `/api/documents/cmr/${a.intlOrderId}`, { cookie: a.cookie });
    expect(cmr.status).toBe(200);
    expect(cmr.headers.get("content-disposition")).toBe('attachment; filename="CMR-draft-A-INTL-1.pdf"');

    const local = await world.call("GET", `/api/documents/cmr/${a.localOrderId}`, { cookie: a.cookie });
    expect(local.status).toBe(409);
    expect(await errorCode(local)).toBe("CMR_ONLY_INTERNATIONAL");
  });

  it("refuses cancelled orders and unknown orders", async () => {
    const { world, a } = await setup();
    const cancelled = world.addOrder(a.companyId, { status: "CANCELLED" });
    expect(await errorCode(await world.call("GET", `/api/documents/ttn/${cancelled}`, { cookie: a.cookie }))).toBe("ORDER_CANCELLED");
    expect((await world.call("GET", "/api/documents/ttn/order_missing", { cookie: a.cookie })).status).toBe(404);
  });
});

describe("drivers", () => {
  it("see only documents linked to their own profile and cannot change anything", async () => {
    const { world, a } = await setup();
    const driver = await driverLogin(world, a, "+998900000031");
    const mine = await world.uploadOk(a, { fields: { type: "DRIVER_LICENSE", title: "Mening guvohnomam", driverId: driver.driverProfileId } });
    const other = await world.uploadOk(a, { fields: { type: "DRIVER_LICENSE", title: "Boshqaning guvohnomasi", driverId: a.driverId } });
    const general = await world.uploadOk(a, { fields: { type: "CONTRACT", title: "Umumiy shartnoma" } });

    expect((await json<ListJson>(await world.call("GET", "/api/documents", { cookie: driver.cookie }))).items.map((d) => d.id)).toEqual([mine.id]);
    expect((await json<ListJson>(await world.call("GET", `/api/documents?driverId=${a.driverId}`, { cookie: driver.cookie }))).items.map((d) => d.id)).toEqual([mine.id]);
    expect((await world.call("GET", `/api/documents/${mine.id}`, { cookie: driver.cookie })).status).toBe(200);
    expect((await world.call("GET", `/api/documents/${mine.id}/file`, { cookie: driver.cookie })).status).toBe(200);
    for (const id of [other.id, general.id]) {
      expect((await world.call("GET", `/api/documents/${id}`, { cookie: driver.cookie })).status).toBe(404);
      expect((await world.call("GET", `/api/documents/${id}/file`, { cookie: driver.cookie })).status).toBe(404);
    }
    expect((await world.upload({ cookie: driver.cookie })).status).toBe(403);
    expect((await world.call("PATCH", `/api/documents/${mine.id}`, { cookie: driver.cookie, body: { title: "Yangi nom" } })).status).toBe(403);
    expect((await world.call("DELETE", `/api/documents/${mine.id}`, { cookie: driver.cookie })).status).toBe(403);
    expect((await world.call("GET", `/api/documents/ttn/${a.localOrderId}`, { cookie: driver.cookie })).status).toBe(403);
  });

  it("sees nothing without a driver profile", async () => {
    const { world, a } = await setup();
    await world.uploadOk(a);
    const stray = await world.login(a.companyId, "DRIVER", "+998900000032");
    const cell = world.dw.world.permissionCells.get(a.companyId)?.find((c) => c.role === "DRIVER" && c.area === "DOCUMENTS" && c.action === "VIEW");
    if (cell === undefined) throw new Error("matrix cell missing");
    cell.allowed = true;
    await world.dw.world.deps.engine.invalidate(a.companyId);
    expect((await json<ListJson>(await world.call("GET", "/api/documents", { cookie: stray.cookie }))).total).toBe(0);
  });
});

describe("permissions", () => {
  it.each(TENANT_ROLES)("%s gets what the DOCUMENTS and ORDERS matrix allows", async (role) => {
    const { world, a } = await setup();
    const document = await world.uploadOk(a);
    const index = TENANT_ROLES.indexOf(role);
    const cookie = role === "OWNER" ? a.cookie : (await world.login(a.companyId, role, `+99890500000${index}`)).cookie;
    const staff = role !== "DRIVER";
    const view = isDefaultAllowed(role, "DOCUMENTS", "VIEW");
    const edit = staff && isDefaultAllowed(role, "DOCUMENTS", "EDIT");
    const remove = staff && isDefaultAllowed(role, "DOCUMENTS", "DELETE");
    const pdf = staff && view && isDefaultAllowed(role, "ORDERS", "VIEW");
    expect((await world.call("GET", "/api/documents", { cookie })).status, "list").toBe(view ? 200 : 403);
    expect((await world.upload({ cookie })).status, "upload").toBe(edit ? 201 : 403);
    expect((await world.call("PATCH", `/api/documents/${document.id}`, { cookie, body: { notes: "x" } })).status, "update").toBe(edit ? 200 : 403);
    expect((await world.call("GET", `/api/documents/ttn/${a.localOrderId}`, { cookie })).status, "ttn").toBe(pdf ? 200 : 403);
    const deleted = (await world.call("DELETE", `/api/documents/${document.id}`, { cookie })).status;
    expect(deleted, "delete").toBe(remove ? 200 : 403);
  });

  it("answers 401 to anonymous callers on every document route", async () => {
    const { world, a } = await setup();
    const document = await world.uploadOk(a);
    const calls = [
      world.call("GET", "/api/documents"), world.upload(), world.call("GET", `/api/documents/${document.id}`),
      world.call("PATCH", `/api/documents/${document.id}`, { body: { notes: "x" } }), world.call("DELETE", `/api/documents/${document.id}`),
      world.call("GET", `/api/documents/${document.id}/file`), world.call("GET", `/api/documents/ttn/${a.localOrderId}`), world.call("GET", `/api/documents/cmr/${a.intlOrderId}`),
    ];
    expect((await Promise.all(calls)).map((response) => response.status)).toEqual(Array(8).fill(401));
  });

  it("rejects a foreign origin on writes", async () => {
    const { world, a } = await setup();
    const document = await world.uploadOk(a);
    expect((await world.upload({ cookie: a.cookie, origin: "https://evil.example" })).status).toBe(403);
    expect((await world.call("PATCH", `/api/documents/${document.id}`, { cookie: a.cookie, body: { notes: "x" }, origin: "https://evil.example" })).status).toBe(403);
    expect((await world.call("DELETE", `/api/documents/${document.id}`, { cookie: a.cookie, origin: "https://evil.example" })).status).toBe(403);
  });

  it("loses access at once when the owner removes DOCUMENTS VIEW from a role", async () => {
    const { world, a } = await setup();
    const manager = await world.login(a.companyId, "MANAGER", "+998900000041");
    const cell = world.dw.world.permissionCells.get(a.companyId)?.find((c) => c.role === "MANAGER" && c.area === "DOCUMENTS" && c.action === "VIEW");
    if (cell === undefined) throw new Error("matrix cell missing");
    cell.allowed = true;
    await world.dw.world.deps.engine.invalidate(a.companyId);
    expect((await world.call("GET", "/api/documents", { cookie: manager.cookie })).status).toBe(200);
    cell.allowed = false;
    await world.dw.world.deps.engine.invalidate(a.companyId);
    expect((await world.call("GET", "/api/documents", { cookie: manager.cookie })).status).toBe(403);
  });
});

describe("tenant isolation", () => {
  it("company A cannot read or write company B's documents or draft PDFs", async () => {
    const { world, a, b } = await setup();
    const aDoc = await world.uploadOk(a, { fields: { type: "CMR", title: "A CMR", orderId: a.intlOrderId } });
    const bDoc = await world.uploadOk(b, { fields: { type: "OTHER", title: "B hujjat" } });

    for (const [method, path, body] of [
      ["GET", `/api/documents/${aDoc.id}`, undefined],
      ["GET", `/api/documents/${aDoc.id}/file`, undefined],
      ["PATCH", `/api/documents/${aDoc.id}`, { title: "Hijack" }],
      ["DELETE", `/api/documents/${aDoc.id}`, undefined],
      ["GET", `/api/documents/ttn/${a.localOrderId}`, undefined],
      ["GET", `/api/documents/cmr/${a.intlOrderId}`, undefined],
    ] as const) {
      expect((await world.call(method, path, { cookie: b.cookie, body })).status, `${method} ${path}`).toBe(404);
    }
    expect((await json<ListJson>(await world.call("GET", "/api/documents", { cookie: b.cookie }))).items.map((d) => d.id)).toEqual([bDoc.id]);
    expect((await json<ListJson>(await world.call("GET", `/api/documents?q=${encodeURIComponent("A CMR")}`, { cookie: b.cookie }))).total).toBe(0);
    expect(world.storedRecord(aDoc.id)).toMatchObject({ title: "A CMR" });
    expect((await world.call("GET", `/api/documents/${aDoc.id}`, { cookie: a.cookie })).status).toBe(200);
  });

  it("never takes the company from the body or the query", async () => {
    const { world, a, b } = await setup();
    await world.uploadOk(a);
    expect((await world.upload({ cookie: a.cookie, fields: { type: "OTHER", title: "Shartnoma", companyId: b.companyId } })).status).toBe(400);
    expect((await json<ListJson>(await world.call("GET", `/api/documents?companyId=${a.companyId}`, { cookie: b.cookie }))).total).toBe(0);
    const own = await world.uploadOk(b);
    expect(world.storedRecord(own.id)?.companyId).toBe(b.companyId);
  });

  it("keeps stored files of different companies under different key prefixes", async () => {
    const { world, a, b } = await setup();
    await world.uploadOk(a);
    await world.uploadOk(b);
    const prefixes = world.storage.keys().map((key) => key.split("/")[0]).sort();
    expect(prefixes).toEqual([a.companyId, b.companyId].sort());
  });
});
