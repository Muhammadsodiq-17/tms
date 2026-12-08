import { requireCompany } from "@/server/auth/guards";
import { getNotificationDeps } from "@/server/notifications/deps";
import { notificationPageContext } from "@/server/notifications/page-context";
import { NotificationSettings } from "./notification-settings";

export const dynamic = "force-dynamic";

export default async function NotificationSettingsPage() {
  const deps = getNotificationDeps();
  const { request, m } = await notificationPageContext(deps.appUrl);
  const ctx = await requireCompany(request, deps).catch(() => null);
  if (ctx === null) return <p>{m["access.denied"]}</p>;
  return (
    <>
      <h1 className="text-2xl font-semibold">{m.title}</h1>
      <p>{m.intro}</p>
      <NotificationSettings m={m} />
    </>
  );
}