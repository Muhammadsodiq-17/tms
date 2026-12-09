"use client";

import { useCallback, useEffect, useState } from "react";
import type { CurrencyMessages } from "@/lib/i18n/currency-messages";

interface RateRow {
  currency: string;
  rate: string | null;
  updatedAt: string | null;
  updatedByName: string | null;
}

interface HistoryRow {
  id: string;
  currency: string;
  oldRate: string | null;
  newRate: string;
  changedByName: string | null;
  changedAt: string;
}

const button = "rounded-md border border-line px-3 py-2 text-sm";
const JSON_HEADERS = { "content-type": "application/json" };

export function CurrencySettings({ m, canEdit }: { m: CurrencyMessages; canEdit: boolean }) {
  const [base, setBase] = useState("");
  const [rows, setRows] = useState<RateRow[]>([]);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [history, setHistory] = useState<HistoryRow[] | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    const response = await fetch("/api/currency/rates", { cache: "no-store" });
    if (!response.ok) return;
    const data = (await response.json()) as { baseCurrency: string; rates: RateRow[] };
    setBase(data.baseCurrency);
    setRows(data.rates);
    setInputs(Object.fromEntries(data.rates.map((row) => [row.currency, row.rate ?? ""])));
  }, []);

  const loadHistory = useCallback(async () => {
    const response = await fetch("/api/currency/history?limit=30", { cache: "no-store" });
    if (response.ok) setHistory(((await response.json()) as { items: HistoryRow[] }).items);
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    return () => clearTimeout(first);
  }, [load]);

  async function save(currency: string) {
    const response = await fetch("/api/currency/rates", {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify({ currency, rate: (inputs[currency] ?? "").trim() }),
    });
    if (response.ok) {
      setNotice(m.saved);
      await load();
      if (historyOpen) await loadHistory();
      return;
    }
    setNotice(response.status === 400 ? m["error.invalid"] : response.status === 403 ? m["error.forbidden"] : m.error);
  }

  async function toggleHistory() {
    if (historyOpen) {
      setHistoryOpen(false);
      return;
    }
    setHistoryOpen(true);
    await loadHistory();
  }

  return (
    <div className="space-y-6">
      <p role="status">{notice}</p>
      <p>
        {m.base}: <strong data-testid="base-currency">{base}</strong>
      </p>
      <p className="text-sm">{m.hint}</p>
      {!canEdit && <p className="text-sm">{m.readonly}</p>}

      <ul className="space-y-4">
        {rows.map((row) => (
          <li key={row.currency}>
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void save(row.currency);
              }}
            >
              <label htmlFor={`rate-${row.currency}`} className="font-medium">
                1 {row.currency} =
              </label>
              <input
                id={`rate-${row.currency}`}
                data-testid={`rate-input-${row.currency}`}
                inputMode="decimal"
                maxLength={40}
                value={inputs[row.currency] ?? ""}
                disabled={!canEdit}
                onChange={(event) => setInputs((current) => ({ ...current, [row.currency]: event.target.value }))}
                className="rounded-md border border-line bg-bg px-3 py-2 text-sm"
              />
              <span>{base}</span>
              {canEdit && (
                <button type="submit" data-testid={`rate-save-${row.currency}`} className={button}>
                  {m.save}
                </button>
              )}
            </form>
            <p className="text-sm">
              {row.updatedAt === null
                ? m.never
                : `${m.updated}: ${new Date(row.updatedAt).toLocaleString()}${row.updatedByName === null ? "" : ` · ${row.updatedByName}`}`}
            </p>
          </li>
        ))}
      </ul>

      <section className="space-y-2">
        <button type="button" data-testid="history-toggle" className={button} onClick={() => void toggleHistory()}>
          {historyOpen ? m["history.hide"] : m["history.show"]}
        </button>
        {historyOpen && history !== null && (
          <div>
            <h2 className="font-semibold">{m["history.title"]}</h2>
            {history.length === 0 ? (
              <p>{m["history.empty"]}</p>
            ) : (
              <ul data-testid="history-list" className="divide-y divide-line rounded-md border border-line">
                {history.map((item) => (
                  <li key={item.id} className="px-3 py-2 text-sm">
                    {item.currency}: {item.oldRate ?? "—"} → {item.newRate} · {item.changedByName ?? "—"} ·{" "}
                    {new Date(item.changedAt).toLocaleString()}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
    </div>
  );
}