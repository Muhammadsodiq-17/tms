import { describe, expect, it } from "vitest";
import { bottomTabs, resolveMenu, UPGRADE_HREF, type MenuAccess, type MenuItemId } from "./menu";

function access(allowed: readonly MenuItemId[], features = true): MenuAccess {
  return {
    can: async (id) => allowed.includes(id),
    has: async () => features,
  };
}

const ids = async (value: MenuAccess): Promise<string[]> =>
  (await resolveMenu(value)).flatMap((group) => group.items.map((item) => item.id));

describe("resolveMenu", () => {
  it("shows only allowed items", async () => {
    expect(await ids(access(["orders", "driver"]))).toEqual(["driver", "orders"]);
  });

  it("hides unbuilt pages even when allowed", async () => {
    expect(await ids(access(["cargoBoard"]))).toEqual([]);
  });

  it("shows the schedule entry now that its page exists", async () => {
    expect(await ids(access(["schedule"]))).toEqual(["schedule"]);
  });

  it("sends a missing add-on to billing", async () => {
    const groups = await resolveMenu(access(["map"], false));
    expect(groups[0]?.items[0]).toEqual({ id: "map", href: UPGRADE_HREF, locked: true });
  });

  it("builds at most four unlocked tabs", async () => {
    const groups = await resolveMenu(access(["dashboard", "orders", "clients", "vehicles", "drivers", "map"], false));
    expect(bottomTabs(groups).map((item) => item.id)).toEqual(["dashboard", "orders", "clients", "vehicles"]);
  });
});