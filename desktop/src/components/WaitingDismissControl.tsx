import { useAppPrefs } from "../appPrefs";
import { Icon } from "../icons";
import { formatShortcutLabel, getBinding } from "../shortcuts";
import type { WaitingStatus } from "../waiting";

export function waitingDismissLabel(status: WaitingStatus): string {
  return status === "dismissed" ? "Wait for a reply" : "Done";
}

export function WaitingDismissControl({
  status,
  compact,
  onClick,
}: {
  status: WaitingStatus;
  compact?: boolean;
  onClick: () => void;
}) {
  const prefs = useAppPrefs();
  const hint = formatShortcutLabel(getBinding("dismissWaiting"));
  const label = waitingDismissLabel(status);
  const title = hint ? `${label} (${hint})` : label;
  const on = status === "dismissed";

  if (prefs.waitingDismissControl === "icon") {
    return (
      <button
        className={on ? `${compact ? "icon-btn conv-hover-btn" : "icon-btn"} is-on` : compact ? "icon-btn conv-hover-btn" : "icon-btn"}
        type="button"
        title={title}
        aria-label={label}
        aria-pressed={on}
        onClick={onClick}
      >
        <Icon name="noReply" size={compact ? 15 : 16} />
      </button>
    );
  }

  return (
    <button
      className={
        on
          ? compact
            ? "ghost-chip conv-waiting-done is-on"
            : "ghost-chip is-on"
          : compact
            ? "ghost-chip conv-waiting-done"
            : "ghost-chip"
      }
      type="button"
      title={title}
      aria-pressed={on}
      onClick={onClick}
    >
      {status === "dismissed" ? "Wait" : "Done"}
    </button>
  );
}
