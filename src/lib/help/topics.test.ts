import { describe, expect, it } from "vitest";
import { helpTopicFor } from "./topics";

describe("helpTopicFor", () => {
  it.each([
    ["/dashboard", "dashboard"],
    ["/orders/new", "orders"],
    ["/clients/abc", "clients"],
    ["/payments", "finance"],
    ["/settings/gps", "company"],
    ["/company/team", "company"],
    ["/driver", "general"],
    ["/", "general"],
  ])("maps %s to %s", (path, topic) => {
    expect(helpTopicFor(path)).toBe(topic);
  });
});