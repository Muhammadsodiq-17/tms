import { describe, expect, it } from "vitest";
import { kindIdFromParams, listQueryFromParams } from "./params";

describe("listQueryFromParams", () => {
  it("reads search parameters like the API does", () => {
    expect(listQueryFromParams({ q: " abc ", status: "archived", limit: "10", offset: "5" })).toEqual({
      q: "abc",
      status: "archived",
      limit: 10,
      offset: 5,
    });
  });

  it("uses the first value of repeated parameters and ignores empty ones", () => {
    expect(listQueryFromParams({ q: ["first", "second"], status: "" }).q).toBe("first");
    expect(listQueryFromParams({}).status).toBe("active");
  });

  it("falls back to the defaults for broken parameters", () => {
    expect(listQueryFromParams({ status: "deleted", limit: "9999" })).toEqual({ q: null, status: "active", limit: 50, offset: 0 });
  });
});

describe("kindIdFromParams", () => {
  it("accepts ids and drops broken ones", () => {
    expect(kindIdFromParams({ kindId: "kind_1" })).toBe("kind_1");
    expect(kindIdFromParams({ kindId: "a b" })).toBeNull();
    expect(kindIdFromParams({})).toBeNull();
  });
});