"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { apiErrorText, parseApiFailure, type ErrorMessages } from "@/lib/app-ui";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import { useHydrated } from "@/lib/use-hydrated";

interface ImportPanelProps {
  labels: {
    help: string;
    template: string;
    choose: string;
    upload: string;
    uploading: string;
    summary: string;
    skip: string;
    commit: string;
    committing: string;
    done: string;
    row: string;
    ok: string;
  };
  rowErrors: Readonly<Record<string, string>>;
  errors: ErrorMessages;
}

interface Preview {
  jobId: string;
  total: number;
  valid: number;
  invalid: number;
  errors: Array<{ row: number; field: string; code: string }>;
  rows: Array<{ row: number; ok: boolean; type: string; client: string; route: string; pickup: string }>;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export function ImportPanel({ labels, rowErrors, errors }: ImportPanelProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [skipInvalid, setSkipInvalid] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<number | null>(null);

  async function upload(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (file === null) return;
    setError(null);
    setPreview(null);
    setCreated(null);
    setPending(true);
    try {
      const form = new FormData();
      form.set("file", file);
      const response = await fetch("/api/orders/import/preview", { method: "POST", body: form });
      const data = await readJson(response);
      if (response.ok) setPreview(data as Preview);
      else setError(apiErrorText(errors, parseApiFailure(data)));
    } catch {
      setError(apiErrorText(errors, { code: "NETWORK" }));
    } finally {
      setPending(false);
    }
  }

  async function commit(): Promise<void> {
    if (preview === null) return;
    setError(null);
    setPending(true);
    try {
      const response = await fetch("/api/orders/import/commit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jobId: preview.jobId, skipInvalid }),
      });
      const data = await readJson(response);
      if (response.ok) {
        setCreated((data as { created: number }).created);
        setPreview(null);
        router.refresh();
      } else setError(apiErrorText(errors, parseApiFailure(data)));
    } catch {
      setError(apiErrorText(errors, { code: "NETWORK" }));
    } finally {
      setPending(false);
    }
  }

  const rowErrorList = preview === null ? [] : preview.errors;
  const canCommit = preview !== null && preview.valid > 0 && (preview.invalid === 0 || skipInvalid);

  return (
    <section data-testid="import-panel" data-ready={hydrated ? "true" : "false"} className="space-y-4 rounded-2xl border border-line bg-surface p-5">
      <p className="text-sm text-muted">{labels.help}</p>
      <a href="/api/orders/import/template" data-testid="import-template" className="inline-block text-sm font-semibold underline underline-offset-2">
        {labels.template}
      </a>
      <form onSubmit={(event) => void upload(event)} className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{labels.choose}</span>
          <input data-testid="import-file" type="file" accept=".xlsx" onChange={(event) => setFile(event.target.files?.[0] ?? null)} className="text-sm" />
        </label>
        <button type="submit" data-testid="import-upload" disabled={pending || file === null} className="h-10 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink disabled:opacity-60">
          {pending && preview === null ? labels.uploading : labels.upload}
        </button>
      </form>

      {error === null ? null : (
        <p role="alert" data-testid="import-error" className="rounded-lg border border-line bg-bg px-3 py-2 text-sm">
          {error}
        </p>
      )}
      {created === null ? null : (
        <p role="status" data-testid="import-done" className="text-sm font-medium">
          {fillTemplate(labels.done, { count: created })}
        </p>
      )}

      {preview === null ? null : (
        <div className="space-y-3" data-testid="import-preview">
          <p className="text-sm font-medium" data-testid="import-summary">
            {fillTemplate(labels.summary, { total: preview.total, valid: preview.valid, invalid: preview.invalid })}
          </p>
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="min-w-full text-sm">
              <tbody>
                {preview.rows.map((entry) => (
                  <tr key={entry.row} data-testid="import-row" className="border-b border-line last:border-b-0">
                    <th scope="row" className="px-3 py-2 text-left font-medium">
                      {fillTemplate(labels.row, { row: entry.row })}
                    </th>
                    <td className="px-3 py-2">{entry.type}</td>
                    <td className="px-3 py-2">{entry.client}</td>
                    <td className="px-3 py-2">{entry.route}</td>
                    <td className="px-3 py-2">{entry.pickup}</td>
                    <td className="px-3 py-2">
                      {entry.ok ? (
                        labels.ok
                      ) : (
                        <ul>
                          {rowErrorList
                            .filter((item) => item.row === entry.row)
                            .map((item) => (
                              <li key={`${item.field}-${item.code}`} data-testid="import-row-error">
                                {item.field}: {rowErrors[item.code] ?? rowErrors.INVALID_VALUE}
                              </li>
                            ))}
                        </ul>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.invalid > 0 ? (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="import-skip" checked={skipInvalid} onChange={(event) => setSkipInvalid(event.target.checked)} />
              {labels.skip}
            </label>
          ) : null}
          <button type="button" data-testid="import-commit" disabled={pending || !canCommit} onClick={() => void commit()} className="h-10 rounded-lg bg-accent px-5 text-sm font-semibold text-accent-ink disabled:opacity-60">
            {pending ? labels.committing : labels.commit}
          </button>
        </div>
      )}
    </section>
  );
}