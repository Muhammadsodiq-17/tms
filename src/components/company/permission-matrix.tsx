"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

interface Cell {
  role: string;
  area: string;
  action: string;
  allowed: boolean;
}

interface Matrix {
  roles: string[];
  areas: string[];
  actions: string[];
  matrix: Cell[];
}

export interface MatrixText {
  hint: string;
  save: string;
  saved: string;
  failed: string;
  loading: string;
  roles: Record<string, string>;
  areas: Record<string, string>;
  actions: Record<string, string>;
}

const keyOf = (cell: Omit<Cell, "allowed">): string => `${cell.role}|${cell.area}|${cell.action}`;

export function PermissionMatrix({ text }: { text: MatrixText }) {
  const router = useRouter();
  const [data, setData] = useState<Matrix | null>(null);
  const [role, setRole] = useState("MANAGER");
  const [changes, setChanges] = useState<Record<string, Cell>>({});
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/permissions", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (response.ok) setData((await response.json()) as Matrix);
        else setNotice(text.failed);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [text.failed]);

  if (data === null) return <p role="status">{notice ?? text.loading}</p>;

  const saved = new Map(data.matrix.map((cell) => [keyOf(cell), cell.allowed] as const));
  const dirty = Object.values(changes);

  function toggle(cell: Cell): void {
    setNotice(null);
    setChanges((current) => {
      const next = { ...current };
      if (saved.get(keyOf(cell)) === cell.allowed) delete next[keyOf(cell)];
      else next[keyOf(cell)] = cell;
      return next;
    });
  }

  async function save(): Promise<void> {
    setPending(true);
    const response = await fetch("/api/permissions", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ changes: dirty }),
    }).catch(() => null);
    setPending(false);
    if (!response?.ok) {
      setNotice(text.failed);
      return;
    }
    const body = (await response.json()) as { matrix: Cell[] };
    setData((current) => (current === null ? null : { ...current, matrix: body.matrix }));
    setChanges({});
    setNotice(text.saved);
    router.refresh();
  }

  return (
    <div data-testid="permission-matrix" className="space-y-3">
      <p className="text-sm text-muted">{text.hint}</p>
      <div className="flex gap-2 overflow-x-auto">
        {data.roles
          .filter((item) => item !== "OWNER")
          .map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={item === role}
              onClick={() => setRole(item)}
              className={`h-11 whitespace-nowrap rounded-full border px-4 text-sm font-semibold ${
                item === role ? "border-accent bg-accent text-accent-ink" : "border-line"
              }`}
            >
              {text.roles[item]}
            </button>
          ))}
      </div>
      <ul className="space-y-2">
        {data.areas.map((area) => (
          <li key={area} className="rounded-2xl border border-line bg-surface p-3">
            <p className="font-semibold">{text.areas[area]}</p>
            <div className="flex flex-wrap gap-4">
              {data.actions.map((action) => {
                const key = keyOf({ role, area, action });
                const checked = changes[key]?.allowed ?? saved.get(key) ?? false;
                return (
                  <label key={action} className="flex min-h-11 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={pending}
                      data-testid={`perm-${role}-${area}-${action}`}
                      onChange={() => toggle({ role, area, action, allowed: !checked })}
                      className="h-5 w-5"
                    />
                    {text.actions[action]}
                  </label>
                );
              })}
            </div>
          </li>
        ))}
      </ul>
      <button
        type="button"
        disabled={pending || dirty.length === 0}
        onClick={() => void save()}
        className="h-11 rounded-full bg-accent px-5 text-sm font-semibold text-accent-ink disabled:opacity-50"
      >
        {text.save} ({dirty.length})
      </button>
      {notice === null ? null : (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
    </div>
  );
}