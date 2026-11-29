import { describe, expect, it } from "vitest";
import { createDomainWorld, DAY_MS } from "../../../tests/helpers/domain";
import { daysUntil, earliest, listExpiringDocuments, loadExpirySummaries, summarizeExpiry } from "./expiry";

const NOW = new Date("2026-11-25T12:00:00.000Z");
const at = (days: number): Date => new Date(Date.UTC(2026, 10, 25) + days * DAY_MS);

describe("daysUntil and summarizeExpiry", () => {
  it("counts whole calendar days in UTC", () => {
    expect(daysUntil(at(0), NOW)).toBe(0);
    expect(daysUntil(at(1), NOW)).toBe(1);
    expect(daysUntil(at(-1), NOW)).toBe(-1);
    expect(daysUntil(new Date("2026-11-25T23:59:59.000Z"), NOW)).toBe(0);
  });

  it("classifies none, ok, soon and expired around the warning window", () => {
    expect(summarizeExpiry(null, NOW, 30)).toEqual({ status: "none", nextExpiresAt: null, daysLeft: null });
    expect(summarizeExpiry(at(31), NOW, 30)).toMatchObject({ status: "ok", daysLeft: 31 });
    expect(summarizeExpiry(at(30), NOW, 30)).toMatchObject({ status: "soon", daysLeft: 30 });
    expect(summarizeExpiry(at(0), NOW, 30)).toMatchObject({ status: "soon", daysLeft: 0 });
    expect(summarizeExpiry(at(-1), NOW, 30)).toMatchObject({ status: "expired", daysLeft: -1 });
  });

  it("finds the earliest of several dates", () => {
    expect(earliest(at(5), null, at(2), undefined)).toEqual(at(2));
    expect(earliest(null, undefined)).toBeNull();
  });
});

describe("expiry lookups", () => {
  async function setup() {
    const dw = createDomainWorld();
    const a = await dw.makeCompany("A", "+998900000001");
    const b = await dw.makeCompany("B", "+998900000002");
    return { dw, a, b };
  }

  it("uses the earliest document date, merged with extra dates, per owner", async () => {
    const { dw, a } = await setup();
    const now = dw.deps.now();
    const driver = dw.addDriver(a.companyId, "Driver One", "+998901111111");
    const other = dw.addDriver(a.companyId, "Driver Two", "+998902222222");
    dw.addDocument(a.companyId, { driverId: driver.id, expiresAt: new Date(now.getTime() + 40 * DAY_MS) });
    dw.addDocument(a.companyId, { driverId: driver.id, expiresAt: new Date(now.getTime() + 90 * DAY_MS) });
    dw.addDocument(a.companyId, { driverId: driver.id, expiresAt: new Date(now.getTime() - 5 * DAY_MS), deletedAt: now });
    const extra = new Map([[driver.id, new Date(now.getTime() + 10 * DAY_MS)]]);
    const result = await loadExpirySummaries(dw.deps, a.companyId, "driver", [driver.id, other.id], extra);
    expect(result.get(driver.id)).toMatchObject({ status: "soon", daysLeft: 10 });
    expect(result.get(other.id)).toMatchObject({ status: "none" });
  });

  it("lists documents expiring within N days, expired first, for the caller's company only", async () => {
    const { dw, a, b } = await setup();
    const now = dw.deps.now();
    const day = (n: number): Date => new Date(now.getTime() + n * DAY_MS);
    dw.addDocument(a.companyId, { title: "soon", expiresAt: day(5) });
    dw.addDocument(a.companyId, { title: "later", expiresAt: day(40) });
    dw.addDocument(a.companyId, { title: "expired", expiresAt: day(-3) });
    dw.addDocument(a.companyId, { title: "no date", expiresAt: null });
    dw.addDocument(a.companyId, { title: "deleted", expiresAt: day(2), deletedAt: now });
    dw.addDocument(b.companyId, { title: "other company", expiresAt: day(5) });
    const result = await listExpiringDocuments(dw.deps, a.companyId, 30);
    expect(result.map((item) => [item.title, item.daysLeft])).toEqual([
      ["expired", -3],
      ["soon", 5],
    ]);
  });

  it("clamps silly day counts", async () => {
    const { dw, a } = await setup();
    await expect(listExpiringDocuments(dw.deps, a.companyId, -5)).resolves.toEqual([]);
    await expect(listExpiringDocuments(dw.deps, a.companyId, 1e9)).resolves.toEqual([]);
  });
});