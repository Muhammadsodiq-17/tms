export type HelpTopic =
  | "dashboard" | "orders" | "clients" | "vehicles" | "drivers"
  | "documents" | "finance" | "company" | "general";

const TOPIC_BY_SEGMENT: Readonly<Record<string, HelpTopic>> = {
  dashboard: "dashboard",
  orders: "orders",
  clients: "clients",
  vehicles: "vehicles",
  drivers: "drivers",
  documents: "documents",
  invoices: "finance",
  payments: "finance",
  expenses: "finance",
  company: "company",
  settings: "company",
};

export function helpTopicFor(pathname: string): HelpTopic {
  return TOPIC_BY_SEGMENT[pathname.split("/")[1] ?? ""] ?? "general";
}