import { describe, expect, it } from "vitest";
import { authMessages } from "@/lib/i18n/auth-messages";
import { codeStepKey, readBotUrl } from "./bot-url";

describe("bot link on the code step", () => {
  it("accepts a t.me link", () => {
    expect(readBotUrl({ botUrl: "https://t.me/test_bot?start=login" })).toBe("https://t.me/test_bot?start=login");
  });

  it("ignores a missing or unsafe value", () => {
    for (const botUrl of [undefined, null, 5, "", "http://t.me/x", "https://t.me.evil.example/x", "javascript:alert(1)"]) {
      expect(readBotUrl({ botUrl })).toBeNull();
    }
    expect(readBotUrl({ ok: true })).toBeNull();
  });

  it("keeps the SMS text without a link and does not claim delivery with one", () => {
    expect(codeStepKey(null)).toBe("login.code.sent");
    expect(codeStepKey("https://t.me/test_bot")).toBe("login.code.enter");
  });

  it("has the phone placeholder in every locale", () => {
    for (const messages of Object.values(authMessages)) {
      expect(messages["login.code.enter"]).toContain("{phone}");
    }
  });
});
