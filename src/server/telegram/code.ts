import { randomInt } from "node:crypto";

/** No 0, 1, I, L or O, so a code read aloud or typed from a screenshot is hard to get wrong. */
export const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 10;
export const CODE_PATTERN = /^[A-HJKMNP-Z2-9]{10}$/;
export const CODE_TTL_MS = 10 * 60 * 1000;

export function generateLinkCode(): string {
  let code = "";
  for (let index = 0; index < CODE_LENGTH; index += 1) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}