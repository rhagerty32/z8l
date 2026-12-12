import { useEffect, useState } from "react";
import { desktopAPI, type AppUpdateStatus } from "../desktopApi";
import { preferUpdateStatus, sidebarUpdateCard, type SidebarUpdateAction } from "../sidebarUpdate";
import { isUiPreviewEnv, updatePreview } from "../uiPreview";

/**
 * The update notice above the account row.
 * A focus check in the main process publishes `available`. Update downloads. Restart quits into the new build.
 */
export function SidebarUpdateCard() {
  const [status, setStatus] = useState<AppUpdateStatus | null>(() => updatePreview());
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const api = desktopAPI();
    let live = true;
    void api?.appVersion?.().then((info) => {
      if (live) setStatus((current) => current ?? info);
    });
    const cancel =
      api?.onUpdateStatus?.((next) => {
        setStatus(next);
        setPending(false);
      }) ?? (() => {});
    const preview = (event: Event) => {
      setStatus((event as CustomEvent<AppUpdateStatus>).detail);
      setPending(false);
    };
    if (isUiPreviewEnv()) window.addEventListener("z8l-preview-update", preview);
    return () => {
      live = false;
      cancel();
      if (isUiPreviewEnv()) window.removeEventListener("z8l-preview-update", preview);
    };
  }, []);

  const card = sidebarUpdateCard(status, pending);
  if (!card) return null;
  const button = card.button;

  async function act(action: SidebarUpdateAction) {
    const api = desktopAPI();
    try {
      if (action === "restart") {
        if (!api?.installUpdate) return;
        setPending(true);
        const next = await api.installUpdate();
        setStatus((current) => preferUpdateStatus(current, next));
        return;
      }
      if (!api?.checkForUpdates) return;
      setPending(true);
      const next = await api.checkForUpdates();
      setStatus((current) => preferUpdateStatus(current, next));
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not update.";
      setStatus((current) => ({
        phase: "error",
        version: current?.version ?? "",
        current: current?.current ?? "",
        packaged: current?.packaged ?? true,
        message,
      }));
    } finally {
      setPending(false);
    }
  }

  return (
    <div
      className="sidebar-update"
      role="region"
      aria-label="App update"
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="sidebar-update-title">{card.title}</div>
      <div className={card.warn ? "sidebar-update-detail is-warn" : "sidebar-update-detail"}>{card.detail}</div>
      {button ? (
        <button className="sidebar-update-btn" type="button" onClick={() => void act(button.action)}>
          {button.label}
        </button>
      ) : null}
      {card.bar ? (
        <div
          className={card.bar.fraction === null ? "update-progress is-indeterminate" : "update-progress"}
          role="progressbar"
          aria-label={card.bar.label}
          aria-valuemin={0}
          aria-valuemax={100}
          {...(card.bar.fraction === null ? {} : { "aria-valuenow": Math.round(card.bar.fraction * 100) })}
        >
          <span
            className="update-progress-fill"
            style={card.bar.fraction === null ? undefined : { transform: `scaleX(${card.bar.fraction})` }}
          />
        </div>
      ) : null}
    </div>
  );
}
