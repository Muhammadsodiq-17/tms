import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { handlePublicVerify } from "./handlers";
import { createDocumentFileRepo } from "./prisma-repos";
import { lookupPublicView } from "./verify";

const TOKEN = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-19T10:00:00.000Z");

interface StoredDocument {
  qrToken: string;
  deletedAt: Date | null;
  company: { name: string; isActive: boolean; deletedAt: Date | null };
}

interface FindArgs {
  where: { qrToken: string; deletedAt: null; company: { is: { deletedAt: null; isActive: boolean } } };
}

/** A small stand-in for the database: it applies exactly the conditions the repository asks for. */
function setup(stored: StoredDocument) {
  const findFirst = vi.fn(async ({ where }: FindArgs) => {
    const matches =
      stored.qrToken === where.qrToken &&
      stored.deletedAt === where.deletedAt &&
      stored.company.deletedAt === where.company.is.deletedAt &&
      stored.company.isActive === where.company.is.isActive;
    return matches
      ? { type: "CMR", expiresAt: null, company: { name: stored.company.name }, order: { number: "ORD-1", cmrNumber: "CMR-7" }, invoice: null }
      : null;
  });
  const db = { document: { findFirst } } as unknown as PrismaClient;
  return { deps: { files: createDocumentFileRepo(db), now: () => NOW }, findFirst };
}

const company = (overrides: Partial<StoredDocument["company"]> = {}) => ({
  name: "Acme Logistics",
  isActive: true,
  deletedAt: null,
  ...overrides,
});
const stored = (overrides: Partial<StoredDocument> = {}): StoredDocument => ({
  qrToken: TOKEN,
  deletedAt: null,
  company: company(),
  ...overrides,
});
const request = () => new Request(`http://localhost:3000/api/public/verify/${TOKEN}`);

describe("public document verification and company state", () => {
  it("answers for a document of an active company", async () => {
    const { deps } = setup(stored());
    const response = await handlePublicVerify(request(), deps, TOKEN);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      document: { type: "CMR", number: "CMR-7", status: "VALID", expiresOn: null, companyName: "Acme Logistics" },
    });
  });

  it.each([
    ["an inactive (blocked) company", stored({ company: company({ isActive: false }) })],
    ["a deleted company", stored({ company: company({ deletedAt: NOW }) })],
    ["a deleted document", stored({ deletedAt: NOW })],
  ])("answers 404 for %s, on the API and for the page", async (_label, document) => {
    const { deps } = setup(document);
    const response = await handlePublicVerify(request(), deps, TOKEN);
    expect(response.status).toBe(404);
    expect(await lookupPublicView(deps, TOKEN)).toBeNull();
  });

  it("asks the database for the company state in the same query", async () => {
    const { deps, findFirst } = setup(stored());
    await lookupPublicView(deps, TOKEN);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ company: { is: { deletedAt: null, isActive: true } } }),
      }),
    );
  });
});