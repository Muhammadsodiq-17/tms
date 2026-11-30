import { Currency, OrderType } from "@prisma/client";
import ExcelJS from "exceljs";
import type { CellValue } from "exceljs";
import { z } from "zod";
import { MoneyError, isCurrencyCode, parseMinor } from "@/lib/money";
import { TASHKENT_OFFSET_MS } from "@/lib/order-ui";
import { isIsoDate } from "@/server/domain/fields";
import { ApiError } from "@/server/http";
import type { ImportLookups, ImportRowData, RowError, StoredImportRow } from "@/server/orders/ports";
import { createOrderSchema } from "@/server/orders/schema";

export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 500;

export const IMPORT_COLUMNS = [
  "type",
  "client",
  "cargo_category",
  "cargo_description",
  "weight_kg",
  "volume_m3",
  "price",
  "currency",
  "origin_country",
  "origin_city",
  "origin_address",
  "destination_country",
  "destination_city",
  "destination_address",
  "planned_pickup",
  "planned_delivery",
  "border_crossing",
  "customs_notes",
  "cmr_number",
  "notes",
] as const;
export type ImportColumn = (typeof IMPORT_COLUMNS)[number];

export const REQUIRED_COLUMNS: readonly ImportColumn[] = [
  "type",
  "client",
  "cargo_category",
  "cargo_description",
  "weight_kg",
  "price",
  "currency",
  "origin_city",
  "destination_city",
  "planned_pickup",
  "planned_delivery",
];

type Cell = string | number | Date;
export interface RawRow {
  row: number;
  cells: Partial<Record<ImportColumn, Cell>>;
}

export const storedRowsSchema = z.array(
  z.object({ row: z.number().int(), data: z.record(z.string(), z.union([z.string(), z.number(), z.null()])) }),
);
export const rowErrorsSchema = z.array(z.object({ row: z.number().int(), field: z.string(), code: z.string() }));

// ───────────── Template ─────────────

export async function buildOrdersTemplate(): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Orders");
  sheet.addRow([...IMPORT_COLUMNS]);
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  const validations = (sheet as unknown as {
  dataValidations: { add(address: string, validation: unknown): void };
  }).dataValidations;
  validations.add(`A2:A${MAX_IMPORT_ROWS + 1}`, { type: "list", allowBlank: true, formulae: ['"LOCAL,INTERNATIONAL"'] });
  validations.add(`H2:H${MAX_IMPORT_ROWS + 1}`, { type: "list", allowBlank: true, formulae: ['"UZS,USD,EUR,RUB"'] });

  const help = workbook.addWorksheet("Help");
  help.addRow(["Ustun", "Majburiy", "Izoh"]);
  help.getRow(1).font = { bold: true };
  const rows: Array<[ImportColumn, string, string]> = [
    ["type", "ha", "LOCAL (ichki) yoki INTERNATIONAL (xalqaro)"],
    ["client", "ha", "Mijoz nomi yoki STIR (tizimda mavjud bo'lishi kerak)"],
    ["cargo_category", "ha", "Yuk toifasi kodi yoki nomi"],
    ["cargo_description", "ha", "Yuk tavsifi"],
    ["weight_kg", "ha", "Butun son, kg"],
    ["volume_m3", "yo'q", "m³, 2 xonagacha kasr"],
    ["price", "ha", "Masalan 1500000 yoki 1 500 000,50"],
    ["currency", "ha", "UZS, USD, EUR yoki RUB"],
    ["origin_country", "yo'q", "2 harfli kod, standart UZ"],
    ["origin_city", "ha", "Yuklash shahri"],
    ["origin_address", "yo'q", ""],
    ["destination_country", "xalqaro uchun", "2 harfli kod; ichki uchun UZ"],
    ["destination_city", "ha", "Yetkazish shahri"],
    ["destination_address", "yo'q", ""],
    ["planned_pickup", "ha", "2026-12-01 08:00 yoki 01.12.2026 08:00; faqat sana bo'lsa 00:00. Toshkent vaqti"],
    ["planned_delivery", "ha", "Xuddi shunday; faqat sana bo'lsa 23:59"],
    ["border_crossing", "xalqaro uchun", "Ichki buyurtmada bo'sh qoldiring"],
    ["customs_notes", "yo'q", "Ichki buyurtmada bo'sh qoldiring"],
    ["cmr_number", "xalqaro uchun", "Ichki buyurtmada bo'sh qoldiring"],
    ["notes", "yo'q", ""],
  ];
  for (const row of rows) help.addRow(row);
  help.addRow([]);
  help.addRow([`Eng ko'pi ${MAX_IMPORT_ROWS} qator. Birinchi varaq: "Orders".`]);
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

// ───────────── Reading ─────────────

function plain(value: CellValue): Cell | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "number") return value;
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (value instanceof Date) return value;
  if ("richText" in value) return value.richText.map((part) => part.text).join("");
  if ("formula" in value || "sharedFormula" in value) return value.result === undefined ? null : plain(value.result);
  if ("text" in value) return typeof value.text === "string" ? value.text : null;
  return null;
}

const normalizeHeader = (value: Cell | null): string =>
  value === null || value instanceof Date ? "" : String(value).trim().toLowerCase().replace(/[\s-]+/g, "_");
const isColumn = (value: string): value is ImportColumn => (IMPORT_COLUMNS as readonly string[]).includes(value);

/** Size, signature, row count and header checks come before any row is looked at. */
export async function readOrdersWorkbook(bytes: Uint8Array): Promise<RawRow[]> {
  if (bytes.byteLength > MAX_IMPORT_BYTES) throw new ApiError(413, "IMPORT_TOO_LARGE", { maxBytes: MAX_IMPORT_BYTES });
  if (bytes.byteLength < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new ApiError(400, "IMPORT_INVALID_FILE");

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(Buffer.from(bytes) as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  } catch {
    throw new ApiError(400, "IMPORT_INVALID_FILE");
  }
  const sheet = workbook.getWorksheet("Orders") ?? workbook.worksheets[0];
  if (sheet === undefined) throw new ApiError(400, "IMPORT_EMPTY");
  if (sheet.actualRowCount > MAX_IMPORT_ROWS + 1) throw new ApiError(400, "IMPORT_TOO_MANY_ROWS", { maxRows: MAX_IMPORT_ROWS });

  const columnIndex = new Map<ImportColumn, number>();
  sheet.getRow(1).eachCell({ includeEmpty: false }, (cell, col) => {
    const key = normalizeHeader(plain(cell.value));
    if (isColumn(key)) columnIndex.set(key, col);
  });
  const missing = REQUIRED_COLUMNS.filter((column) => !columnIndex.has(column));
  if (missing.length > 0) throw new ApiError(400, "IMPORT_MISSING_COLUMNS", { columns: missing });

  const rows: RawRow[] = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const cells: Partial<Record<ImportColumn, Cell>> = {};
    for (const [key, col] of columnIndex) {
      const value = plain(row.getCell(col).value);
      if (value !== null && !(typeof value === "string" && value.trim() === "")) cells[key] = value;
    }
    if (Object.keys(cells).length > 0) rows.push({ row: rowNumber, cells });
  });
  if (rows.length === 0) throw new ApiError(400, "IMPORT_EMPTY");
  return rows;
}

// ───────────── Dates ─────────────

const pad = (value: number): string => String(value).padStart(2, "0");

/**
 * Excel has no time zone, so wall-clock times are read as Tashkent time and returned as UTC ISO strings.
 * A date without a time means 00:00 for a pickup ("start") and 23:59 for a delivery ("end").
 */
export function parseCellDate(value: Cell | undefined, edge: "start" | "end"): string | null {
  if (value === undefined) return null;
  let parts: { y: number; mo: number; d: number; h: number; mi: number; timed: boolean } | null = null;

  if (value instanceof Date) {
    const h = value.getUTCHours();
    const mi = value.getUTCMinutes();
    parts = { y: value.getUTCFullYear(), mo: value.getUTCMonth() + 1, d: value.getUTCDate(), h, mi, timed: h !== 0 || mi !== 0 || value.getUTCSeconds() !== 0 };
  } else if (typeof value === "number") {
    if (!(value > 20_000 && value < 80_000)) return null;
    const date = new Date(Math.round((value - 25_569) * 86_400_000));
    parts = { y: date.getUTCFullYear(), mo: date.getUTCMonth() + 1, d: date.getUTCDate(), h: date.getUTCHours(), mi: date.getUTCMinutes(), timed: value % 1 !== 0 };
  } else {
    const text = value.trim();
    const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(text);
    const dotted = /^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{1,2}):(\d{2}))?$/.exec(text);
    const match = iso ?? dotted;
    if (match === null) return null;
    const [y, mo, d] = iso === null ? [match[3], match[2], match[1]] : [match[1], match[2], match[3]];
    parts = { y: Number(y), mo: Number(mo), d: Number(d), h: Number(match[4] ?? 0), mi: Number(match[5] ?? 0), timed: match[4] !== undefined };
  }

  const { y, mo, d } = parts;
  const h = parts.timed ? parts.h : edge === "start" ? 0 : 23;
  const mi = parts.timed ? parts.mi : edge === "start" ? 0 : 59;
  if (!isIsoDate(`${y}-${pad(mo)}-${pad(d)}`) || h > 23 || mi > 59) return null;
  return new Date(Date.UTC(y, mo - 1, d, h, mi) - TASHKENT_OFFSET_MS).toISOString();
}

// ───────────── Validation ─────────────

export interface PreviewRow {
  row: number;
  ok: boolean;
  type: string;
  client: string;
  route: string;
  pickup: string;
}
export interface ValidatedImport {
  total: number;
  valid: StoredImportRow[];
  errors: RowError[];
  preview: PreviewRow[];
}

const FIELD_COLUMN: Readonly<Record<string, string>> = {
  clientId: "client",
  cargoCategoryId: "cargo_category",
  cargoDescription: "cargo_description",
  weightKg: "weight_kg",
  volumeM3: "volume_m3",
  priceMinor: "price",
  originCountry: "origin_country",
  originCity: "origin_city",
  originAddress: "origin_address",
  destinationCountry: "destination_country",
  destinationCity: "destination_city",
  destinationAddress: "destination_address",
  plannedPickupAt: "planned_pickup",
  plannedDeliveryAt: "planned_delivery",
  borderCrossing: "border_crossing",
  customsNotes: "customs_notes",
  cmrNumber: "cmr_number",
};
const KNOWN_CODES = new Set(["REQUIRED", "INVALID_VALUE", "INVALID_DATE", "INVALID_PRICE", "BEFORE_PICKUP", "NOT_ALLOWED_FOR_LOCAL", "LOCAL_MUST_BE_UZ", "SAME_COUNTRY"]);

function indexLookups(lookups: ImportLookups) {
  const clientsByName = new Map<string, string[]>();
  const clientsByTin = new Map<string, string>();
  for (const client of lookups.clients) {
    if (!client.isActive) continue;
    const key = client.name.trim().toLowerCase();
    clientsByName.set(key, [...(clientsByName.get(key) ?? []), client.id]);
    if (client.tin !== null) clientsByTin.set(client.tin.toUpperCase(), client.id);
  }
  const categories = new Map<string, Set<string>>();
  for (const category of lookups.categories) {
    if (!category.isActive) continue;
    for (const label of [category.code, category.name, category.nameRu, category.nameEn]) {
      if (label === null || label.trim() === "") continue;
      const key = label.trim().toLowerCase();
      categories.set(key, (categories.get(key) ?? new Set<string>()).add(category.id));
    }
  }
  return {
    clientIds(text: string): string[] {
      const byTin = clientsByTin.get(text.toUpperCase());
      return byTin !== undefined ? [byTin] : (clientsByName.get(text.toLowerCase()) ?? []);
    },
    categoryIds(text: string): string[] {
      return [...(categories.get(text.toLowerCase()) ?? [])];
    },
  };
}

function convertRow(raw: RawRow, index: ReturnType<typeof indexLookups>): { body: ImportRowData; errors: RowError[] } {
  const errors: RowError[] = [];
  const fail = (field: string, code: string): void => {
    errors.push({ row: raw.row, field, code });
  };
  const text = (key: ImportColumn): string => {
    const value = raw.cells[key];
    if (value === undefined) return "";
    return value instanceof Date ? value.toISOString() : String(value).trim();
  };
  const optional = (key: ImportColumn): string | null => (text(key) === "" ? null : text(key));

  const type = text("type").toUpperCase();
  if (!(Object.values(OrderType) as string[]).includes(type)) fail("type", type === "" ? "REQUIRED" : "INVALID_VALUE");

  let clientId = "";
  if (text("client") === "") fail("client", "REQUIRED");
  else {
    const ids = index.clientIds(text("client"));
    if (ids.length === 0) fail("client", "NOT_FOUND");
    else if (ids.length > 1) fail("client", "AMBIGUOUS");
    else clientId = ids[0] ?? "";
  }

  let cargoCategoryId = "";
  if (text("cargo_category") === "") fail("cargo_category", "REQUIRED");
  else {
    const ids = index.categoryIds(text("cargo_category"));
    if (ids.length === 0) fail("cargo_category", "NOT_FOUND");
    else if (ids.length > 1) fail("cargo_category", "AMBIGUOUS");
    else cargoCategoryId = ids[0] ?? "";
  }

  const weight = text("weight_kg").replace(/\s/g, "");
  if (weight === "") fail("weight_kg", "REQUIRED");
  else if (!/^[0-9]{1,6}$/.test(weight)) fail("weight_kg", "INVALID_VALUE");

  let volume: number | null = null;
  const volumeText = text("volume_m3").replace(/\s/g, "");
  if (volumeText !== "") {
    if (/^[0-9]{1,3}([.,][0-9]{1,2})?$/.test(volumeText)) volume = Number(volumeText.replace(",", "."));
    else fail("volume_m3", "INVALID_VALUE");
  }

  const currency = text("currency").toUpperCase();
  if (currency === "") fail("currency", "REQUIRED");
  else if (!isCurrencyCode(currency)) fail("currency", "INVALID_VALUE");

  let priceMinor = "";
  if (text("price") === "") fail("price", "REQUIRED");
  else if (isCurrencyCode(currency)) {
    try {
      const minor = parseMinor(text("price"), currency);
      if (minor > 0n) priceMinor = minor.toString();
      else fail("price", "INVALID_PRICE");
    } catch (error) {
      if (!(error instanceof MoneyError)) throw error;
      fail("price", "INVALID_PRICE");
    }
  }

  const country = (key: ImportColumn, fallback: string | null): string | null => {
    const value = text(key).toUpperCase();
    if (value === "") return fallback;
    if (!/^[A-Z]{2}$/.test(value)) fail(key, "INVALID_VALUE");
    return value;
  };
  const originCountry = country("origin_country", "UZ");
  const destinationCountry = country("destination_country", type === "INTERNATIONAL" ? null : "UZ");

  const pickup = parseCellDate(raw.cells.planned_pickup, "start");
  if (raw.cells.planned_pickup === undefined) fail("planned_pickup", "REQUIRED");
  else if (pickup === null) fail("planned_pickup", "INVALID_DATE");
  const delivery = parseCellDate(raw.cells.planned_delivery, "end");
  if (raw.cells.planned_delivery === undefined) fail("planned_delivery", "REQUIRED");
  else if (delivery === null) fail("planned_delivery", "INVALID_DATE");

  const body: ImportRowData = {
    type,
    clientId: clientId === "" ? "missing" : clientId,
    cargoCategoryId: cargoCategoryId === "" ? "missing" : cargoCategoryId,
    cargoDescription: text("cargo_description"),
    weightKg: Number(weight),
    volumeM3: volume,
    priceMinor,
    currency,
    originCountry,
    originCity: text("origin_city"),
    originAddress: optional("origin_address"),
    destinationCity: text("destination_city"),
    destinationAddress: optional("destination_address"),
    plannedPickupAt: pickup,
    plannedDeliveryAt: delivery,
    borderCrossing: optional("border_crossing"),
    customsNotes: optional("customs_notes"),
    cmrNumber: optional("cmr_number"),
    notes: optional("notes"),
  };
  if (destinationCountry !== null) body.destinationCountry = destinationCountry;
  return { body, errors };
}

/** Validates every row with the same schema the API uses; a row is either fully valid or reported with its errors. */
export function validateImportRows(rows: readonly RawRow[], lookups: ImportLookups): ValidatedImport {
  const index = indexLookups(lookups);
  const valid: StoredImportRow[] = [];
  const errors: RowError[] = [];
  const preview: PreviewRow[] = [];

  for (const raw of rows) {
    const { body, errors: rowErrors } = convertRow(raw, index);
    if (rowErrors.length === 0) {
      const parsed = createOrderSchema.safeParse(body);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          const field = issue.path.map(String).join(".");
          rowErrors.push({
            row: raw.row,
            field: FIELD_COLUMN[field] ?? (field === "" ? "row" : field),
            code: KNOWN_CODES.has(issue.message) ? issue.message : "INVALID_VALUE",
          });
        }
      }
    }
    const unique = rowErrors.filter((error, position) => rowErrors.findIndex((other) => other.field === error.field && other.code === error.code) === position);
    errors.push(...unique);
    if (unique.length === 0) valid.push({ row: raw.row, data: body });
    const cell = (key: ImportColumn): string => {
      const value = raw.cells[key];
      return value === undefined ? "" : value instanceof Date ? value.toISOString().slice(0, 16) : String(value);
    };
    preview.push({
      row: raw.row,
      ok: unique.length === 0,
      type: cell("type"),
      client: cell("client"),
      route: `${cell("origin_city")} → ${cell("destination_city")}`,
      pickup: cell("planned_pickup"),
    });
  }
  return { total: rows.length, valid, errors, preview };
}

export const CURRENCY_VALUES: readonly string[] = Object.values(Currency);