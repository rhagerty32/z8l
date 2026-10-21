import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";

type HintButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  [key: `data-${string}`]: string | number | undefined;
};
import { Icon } from "../icons";
import { ShortcutKeys, Keycaps } from "./ShortcutHint";
import type { ShortcutBinding } from "../shortcuts";

export type EmptyTone = "default" | "error" | "loading";
export type EmptyAlign = "center" | "start";

export function EmptyState({
  id,
  className,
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
  id?: string;
  className?: string;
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
      id={id}
      className={[
        "empty-state",
        `is-${tone}`,
        compact ? "is-compact" : "",
        quiet ? "is-quiet" : "",
        align === "start" ? "is-start" : "",
        well ? "is-well" : "",
        className ?? "",
      ]
        .filter(Boolean)
        .join(" ")}
      role="status"
      aria-live="polite"
      aria-atomic="true"
      aria-busy={tone === "loading" ? true : undefined}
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

/** Focusable next step. Keycaps come from the shared shortcut component. */
export function SurfaceHint({
  label,
  binding,
  parts,
  onClick,
  buttonRef,
  buttonProps,
}: {
  label: string;
  binding?: ShortcutBinding;
  parts?: string[];
  onClick: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
  buttonProps?: HintButtonProps;
}) {
  const keys = parts && parts.length > 0 ? parts : null;
  const { className: extraClass, ...rest } = buttonProps ?? {};
  return (
    <button
      {...rest}
      ref={buttonRef}
      className={["surface-hint", "empty-connect", extraClass ?? ""].filter(Boolean).join(" ")}
      type="button"
      onClick={onClick}
    >
      {keys ? <Keycaps parts={keys} /> : binding ? <ShortcutKeys binding={binding} /> : null}
      <span>{label}</span>
    </button>
  );
}

/** Row skeletons matched to a conversation row: 7px + 19.5px title + 1px + 16.2px snippet + 8px + 1px border. */
export function ListSkeleton({ label }: { label: string }) {
  return (
    <div className="list-skeleton" role="status" aria-live="polite" aria-atomic="true" aria-busy="true" aria-label={label}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: 8 }, (_, index) => (
        <div className="list-skeleton-row" key={index} aria-hidden>
          <span className="list-skeleton-line is-title" />
          <span className="list-skeleton-line is-meta" />
        </div>
      ))}
    </div>
  );
}
