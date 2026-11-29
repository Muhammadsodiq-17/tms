const CYRILLIC_TO_LATIN: Readonly<Record<string, string>> = {
  А: "A", В: "B", Е: "E", К: "K", М: "M", Н: "H", О: "O", Р: "P", С: "C", Т: "T", Х: "X", У: "Y",
};

/** "01 а 123 вс" (even with Cyrillic look-alikes) -> "01A123BC". The stored, unique form. */
export function normalizePlate(input: string): string {
  let out = "";
  for (const char of input.toUpperCase()) {
    const mapped = CYRILLIC_TO_LATIN[char] ?? char;
    if (/^[A-Z0-9]$/.test(mapped)) out += mapped;
  }
  return out;
}

export function isValidPlate(normalized: string): boolean {
  return /^[A-Z0-9]{4,12}$/.test(normalized);
}

/** Display only: "01A123BC" -> "01 A 123 BC", "01123ABC" -> "01 123 ABC". Other shapes are left as is. */
export function formatPlate(normalized: string): string {
  const personal = /^(\d{2})([A-Z])(\d{3})([A-Z]{2})$/.exec(normalized);
  if (personal) return `${personal[1]} ${personal[2]} ${personal[3]} ${personal[4]}`;
  const legal = /^(\d{2})(\d{3})([A-Z]{3})$/.exec(normalized);
  if (legal) return `${legal[1]} ${legal[2]} ${legal[3]}`;
  return normalized;
}