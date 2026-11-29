"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiErrorText, parseApiFailure, type ErrorMessages } from "@/lib/app-ui";

interface ArchiveButtonProps {
  endpoint: string;
  isActive: boolean;
  archiveLabel: string;
  restoreLabel: string;
  errors: ErrorMessages;
  testId: string;
}

export function ArchiveButton({ endpoint, isActive, archiveLabel, restoreLabel, errors, testId }: ArchiveButtonProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle(): Promise<void> {
    setError(null);
    setPending(true);
    try {
      const response = await fetch(endpoint, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ isActive: !isActive }),
      });
      if (response.ok) {
        router.refresh();
        return;
      }
      let data: unknown = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }
      setError(apiErrorText(errors, parseApiFailure(data)));
    } catch {
      setError(apiErrorText(errors, { code: "NETWORK" }));
    } finally {
      setPending(false);
    }
  }

  return (
    <span className="inline-flex flex-col gap-1">
      <button
        type="button"
        data-testid={`${testId}-toggle`}
        disabled={pending}
        onClick={() => void toggle()}
        className="text-sm font-medium text-muted underline underline-offset-2 hover:text-ink disabled:opacity-60"
      >
        {isActive ? archiveLabel : restoreLabel}
      </button>
      {error === null ? null : (
        <span role="alert" data-testid={`${testId}-error`} className="text-xs text-red-700 dark:text-red-300">
          {error}
        </span>
      )}
    </span>
  );
}