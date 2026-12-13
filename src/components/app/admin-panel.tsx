"use client";

import { useEffect, useState } from "react";

type T = Record<"search" | "block" | "unblock" | "blocked" | "reason" | "plan" | "change" | "addons" | "on" | "off" | "leads" | "prev" | "next" | "error", string>;
interface Company { id: string; name: string; isActive: boolean; planCode: string | null; userCount: number; vehicleCount: number }
interface Lead { id: string; companyName: string; kind: string; addOnCode: string | null; contactName: string; contactPhone: string; note: string | null; status: string }
type Send = (url: string, method: string, body: unknown) => Promise<void>;

const CARD = "space-y-2 rounded-lg border border-line bg-surface p-3";
const INPUT = "min-w-0 flex-1 rounded border border-line bg-bg p-2 text-ink";
const BUTTON = "rounded bg-accent px-3 py-2 text-accent-ink disabled:opacity-50";

function useData<D>(url: string, version: number): D | null {
  const [data, setData] = useState<D | null>(null);
  useEffect(() => {
    let live = true;
    fetch(url)
      .then((response) => (response.ok ? response.json() : null))
      .then((value: D | null) => { if (live) setData(value); })
      .catch(() => { if (live) setData(null); });
    return () => { live = false; };
  }, [url, version]);
  return data;
}

export function AdminPanel({ t, codes, statuses }: { t: T; codes: string[]; statuses: string[] }) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [leadPage, setLeadPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState("");
  const companies = useData<{ items: Company[]; total: number }>(`/api/admin/companies?q=${encodeURIComponent(q)}&page=${page}`, version);
  const leads = useData<{ items: Lead[]; total: number }>(`/api/admin/leads?page=${leadPage}`, version);

  const send: Send = async (url, method, body) => {
    const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    setError(response?.ok ? "" : t.error);
    setVersion((value) => value + 1);
  };

  const pager = (current: number, total: number, go: (next: number) => void) => (
    <div className="flex justify-between">
      <button className={BUTTON} disabled={current <= 1} onClick={() => go(current - 1)}>{t.prev}</button>
      <button className={BUTTON} disabled={current * 20 >= total} onClick={() => go(current + 1)}>{t.next}</button>
    </div>
  );

  return (
    <div className="space-y-4 text-ink">
      <input className={`${INPUT} w-full`} placeholder={t.search} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
      {error && <p role="alert">{error}</p>}
      <ul className="space-y-3">
        {companies?.items.map((company) => (
          <CompanyCard key={company.id} company={company} t={t} codes={codes} send={send} version={version} />
        ))}
      </ul>
      {pager(page, companies?.total ?? 0, setPage)}
      <h2 className="text-lg font-bold">{t.leads}</h2>
      <ul className="space-y-3">
        {leads?.items.map((lead) => (
          <li key={lead.id} className={CARD}>
            <p className="font-bold">{lead.companyName} · {lead.addOnCode ?? lead.kind}</p>
            <p className="text-sm text-muted">{[lead.contactName, lead.contactPhone, lead.note].filter(Boolean).join(" · ")}</p>
            <select className={INPUT} value={lead.status} onChange={(e) => send(`/api/admin/leads/${lead.id}`, "PATCH", { status: e.target.value })}>
              {statuses.map((status) => <option key={status}>{status}</option>)}
            </select>
          </li>
        ))}
      </ul>
      {pager(leadPage, leads?.total ?? 0, setLeadPage)}
    </div>
  );
}

function CompanyCard({ company, t, codes, send, version }: { company: Company; t: T; codes: string[]; send: Send; version: number }) {
  const [reason, setReason] = useState("");
  const [plan, setPlan] = useState("");
  const [open, setOpen] = useState(false);
  const url = `/api/admin/companies/${company.id}`;

  return (
    <li className={CARD}>
      <p className="font-bold">{company.name} {!company.isActive && <span className="text-muted">({t.blocked})</span>}</p>
      <p className="text-sm text-muted">{company.planCode ?? "—"} · 👤 {company.userCount} · 🚚 {company.vehicleCount}</p>
      <div className="flex gap-2">
        {company.isActive && <input className={INPUT} placeholder={t.reason} value={reason} onChange={(e) => setReason(e.target.value)} />}
        <button className={BUTTON} disabled={company.isActive && reason.trim().length < 3}
          onClick={() => send(url, "PATCH", company.isActive ? { action: "block", reason } : { action: "unblock" })}>
          {company.isActive ? t.block : t.unblock}
        </button>
      </div>
      <div className="flex gap-2">
        <input className={INPUT} placeholder={t.plan} value={plan} onChange={(e) => setPlan(e.target.value)} />
        <button className={BUTTON} disabled={!plan.trim()} onClick={() => send(url, "PATCH", { action: "changePlan", planCode: plan.trim() })}>{t.change}</button>
      </div>
      <button className="underline" onClick={() => setOpen(!open)}>{t.addons}</button>
      {open && <AddOns url={`${url}/addons`} t={t} codes={codes} send={send} version={version} />}
    </li>
  );
}

function AddOns({ url, t, codes, send, version }: { url: string; t: T; codes: string[]; send: Send; version: number }) {
  const data = useData<{ active: string[] }>(url, version);
  if (data === null) return null;
  return (
    <ul className="space-y-1">
      {codes.map((code) => {
        const active = data.active.includes(code);
        return (
          <li key={code} className="flex items-center justify-between gap-2">
            <span>{code}</span>
            <button className={BUTTON} onClick={() => send(url, "PUT", { code, active: !active })}>{active ? t.off : t.on}</button>
          </li>
        );
      })}
    </ul>
  );
}