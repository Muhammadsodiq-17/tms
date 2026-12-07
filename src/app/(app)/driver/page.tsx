import type { Metadata } from "next";
import { requireDriver } from "@/server/driver/handlers";
import { pageContext } from "@/server/gps/page-context";
import { getOrdersDeps } from "@/server/orders/deps";
import { DriverApp } from "./driver-app";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { manifest: "/manifest.webmanifest" };

export default async function DriverPage() {
  const deps = getOrdersDeps();
  const { request, m } = await pageContext(deps.appUrl);
  const actor = await requireDriver(request, deps).catch(() => null);
  if (actor === null) return <p>{m["access.denied"]}</p>;
  return <DriverApp m={m} />;
}