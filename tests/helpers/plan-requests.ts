import type { AuditRecord } from "@/server/audit/port";
import type { AnyEvent } from "@/server/notifications/events";
import type { PlanRequestDeps, PlanRequestRecord, PlanRequestRepo } from "@/server/plans/requests";
import { createBillingWorld } from "./billing";

/** In-memory PlanRequestRepo on top of the billing world. Same rules as the Prisma adapter. */
export function createPlanRequestWorld() {
  const w = createBillingWorld();
  const rows: PlanRequestRecord[] = [];
  const audits: AuditRecord[] = [];
  const events: AnyEvent[] = [];
  const pending = (id: string) => rows.find((row) => row.id === id && row.status === "PENDING");

  const requests: PlanRequestRepo = {
    async create(input, audit) {
      if (rows.some((row) => row.companyId === input.companyId && row.status === "PENDING")) return "already_pending";
      const row: PlanRequestRecord = {
        id: `req_${rows.length + 1}`,
        companyId: input.companyId,
        planCode: input.planCode,
        addOns: input.addOns,
        note: input.note,
        status: "PENDING",
        decisionReason: null,
        createdAt: new Date(w.ent.clock.value),
        decidedAt: null,
      };
      rows.push(row);
      audits.push({ ...audit, entityId: row.id });
      return { ...row };
    },
    async latest(companyId) {
      return [...rows].reverse().find((row) => row.companyId === companyId) ?? null;
    },
    async find(id) {
      return rows.find((row) => row.id === id) ?? null;
    },
    async listPending() {
      return rows.filter((row) => row.status === "PENDING").map((row) => ({ ...row, companyName: "A", currentPlanCode: "TRIAL" }));
    },
    async approve(id, decision, audit) {
      const row = pending(id);
      if (row === undefined) return "not_pending";
      row.status = "APPROVED";
      row.decidedAt = decision.now;
      if (row.planCode !== null) {
        await w.deps.billing.activatePlan(row.companyId, row.planCode, decision.now, decision.periodDays);
      }
      for (const code of row.addOns) await w.deps.addOns.activate(row.companyId, code, decision.now);
      audits.push(audit);
      return "approved";
    },
    async reject(id, decision, audit) {
      const row = pending(id);
      if (row === undefined) return "not_pending";
      row.status = "REJECTED";
      row.decisionReason = decision.reason;
      row.decidedAt = decision.now;
      audits.push(audit);
      return "rejected";
    },
  };

  const deps: PlanRequestDeps = {
    ...w.deps,
    requests,
    async notify(event) {
      events.push(event);
    },
  };
  const superadmin = w.auth.addUser({ companyId: null, role: "SUPERADMIN", phone: "+998900000099" });
  return { w, deps, rows, audits, events, superadminId: superadmin.id };
}
