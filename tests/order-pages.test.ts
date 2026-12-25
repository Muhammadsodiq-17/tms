import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string): string => readFileSync(path.resolve(process.cwd(), file), "utf8");

describe("order pages", () => {
  it("keeps the schedule page under /schedule", () => {
    expect(read("src/app/(app)/schedule/page.tsx")).toContain("SchedulePage");
  });

  it("serves the order detail page under /orders/[id], not the schedule", () => {
    const page = read("src/app/(app)/orders/[id]/page.tsx");
    expect(page).toContain("OrderDetailPage");
    expect(page).not.toContain("SchedulePage");
  });
});