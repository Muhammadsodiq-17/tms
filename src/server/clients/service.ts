import type { Currency, InvoiceStatus } from "@prisma/client";
import { CURRENCIES } from "@/lib/money";
import { assertDeleted, notFound } from "@/server/domain/http";
import type {
  ClientInput,
  ClientRecord,
  DomainDeps,
  InvoiceDebtRow,
  ListQuery,
  OrderSummary,
  Page,
} from "@/server/domain/ports";
import type { CreateClientBody, UpdateClientBody } from "./schema";

export const ORDER_HISTORY_LIMIT = 50;

export interface DebtLine {
  currency: Currency;
  debtMinor: bigint;
}
export interface ClientView {
  client: ClientRecord;
  debt: DebtLine[];
}

// Drafts are not issued yet and voided invoices no longer count.
const BILLED: ReadonlySet<InvoiceStatus> = new Set<InvoiceStatus>(["SENT", "PARTIAL", "PAID"]);

/**
 * Debt per client and currency = sum of issued invoice totals minus the payments applied to them
 * (payments are already converted to the invoice currency). Currencies are never mixed.
 * Zero balances are omitted; a negative balance is an advance (credit).
 */
export function computeDebt(rows: readonly InvoiceDebtRow[]): Map<string, DebtLine[]> {
  const totals = new Map<string, Map<Currency, bigint>>();
  for (const row of rows) {
    if (!BILLED.has(row.status)) continue;
    const perCurrency = totals.get(row.clientId) ?? new Map<Currency, bigint>();
    perCurrency.set(row.currency, (perCurrency.get(row.currency) ?? 0n) + row.totalMinor - row.paidMinor);
    totals.set(row.clientId, perCurrency);
  }
  const result = new Map<string, DebtLine[]>();
  for (const [clientId, perCurrency] of totals) {
    const lines = [...perCurrency]
      .filter(([, debtMinor]) => debtMinor !== 0n)
      .map(([currency, debtMinor]) => ({ currency, debtMinor }))
      .sort((a, b) => CURRENCIES.indexOf(a.currency) - CURRENCIES.indexOf(b.currency));
    result.set(clientId, lines);
  }
  return result;
}

export function toClientInput(body: CreateClientBody): ClientInput {
  return {
    name: body.name,
    legalName: body.legalName ?? null,
    tin: body.tin ?? null,
    contactPerson: body.contactPerson ?? null,
    phone: body.phone ?? null,
    email: body.email ?? null,
    address: body.address ?? null,
    city: body.city ?? null,
    country: body.country ?? "UZ",
    notes: body.notes ?? null,
    isActive: body.isActive ?? true,
  };
}

async function debtFor(deps: DomainDeps, companyId: string, ids: readonly string[]): Promise<Map<string, DebtLine[]>> {
  return computeDebt(await deps.clients.invoiceRows(companyId, ids));
}

export async function listClients(deps: DomainDeps, companyId: string, query: ListQuery): Promise<Page<ClientView>> {
  const page = await deps.clients.list(companyId, query);
  const debt = await debtFor(deps, companyId, page.items.map((client) => client.id));
  return { items: page.items.map((client) => ({ client, debt: debt.get(client.id) ?? [] })), total: page.total };
}

export async function getClient(
  deps: DomainDeps,
  companyId: string,
  id: string,
): Promise<ClientView & { orders: Page<OrderSummary> }> {
  const client = await deps.clients.findById(companyId, id);
  if (client === null) throw notFound();
  const [debt, orders] = await Promise.all([
    debtFor(deps, companyId, [id]),
    deps.clients.recentOrders(companyId, id, ORDER_HISTORY_LIMIT),
  ]);
  return { client, debt: debt.get(id) ?? [], orders };
}

export async function createClient(deps: DomainDeps, companyId: string, body: CreateClientBody): Promise<ClientView> {
  const client = await deps.clients.create(companyId, toClientInput(body));
  return { client, debt: [] };
}

export async function updateClient(
  deps: DomainDeps,
  companyId: string,
  id: string,
  patch: UpdateClientBody,
): Promise<ClientView> {
  const client = await deps.clients.update(companyId, id, patch);
  if (client === null) throw notFound();
  return { client, debt: (await debtFor(deps, companyId, [id])).get(id) ?? [] };
}

export async function deleteClient(deps: DomainDeps, companyId: string, id: string): Promise<void> {
  assertDeleted(await deps.clients.delete(companyId, id));
}