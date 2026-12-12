"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useHydrated } from "@/lib/use-hydrated";

export interface InviteText {
  title: string;
  name: string;
  contact: string;
  role: string;
  send: string;
  sent: string;
  emailFailed: string;
  inUse: string;
  invalid: string;
  failed: string;
}

const INPUT = "h-11 w-full rounded-lg border border-line bg-bg px-3 text-sm text-ink";

export function InviteForm({ text, roles }: { text: InviteText; roles: ReadonlyArray<{ value: string; label: string }> }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const contact = String(data.get("contact")).trim();
    setPending(true);
    setNotice(null);

    const response = await fetch("/api/company/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        fullName: String(data.get("fullName")),
        role: String(data.get("role")),
        ...(contact.includes("@") ? { email: contact } : { phone: contact.replace(/[\s()-]/g, "") }),
      }),
    }).catch(() => null);
    setPending(false);

    if (!response?.ok) {
      setNotice(response?.status === 409 ? text.inUse : response?.status === 400 ? text.invalid : text.failed);
      return;
    }
    const body = (await response.json()) as { emailSent: boolean | null };
    setNotice(body.emailSent === false ? text.emailFailed : text.sent);
    form.reset();
    router.refresh();
  }

  return (
    <form onSubmit={(event) => void submit(event)} data-testid="invite-form" className="space-y-3 rounded-2xl border border-line bg-surface p-4">
      <h2 className="font-semibold">{text.title}</h2>
      <label className="block text-sm">
        {text.name}
        <input name="fullName" required minLength={2} maxLength={120} className={INPUT} />
      </label>
      <label className="block text-sm">
        {text.contact}
        <input name="contact" required maxLength={254} className={INPUT} />
      </label>
      <label className="block text-sm">
        {text.role}
        <select name="role" className={INPUT}>
          {roles.map((role) => (
            <option key={role.value} value={role.value}>
              {role.label}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" disabled={!hydrated || pending} className="h-11 rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink disabled:opacity-50">
        {text.send}
      </button>
      {notice === null ? null : (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
    </form>
  );
}