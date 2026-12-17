import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StatusPill, pillTone } from "./status-pill";

const TONES = ["success", "warning", "danger", "info"] as const;

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

describe("StatusPill", () => {
  it("keeps the text and passes attributes through", () => {
    const props = { tone: "success" as const, "data-testid": "order-status", "data-status": "PAID" };
    const html = renderToStaticMarkup(createElement(StatusPill, props, "Paid"));
    expect(html).toContain('data-testid="order-status"');
    expect(html).toContain('data-status="PAID"');
    expect(html).toContain(">Paid</span>");
    expect(html).toContain("bg-success-bg");
  });

  it("is neutral by default and maps the existing tone names", () => {
    expect(renderToStaticMarkup(createElement(StatusPill, {}, "New"))).toContain("text-muted");
    expect([pillTone("ok"), pillTone("muted"), pillTone("warning"), pillTone("danger")]).toEqual([
      "success",
      "neutral",
      "warning",
      "danger",
    ]);
  });

  it("has AA text contrast in light and dark", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    for (const name of TONES) {
      const values = (key: string) => [...css.matchAll(new RegExp(`--${name}-${key}: (#[0-9a-f]{6});`, "g"))].map((m) => m[1] ?? "");
      const backgrounds = values("bg");
      const texts = values("fg");
      expect(backgrounds).toHaveLength(2);
      backgrounds.forEach((background, theme) => {
        const [low, high] = [luminance(background), luminance(texts[theme] ?? "")].sort((a, b) => a - b);
        expect(((high ?? 0) + 0.05) / ((low ?? 0) + 0.05), `${name} theme ${theme}`).toBeGreaterThanOrEqual(4.5);
      });
    }
  });
});
