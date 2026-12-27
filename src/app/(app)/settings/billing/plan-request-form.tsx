"use client";

import { useState, type FormEvent } from "react";
import { CARD_CLASS } from "@/components/app/ui";
import { fillTemplate } from "@/lib/i18n/auth-messages";
import type { PlanRequestMessages } from "@/lib/i18n/plan-request-messages";

export interface Draft {
  planCode: string | null;
  planName: string | null;
  addOns: string[];
}

interface Props {
  t: PlanRequestMessages;
  draft: Draft;
  options: ReadonlyArray<{ code: string; name: string }>;
  busy: boolean;
  onSubmit: (body: { planCode: string | null; addOns: string[]; note: string }) => void;
  onCancel: () => void;
}

export function PlanRequestForm({ t, draft, options, busy, onSubmit, onCancel }: Props) {
  const [addOns, setAddOns] = useState(draft.addOns);
  const [note, setNote] = useState("");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit({ planCode: draft.planCode, addOns, note });
  }

  return (
    <form onSubmit={submit} data-testid="plan-request-form" className={CARD_CLASS}>
      <h2 className="text-lg font-semibold">{t["form.title"]}</h2>
      <p className="text-sm">
        {draft.planName === null ? t["form.keepPlan"] : fillTemplate(t["form.plan"], { plan: draft.planName })}
      </p>
      {options.length === 0 ? null : (
        <fieldset className="flex flex-col gap-1 text-sm">
          <legend className="font-medium">{t["form.addOns"]}</legend>
          {options.map((option) => (
            <label key={option.code} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={addOns.includes(option.code)}
                onChange={(event) =>
                  setAddOns((current) =>
                    event.target.checked ? [...current, option.code] : current.filter((code) => code !== option.code),
                  )
                }
              />
              {option.name}
            </label>
          ))}
        </fieldset>
      )}
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">{t["form.note"]}</span>
        <textarea
          maxLength={1000}
          rows={3}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          data-testid="plan-request-note"
          className="rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent"
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          data-testid="plan-request-submit"
          disabled={busy || (draft.planCode === null && addOns.length === 0)}
          className="min-h-10 rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-accent-ink disabled:opacity-50"
        >
          {t["form.submit"]}
        </button>
        <button type="button" onClick={onCancel} className="min-h-10 rounded-lg border border-line px-3 py-2 text-sm font-medium">
          {t["form.cancel"]}
        </button>
      </div>
    </form>
  );
}
