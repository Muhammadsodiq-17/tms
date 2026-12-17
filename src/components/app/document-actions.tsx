"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { documentErrorText, type DocumentMessages } from "@/lib/i18n/document-messages";

const MAX_BYTES = 10 * 1024 * 1024;
const FIELD =
  "h-10 rounded-lg border border-line bg-bg px-3 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent";

export interface Choice {
  value: string;
  label: string;
}

interface UploadProps {
  messages: DocumentMessages;
  types: readonly Choice[];
  orders: readonly Choice[];
  vehicles: readonly Choice[];
  drivers: readonly Choice[];
  clients: readonly Choice[];
}

async function errorCodeOf(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as { error?: { code?: string } };
    return body.error?.code ?? null;
  } catch {
    return null;
  }
}

function LinkSelect({ name, label, none, choices }: { name: string; label: string; none: string; choices: readonly Choice[] }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium">{label}</span>
      <select name={name} defaultValue="" data-testid={`doc-${name}`} className={FIELD}>
        <option value="">{none}</option>
        {choices.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function DocumentUpload({ messages: m, types, orders, vehicles, drivers, clients }: UploadProps) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const form = event.currentTarget;
    const source = new FormData(form);
    const file = source.get("file");
    setDone(false);
    if (!(file instanceof File) || file.size === 0) return setError(m["documents.error.FILE_REQUIRED"]);
    if (file.size > MAX_BYTES) return setError(m["documents.error.FILE_TOO_LARGE"]);

    // Only filled fields are sent: the server refuses empty ids.
    const body = new FormData();
    body.set("file", file);
    for (const name of ["type", "title", "expiresAt", "notes", "orderId", "vehicleId", "driverId", "clientId"]) {
      const value = source.get(name);
      if (typeof value === "string" && value.trim() !== "") body.set(name, value.trim());
    }
    body.set("required", source.get("required") === "on" ? "true" : "false");

    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/documents", { method: "POST", body });
      if (!response.ok) {
        setError(documentErrorText(m, await errorCodeOf(response)));
        return;
      }
      formRef.current?.reset();
      setDone(true);
      router.refresh();
    } catch {
      setError(m["documents.error.generic"]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form ref={formRef} onSubmit={(event) => void submit(event)} data-testid="doc-upload" className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-5">
      <div>
        <h2 className="text-lg font-semibold">{m["documents.upload.title"]}</h2>
        <p className="text-sm text-muted">{m["documents.upload.hint"]}</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{m["documents.field.type"]}</span>
          <select name="type" defaultValue={types[0]?.value} data-testid="doc-type" className={FIELD}>
            {types.map((type) => (
              <option key={type.value} value={type.value}>
                {type.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{m["documents.field.title"]}</span>
          <input name="title" required minLength={2} maxLength={120} data-testid="doc-title" className={FIELD} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{m["documents.field.file"]}</span>
          <input name="file" type="file" required accept="application/pdf,image/jpeg,image/png" data-testid="doc-file" className="text-sm" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{m["documents.field.expiresAt"]}</span>
          <input name="expiresAt" type="date" data-testid="doc-expires" className={FIELD} />
        </label>
        <LinkSelect name="orderId" label={m["documents.field.order"]} none={m["documents.field.none"]} choices={orders} />
        <LinkSelect name="vehicleId" label={m["documents.field.vehicle"]} none={m["documents.field.none"]} choices={vehicles} />
        <LinkSelect name="driverId" label={m["documents.field.driver"]} none={m["documents.field.none"]} choices={drivers} />
        <LinkSelect name="clientId" label={m["documents.field.client"]} none={m["documents.field.none"]} choices={clients} />
      </div>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">{m["documents.field.notes"]}</span>
        <input name="notes" maxLength={1000} className={FIELD} />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input name="required" type="checkbox" />
        {m["documents.field.required"]}
      </label>
      {error === null ? null : (
        <p role="alert" data-testid="doc-error" className="text-sm font-medium text-danger-fg">
          {error}
        </p>
      )}
      {done ? (
        <p role="status" data-testid="doc-done" className="text-sm">
          {m["documents.upload.done"]}
        </p>
      ) : null}
      <button type="submit" disabled={busy} data-testid="doc-submit" className="h-11 w-fit rounded-lg bg-accent px-5 font-semibold text-accent-ink disabled:opacity-60">
        {busy ? m["documents.upload.busy"] : m["documents.upload.submit"]}
      </button>
    </form>
  );
}

export function DeleteDocumentButton({ id, messages: m }: { id: string; messages: DocumentMessages }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function remove(): Promise<void> {
    if (!window.confirm(m["documents.delete.confirm"])) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/documents/${id}`, { method: "DELETE" });
      if (response.ok) router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <button type="button" disabled={busy} onClick={() => void remove()} data-testid="doc-delete" className="text-sm text-muted underline underline-offset-2 hover:text-ink">
      {m["documents.delete"]}
    </button>
  );
}
