import type { OrderEventType, OrderStatus } from "@prisma/client";
import { fillTemplate } from "@/lib/i18n/auth-messages";

type Texts = Readonly<Record<string, string | undefined>>;

export interface EventLike {
  type: OrderEventType;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus | null;
  note: string | null;
}

/** The line shown in the status history for one event. A type without a label falls back to its code. */
export function eventText(event: EventLike, texts: Texts, statusLabel: (status: OrderStatus) => string): string {
  const template = texts[`event.${event.type}`] ?? event.type;
  if (event.type === "STATUS_CHANGE") {
    return fillTemplate(template, {
      from: event.fromStatus === null ? "" : statusLabel(event.fromStatus),
      to: event.toStatus === null ? "" : statusLabel(event.toStatus),
    });
  }
  if (event.type === "ASSIGNMENT") return fillTemplate(template, { note: event.note ?? "" });
  return event.note === null || event.note === "" ? template : `${template}: ${event.note}`;
}

/** The buttons of the status panel: only the steps that have a label. */
export function statusActionsOf(next: readonly OrderStatus[], texts: Texts): Array<{ status: OrderStatus; label: string }> {
  return next.flatMap((status) => {
    const label = texts[`statusAction.${status}`];
    return label === undefined ? [] : [{ status, label }];
  });
}

/** code -> text for the codes that have a text under `prefix`. */
export function pickByPrefix(texts: Texts, prefix: string, codes: readonly string[]): Record<string, string> {
  const picked: Record<string, string> = {};
  for (const code of codes) {
    const text = texts[`${prefix}${code}`];
    if (text !== undefined) picked[code] = text;
  }
  return picked;
}

export interface Choice {
  id: string;
  label: string;
}

/** The free choices plus the one already chosen: an assigned order counts as busy against itself, so it is not in the free list. */
export function withCurrent(free: readonly Choice[], current: { id: string | null; label: string | null }): Choice[] {
  if (current.id === null || free.some((choice) => choice.id === current.id)) return [...free];
  return [{ id: current.id, label: current.label ?? current.id }, ...free];
}