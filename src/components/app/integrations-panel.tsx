"use client";

import { useCallback, useEffect, useState } from "react";

interface Row {
  id: string;
  mode: "stub" | "live";
  status?: "ok" | "fail" | "skipped";
  code?: string | null;
}

interface Labels {
  title: string;
  check: string;
  note: string;
  stub: string;
  live: string;
  ok: string;
  fail: string;
  skipped: string;
  error: string;
}

export function IntegrationsPanel({ t }: { t: Labels }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async (method: "GET" | "POST") => {
    setBusy(true);
    try {
      const response = await fetch("/api/admin/integrations", { method, cache: "no-store" });
      if (!response.ok) throw new Error("request failed");
      setRows(((await response.json()) as { items: Row[] }).items);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void load("GET"), 0);
    return () => clearTimeout(first);
  }, [load]);

  return (
    <section className="mt-8 space-y-3">
      <h2 className="text-lg font-semibold">{t.title}</h2>
      <p className="text-sm text-muted">{t.note}</p>
      <ul className="space-y-1">
        {rows.map((row) => (
          <li key={row.id} data-testid={`integration-${row.id}`} className="flex flex-wrap gap-3 text-sm">
            <span className="w-24 font-medium capitalize">{row.id}</span>
            <span>{t[row.mode]}</span>
            {row.status !== undefined && (
              <span>
                {t[row.status]}
                {row.code ? ` (${row.code})` : ""}
              </span>
            )}
          </li>
        ))}
      </ul>
      {failed && <p role="alert">{t.error}</p>}
      <button
        type="button"
        disabled={busy}
        className="rounded-md border border-line px-3 py-2 text-sm"
        onClick={() => void load("POST")}
      >
        {t.check}
      </button>
    </section>
  );
}