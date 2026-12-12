"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CURRENCIES, type CurrencyCode } from "@/lib/money";

export function CurrencySwitcher({
  current,
  label,
  errorText,
}: {
  current: CurrencyCode;
  label: string;
  errorText: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState<CurrencyCode>(current);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function save(next: CurrencyCode): Promise<void> {
    const previous = value;
    setValue(next);
    setPending(true);
    setFailed(false);
    const response = await fetch("/api/me/preferences", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ currencyView: next }),
    }).catch(() => null);
    setPending(false);
    if (response?.ok) {
      router.refresh();
      return;
    }
    setValue(previous);
    setFailed(true);
  }

  return (
    <div className="flex items-center gap-2">
      <select
        aria-label={label}
        data-testid="currency-switcher"
        value={value}
        disabled={pending}
        onChange={(event) => void save(event.target.value as CurrencyCode)}
        className="h-11 rounded-full border border-line bg-bg px-3 text-sm font-semibold text-ink"
      >
        {CURRENCIES.map((code) => (
          <option key={code} value={code}>
            {code}
          </option>
        ))}
      </select>
      {failed ? (
        <span role="alert" className="text-xs">
          {errorText}
        </span>
      ) : null}
    </div>
  );
}