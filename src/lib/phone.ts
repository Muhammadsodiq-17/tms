export const PHONE_PATTERN = /^\+998[0-9]{9}$/;

/**
 * Returns E.164 "+998XXXXXXXXX" or null. Accepts "+998 90 123-45-67", "998901234567",
 * "(90) 123 45 67" and "901234567". Only the format is checked: ownership is proven by the SMS code.
 */
export function normalizePhone(input: string): string | null {
  const text = input.trim();
  if (text === "" || !/^[+0-9\s().-]+$/.test(text) || text.lastIndexOf("+") > 0) return null;
  let digits = text.replace(/\D/g, "");
  if (text.startsWith("+") && !digits.startsWith("998")) return null;
  if (digits.length === 9) digits = `998${digits}`;
  const candidate = `+${digits}`;
  return PHONE_PATTERN.test(candidate) ? candidate : null;
}

/** "+998901234567" -> "+998 90 123 45 67" */
export function formatPhone(e164: string): string {
  if (!PHONE_PATTERN.test(e164)) return e164;
  const local = e164.slice(4);
  return `+998 ${local.slice(0, 2)} ${local.slice(2, 5)} ${local.slice(5, 7)} ${local.slice(7)}`;
}