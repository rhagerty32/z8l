import { labelSwatch } from "../labelStorage";
import type { GmailLabel } from "../types";
import type { CSSProperties } from "react";

export function LabelTagIcon({ label, size = 10 }: { label: GmailLabel; size?: number }) {
  const swatch = labelSwatch(label);
  return (
    <svg
      className="label-tag"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill={swatch}
      style={{ fill: swatch, color: swatch, "--label-color": swatch } as CSSProperties}
      aria-hidden
    >
      <title>{label.name}</title>
      <path
        d="M2.4 2.2h6.1c.3 0 .6.1.8.4l4.3 4.4c.5.5.5 1.3 0 1.8l-4.6 4.6c-.5.5-1.3.5-1.8 0L2.8 9.1c-.2-.2-.4-.5-.4-.8V3c0-.4.4-.8.8-.8Zm3.2 4.3a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4Z"
        fill={swatch}
      />
    </svg>
  );
}

export function ConversationLabelMarks({
  labels,
  size = 10,
  limit = 4,
}: {
  labels: GmailLabel[];
  size?: number;
  limit?: number;
}) {
  if (labels.length === 0) return null;
  const shown = labels.slice(0, limit);
  return (
    <span className="label-marks" aria-label={labels.map((label) => label.name).join(", ")}>
      {shown.map((label) => (
        <LabelTagIcon key={label.id} label={label} size={size} />
      ))}
    </span>
  );
}
