import { OrderForm } from "@/components/app/order-form";
import { EmptyState, ForbiddenNotice } from "@/components/app/ui";
import { localizedName, pickErrorMessages } from "@/lib/app-ui";
import { appMessages } from "@/lib/i18n/app-messages";
import { complianceMessages, pickErrorTexts } from "@/lib/i18n/compliance-messages";
import { orderMessages } from "@/lib/i18n/order-messages";
import { CURRENCIES } from "@/lib/money";
import { countryOptions } from "@/lib/countries";
import { orderValidationText } from "@/lib/order-validation";
import { requireOrdersPage } from "@/server/orders/page-access";

export default async function NewOrderPage() {
  const access = await requireOrdersPage("ORDERS", "EDIT");
  const m = appMessages[access.locale];
  const o = orderMessages[access.locale];
  if (!access.allowed || access.actor.role === "DRIVER") return <ForbiddenNotice messages={m} />;

  const { deps, actor, locale } = access;
  const [clients, categories] = await Promise.all([
    deps.clients.list(actor.companyId, { q: null, status: "active", limit: 100, offset: 0 }),
    deps.cargo.listCategories(actor.companyId, "active"),
  ]);
  if (clients.items.length === 0) return <EmptyState title={o["order.new.title"]} text={o["order.noClients"]} />;

  return (
    <>
      <h1 className="text-2xl font-bold tracking-tight">{o["order.new.title"]}</h1>
      <OrderForm
        clients={clients.items.map((client) => ({ id: client.id, label: client.name }))}
        categories={categories.map((category) => ({ id: category.id, label: localizedName(category, locale) }))}
        currencies={CURRENCIES}
        countries={countryOptions(locale)}
        validation={orderValidationText[locale]}
        labels={{
          type: o["order.field.type"], typeLocal: o["orders.tab.LOCAL"], typeInternational: o["orders.tab.INTERNATIONAL"],
          client: o["order.field.client"], category: o["order.field.category"], description: o["order.field.description"],
          weight: o["order.field.weight"], volume: o["order.field.volume"], price: o["order.field.price"], currency: o["order.field.currency"],
          originCountry: o["order.field.originCountry"], originCity: o["order.field.originCity"], originAddress: o["order.field.originAddress"],
          destinationCountry: o["order.field.destinationCountry"], destinationCity: o["order.field.destinationCity"], destinationAddress: o["order.field.destinationAddress"],
          pickup: o["order.field.pickup"], delivery: o["order.field.delivery"], border: o["order.field.border"], customs: o["order.field.customs"],
          cmr: o["order.field.cmr"], notes: o["order.field.notes"], save: o["order.save"], saving: o["order.saving"],
        }}
        errors={{ ...pickErrorMessages(m), ...pickErrorTexts(complianceMessages[locale], o) }}
      />
    </>
  );
}
