
import { InviteForm } from "@/components/company/invite-form";
import { Badge, ForbiddenNotice } from "@/components/app/ui";
import { appMessages } from "@/lib/i18n/app-messages";
import { INVITABLE_ROLES } from "@/server/company/handlers";
import { getDeps } from "@/server/deps";
import { requirePageAccess } from "@/server/domain/page-context";

export const dynamic = "force-dynamic";

export default async function TeamPage() {
  const access = await requirePageAccess("USERS", "VIEW");
  const m = appMessages[access.locale];
  if (!access.allowed) return <ForbiddenNotice messages={m} />;

  const users = await getDeps().users.listByCompany(access.ctx.companyId);

  return (
    <>
      <h1 className="text-2xl font-bold tracking-tight">{m["team.title"]}</h1>
      <ul className="space-y-2">
        {users.map((user) => (
          <li key={user.id} data-testid="team-row" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-4">
            <div>
              <p className="font-semibold">{user.fullName}</p>
              <p className="text-sm text-muted">
                {m[`shell.role.${user.role}`]} · {user.phone ?? user.email}
              </p>
            </div>
            <Badge tone="muted">{m[`team.status.${user.status}`]}</Badge>
          </li>
        ))}
      </ul>
      {/* The invite API is owner-only, so the form is too. */}
      {access.ctx.role === "OWNER" ? (
        <InviteForm
          roles={INVITABLE_ROLES.map((role) => ({ value: role, label: m[`shell.role.${role}`] }))}
          text={{
            title: m["team.invite"],
            name: m["company.field.fullName"],
            contact: m["team.field.contact"],
            role: m["company.field.role"],
            send: m["team.send"],
            sent: m["team.sent"],
            emailFailed: m["team.emailFailed"],
            inUse: m["team.error.inUse"],
            invalid: m["team.error.invalid"],
            failed: m["team.error.generic"],
          }}
        />
      ) : null}
    </>
  );
}