import { minorToJson } from "@/lib/money";
import { requirePermission } from "@/server/auth/guards";
import { parseId, parseListQuery } from "@/server/domain/http";
import type { DomainDeps, OrderSummary } from "@/server/domain/ports";
import { assertSameOrigin, handle, jsonResponse, readJson } from "@/server/http";
import { createClientSchema, updateClientSchema } from "./schema";
import { createClient, deleteClient, getClient, listClients, updateClient, type ClientView } from "./service";
import { requireWritable } from "@/server/plans/writable";

function clientJson({ client, debt }: ClientView) {
  return {
    id: client.id,
    name: client.name,
    legalName: client.legalName,
    tin: client.tin,
    contactPerson: client.contactPerson,
    phone: client.phone,
    email: client.email,
    address: client.address,
    city: client.city,
    country: client.country,
    notes: client.notes,
    isActive: client.isActive,
    debt: debt.map((line) => ({ currency: line.currency, debtMinor: minorToJson(line.debtMinor) })),
  };
}

const orderJson = (order: OrderSummary) => ({
  id: order.id,
  number: order.number,
  type: order.type,
  status: order.status,
  originCity: order.originCity,
  destinationCity: order.destinationCity,
  priceMinor: minorToJson(order.priceMinor),
  currency: order.currency,
  plannedPickupAt: order.plannedPickupAt.toISOString(),
});

export function handleListClients(request: Request, deps: DomainDeps): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("CLIENTS", "VIEW")(request, deps);
    const page = await listClients(deps, ctx.companyId, parseListQuery(request));
    return jsonResponse({ items: page.items.map(clientJson), total: page.total });
  });
}

export function handleGetClient(request: Request, deps: DomainDeps, id: string): Promise<Response> {
  return handle(async () => {
    const ctx = await requirePermission("CLIENTS", "VIEW")(request, deps);
    const view = await getClient(deps, ctx.companyId, parseId(id));
    return jsonResponse({
      client: clientJson(view),
      orders: { items: view.orders.items.map(orderJson), total: view.orders.total },
    });
  });
}

export function handleCreateClient(request: Request, deps: DomainDeps): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("CLIENTS", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    const body = await readJson(request, createClientSchema);
    return jsonResponse({ client: clientJson(await createClient(deps, ctx.companyId, body)) }, 201);
  });
}

export function handleUpdateClient(request: Request, deps: DomainDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("CLIENTS", "EDIT")(request, deps);
    await requireWritable(request, deps, ctx);
    const recordId = parseId(id);
    const patch = await readJson(request, updateClientSchema);
    return jsonResponse({ client: clientJson(await updateClient(deps, ctx.companyId, recordId, patch)) });
  });
}

export function handleDeleteClient(request: Request, deps: DomainDeps, id: string): Promise<Response> {
  return handle(async () => {
    assertSameOrigin(request, deps.appUrl);
    const ctx = await requirePermission("CLIENTS", "DELETE")(request, deps);
    await requireWritable(request, deps, ctx);
    await deleteClient(deps, ctx.companyId, parseId(id));
    return jsonResponse({ ok: true });
  });
}
