import type { PermissionArea } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { isDefaultAllowed, TENANT_ROLES } from "@/server/permissions/defaults";
import { createDomainWorld, type DomainWorld } from "../../tests/helpers/domain";

interface Prepared {
  id: string;
  create: Record<string, unknown>;
  patch: Record<string, unknown>;
}

interface Spec {
  name: string;
  path: string;
  readArea: PermissionArea;
  writeArea: PermissionArea;
  prepare(dw: DomainWorld, companyId: string): Prepared;
}

const SPECS: readonly Spec[] = [
  {
    name: "clients",
    path: "/api/clients",
    readArea: "CLIENTS",
    writeArea: "CLIENTS",
    prepare: (dw, companyId) => ({
      id: dw.addClient(companyId, "Existing Client").id,
      create: { name: "New Client" },
      patch: { notes: "updated" },
    }),
  },
  {
    name: "vehicles",
    path: "/api/vehicles",
    readArea: "VEHICLES",
    writeArea: "VEHICLES",
    prepare: (dw, companyId) => {
      const kind = dw.addKind(companyId, "TRUCK");
      return {
        id: dw.addVehicle(companyId, kind.id, "01A111AA").id,
        create: { kindId: kind.id, plate: "01B222BB", capacityKg: 5000 },
        patch: { notes: "updated" },
      };
    },
  },
  {
    // Reading kinds is VEHICLES VIEW; changing them is company configuration (SETTINGS).
    name: "vehicle-kinds",
    path: "/api/vehicle-kinds",
    readArea: "VEHICLES",
    writeArea: "SETTINGS",
    prepare: (dw, companyId) => ({
      id: dw.addKind(companyId, "TANKER").id,
      create: { name: "Special kind" },
      patch: { name: "Renamed kind" },
    }),
  },
  {
    name: "drivers",
    path: "/api/drivers",
    readArea: "DRIVERS",
    writeArea: "DRIVERS",
    prepare: (dw, companyId) => ({
      id: dw.addDriver(companyId, "Existing Driver", "+998901000001").id,
      create: { fullName: "New Driver", phone: "+998901112233" },
      patch: { notes: "updated" },
    }),
  },
];

async function actAs(dw: DomainWorld, role: (typeof TENANT_ROLES)[number], index: number) {
  const owner = await dw.makeCompany(`Company ${role}`, `+998901${index}00001`);
  if (role === "OWNER") return { companyId: owner.companyId, cookie: owner.cookie };
  const login = await dw.login(owner.companyId, role, `+998902${index}00001`);
  return { companyId: owner.companyId, cookie: login.cookie };
}

describe.each(SPECS)("$name routes follow the permission matrix", (spec) => {
  it.each(TENANT_ROLES)("%s gets exactly what the matrix allows", async (role) => {
    const dw = createDomainWorld();
    const { companyId, cookie } = await actAs(dw, role, TENANT_ROLES.indexOf(role));
    const prepared = spec.prepare(dw, companyId);
    const expected = (area: PermissionArea, action: "VIEW" | "EDIT" | "DELETE", ok: number): number =>
      isDefaultAllowed(role, area, action) ? ok : 403;

    expect((await dw.call("GET", spec.path, { cookie })).status, "list").toBe(expected(spec.readArea, "VIEW", 200));
    expect((await dw.call("POST", spec.path, { cookie, body: prepared.create })).status, "create").toBe(expected(spec.writeArea, "EDIT", 201));
    expect((await dw.call("PATCH", `${spec.path}/${prepared.id}`, { cookie, body: prepared.patch })).status, "update").toBe(
      expected(spec.writeArea, "EDIT", 200),
    );
    expect((await dw.call("DELETE", `${spec.path}/${prepared.id}`, { cookie })).status, "delete").toBe(expected(spec.writeArea, "DELETE", 200));
  });

  it("answers 401 to anonymous callers on every method", async () => {
    const dw = createDomainWorld();
    const { companyId } = await dw.makeCompany("A", "+998900000001");
    const prepared = spec.prepare(dw, companyId);
    expect((await dw.call("GET", spec.path)).status).toBe(401);
    expect((await dw.call("POST", spec.path, { body: prepared.create })).status).toBe(401);
    expect((await dw.call("PATCH", `${spec.path}/${prepared.id}`, { body: prepared.patch })).status).toBe(401);
    expect((await dw.call("DELETE", `${spec.path}/${prepared.id}`)).status).toBe(401);
  });

  it("follows a changed matrix at once for the same role", async () => {
    const dw = createDomainWorld();
    const { companyId } = await dw.makeCompany("A", "+998900000001");
    const staff = await dw.login(companyId, "STAFF", "+998900000002");
    const prepared = spec.prepare(dw, companyId);
    expect((await dw.call("POST", spec.path, { cookie: staff.cookie, body: prepared.create })).status).toBe(403);
    const cell = dw.world.permissionCells
      .get(companyId)
      ?.find((c) => c.role === "STAFF" && c.area === spec.writeArea && c.action === "EDIT");
    if (cell === undefined) throw new Error("cell missing");
    cell.allowed = true;
    await dw.world.deps.engine.invalidate(companyId);
    expect((await dw.call("POST", spec.path, { cookie: staff.cookie, body: prepared.create })).status).toBe(201);
  });
});

describe("helper routes", () => {
  it.each(TENANT_ROLES)("%s on plan usage and linkable users", async (role) => {
    const dw = createDomainWorld();
    const { cookie } = await actAs(dw, role, TENANT_ROLES.indexOf(role));
    expect((await dw.call("GET", "/api/plans/usage", { cookie })).status).toBe(isDefaultAllowed(role, "VEHICLES", "VIEW") ? 200 : 403);
    expect((await dw.call("GET", "/api/drivers/linkable-users", { cookie })).status).toBe(isDefaultAllowed(role, "DRIVERS", "EDIT") ? 200 : 403);
  });

  it("answers 401 to anonymous callers", async () => {
    const dw = createDomainWorld();
    expect((await dw.call("GET", "/api/plans/usage")).status).toBe(401);
    expect((await dw.call("GET", "/api/drivers/linkable-users")).status).toBe(401);
  });
});