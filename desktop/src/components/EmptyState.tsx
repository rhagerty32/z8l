import type { ReactNode } from "react";
import { Icon } from "../icons";

export type EmptyTone = "default" | "error" | "loading";

export function EmptyState({
  icon,
  title,
  detail,
  action,
  tone = "default",
  compact = false,
}: {
  icon?: Parameters<typeof Icon>[0]["name"];
  title: string;
  detail?: ReactNode;
  action?: ReactNode;
  tone?: EmptyTone;
  compact?: boolean;
}) {
  return (
    <div
      className={["empty-state", `is-${tone}`, compact ? "is-compact" : ""].filter(Boolean).join(" ")}
      role={tone === "error" ? "alert" : "status"}
    >
      {icon ? (
        <span className="empty-state-mark" aria-hidden>
          <Icon name={icon} size={compact ? 16 : 18} />
        </span>
      ) : null}
      <strong className="empty-state-title">{title}</strong>
      {detail ? <span className="empty-state-detail">{detail}</span> : null}
      {action ? <div className="empty-state-actions">{action}</div> : null}
    </div>
  );
}
