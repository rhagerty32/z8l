import { useAppPrefs } from "../appPrefs";
import { Icon } from "../icons";
import { formatShortcutLabel, getBinding } from "../shortcuts";
import type { WaitingStatus } from "../waiting";

export function waitingDismissLabel(status: WaitingStatus): string {
  return status === "dismissed" ? "Wait for a reply" : "Done waiting";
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
  const short = status === "dismissed" ? "Wait" : "Done";
  const title = hint ? `${label} (${hint})` : label;
  const on = status === "dismissed";

  if (prefs.waitingDismissControl === "icon") {
    return (
      <button
        className={
          on
            ? `${compact ? "icon-btn conv-hover-btn waiting-dismiss-icon" : "icon-btn waiting-dismiss-icon"} is-on`
            : compact
              ? "icon-btn conv-hover-btn waiting-dismiss-icon"
              : "icon-btn waiting-dismiss-icon"
        }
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
      className={["waiting-dismiss", compact ? "is-compact" : "", on ? "is-on" : ""].filter(Boolean).join(" ")}
      type="button"
      title={title}
      aria-label={label}
      aria-pressed={on}
      onClick={onClick}
    >
      <Icon name="noReply" size={compact ? 12 : 13} />
      <span>{short}</span>
    </button>
  );
}
