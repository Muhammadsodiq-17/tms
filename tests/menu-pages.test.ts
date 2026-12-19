import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MENU_ITEMS } from "@/lib/nav/menu";

const APP_PAGES = path.resolve(process.cwd(), "src/app/(app)");

function hasPage(href: string): boolean {
  const segments = href.split("/").filter((part) => part !== "");
  return existsSync(path.join(APP_PAGES, ...segments, "page.tsx"));
}

// A menu entry must not be switched on before its page exists, and a page that exists must not stay hidden.
describe("menu items and pages", () => {
  it.each(MENU_ITEMS.map((item) => ({ id: item.id, href: item.href, available: item.available })))(
    "$id ($href) is available exactly when its page exists",
    ({ href, available }) => {
      expect(available).toBe(hasPage(href));
    },
  );
});