import type { ComponentPropsWithoutRef } from "react";
import type { Tone } from "@/lib/app-ui";

export type PillTone = "neutral" | "success" | "warning" | "danger" | "info";

const PILL_CLASSES: Readonly<Record<PillTone, string>> = {
  neutral: "border-line bg-bg text-muted",
  success: "border-success-line bg-success-bg text-success-fg",
  warning: "border-warning-line bg-warning-bg text-warning-fg",
  danger: "border-danger-line bg-danger-bg text-danger-fg",
  info: "border-info-line bg-info-bg text-info-fg",
};

/** Maps the tone names already used by app-ui helpers (orderTone, expiryBadge, debtBadges). */
export function pillTone(tone: Tone): PillTone {
  if (tone === "ok") return "success";
  return tone === "muted" ? "neutral" : tone;
}

/** A status label. The text is the caller's; data-* and other span attributes pass through. */
export function StatusPill({ tone = "neutral", className, ...props }: ComponentPropsWithoutRef<"span"> & { tone?: PillTone }) {
  const classes = `inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${PILL_CLASSES[tone]}`;
  return <span {...props} className={className === undefined ? classes : `${classes} ${className}`} />;
}
