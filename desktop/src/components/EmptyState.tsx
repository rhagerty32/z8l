import type { ReactNode } from "react";
import { Icon } from "../icons";

export type EmptyTone = "default" | "error" | "loading";
export type EmptyAlign = "center" | "start";

export function EmptyState({
  icon,
  kicker,
  title,
  detail,
  action,
  hint,
  tone = "default",
  compact = false,
  quiet = false,
  align = "center",
  well = false,
}: {
  icon?: Parameters<typeof Icon>[0]["name"];
  kicker?: string;
  title: string;
  detail?: ReactNode;
  action?: ReactNode;
  hint?: ReactNode;
  tone?: EmptyTone;
  compact?: boolean;
  quiet?: boolean;
  align?: EmptyAlign;
  well?: boolean;
}) {
  return (
    <div
      className={[
        "empty-state",
        `is-${tone}`,
        compact ? "is-compact" : "",
        quiet ? "is-quiet" : "",
        align === "start" ? "is-start" : "",
        well ? "is-well" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      role={tone === "error" ? "alert" : "status"}
    >
      {icon && !quiet ? (
        <span className="empty-state-mark" aria-hidden>
          <Icon name={icon} size={compact ? 15 : 17} />
        </span>
      ) : null}
      {kicker ? <span className="empty-state-kicker">{kicker}</span> : null}
      <strong className="empty-state-title">{title}</strong>
      {detail ? <span className="empty-state-detail">{detail}</span> : null}
      {action ? <div className="empty-state-actions">{action}</div> : null}
      {hint ? <div className="empty-state-hint">{hint}</div> : null}
    </div>
  );
}
