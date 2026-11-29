"use client";

import { useState } from "react";

export function LogoutButton({ label }: { label: string }) {
  const [pending, setPending] = useState(false);

  async function logout(): Promise<void> {
    setPending(true);
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
    } finally {
      window.location.assign("/login");
    }
  }

  return (
    <button
      type="button"
      data-testid="logout"
      disabled={pending}
      onClick={() => void logout()}
      className="h-9 rounded-lg border border-line px-3 text-sm hover:border-ink disabled:opacity-60"
    >
      {label}
    </button>
  );
}