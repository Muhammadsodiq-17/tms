import { describe, expect, it } from "vitest";
import { CHANNELS, DEFAULT_ENABLED, resolveChannels, type Capabilities } from "./preferences";

const everything: Capabilities = { push: true, telegram: true, sms: true, email: true };
const nothing: Capabilities = { push: false, telegram: false, sms: false, email: false };

describe("notification preferences", () => {
  it("lists every channel once", () => {
    expect([...CHANNELS].sort()).toEqual(Object.keys(DEFAULT_ENABLED).sort());
  });

  it("uses the defaults when nothing is stored", () => {
    expect(resolveChannels([], everything)).toEqual(["IN_APP", "PUSH", "TELEGRAM"]);
    expect(resolveChannels([], nothing)).toEqual(["IN_APP"]);
  });

  it("lets a stored row override the default in both directions", () => {
    const prefs = [
      { channel: "IN_APP", enabled: false },
      { channel: "SMS", enabled: true },
      { channel: "EMAIL", enabled: true },
    ] as const;
    expect(resolveChannels(prefs, everything)).toEqual(["PUSH", "TELEGRAM", "EMAIL", "SMS"]);
  });

  it("skips an enabled channel the user cannot receive", () => {
    const prefs = [
      { channel: "SMS", enabled: true },
      { channel: "EMAIL", enabled: true },
    ] as const;
    expect(resolveChannels(prefs, { ...nothing, email: true })).toEqual(["IN_APP", "EMAIL"]);
  });
});
