import { useEffect, useLayoutEffect, useRef, useState } from "react";
import slackIcon from "../assets/slack.png";
import { refreshSlackStatus, useSlack } from "../slackStore";
import type { AppState } from "../store";
import type { Conversation, Message } from "../types";
import { isUiPreviewEnv, slackPreview, slackPreviewOpener } from "../uiPreview";
import { restoreContextMenuFocus } from "./ContextMenu";
import { lazyView } from "./lazyView";

/** The send popover is large, so it loads on first open. The trigger stays eager. */
const SlackSendPopover = lazyView(() => import("./SlackSend"), "SlackSendPopover");

export const preloadSlackSend = SlackSendPopover.preload;

export function SlackHeaderButton({
  conversation,
  messages,
  state,
}: {
  conversation: Conversation;
  messages: Message[];
  state: Pick<AppState, "people">;
}) {
  const slack = useSlack();
  const previewSeed = useRef(isUiPreviewEnv() ? slackPreview() : null).current;
  const seeded = previewSeed != null && previewSeed.mode !== "off";
  const [open, setOpen] = useState(
    () => previewSeed?.mode === "home" || previewSeed?.mode === "focus" || previewSeed?.mode === "attach",
  );
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    void refreshSlackStatus();
  }, []);

  const close = (restore: boolean) => {
    setOpen(false);
    if (!restore) return;
    restoreContextMenuFocus(triggerRef.current ?? slackPreviewOpener(document));
  };

  useLayoutEffect(() => {
    if (previewSeed?.mode !== "return") return;
    restoreContextMenuFocus(triggerRef.current ?? slackPreviewOpener(document));
  }, [previewSeed, slack.configured]);

  if (!slack.configured && !seeded) return null;

  return (
    <>
      <button
        ref={triggerRef}
        className="icon-btn slack-header-btn"
        type="button"
        data-slack-opener=""
        title="Send to Slack"
        aria-label="Send to Slack"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <img src={slackIcon} alt="" width={18} height={18} />
      </button>
      {open ? (
        <SlackSendPopover
          conversation={conversation}
          messages={messages}
          state={state}
          triggerRef={triggerRef}
          onClose={close}
        />
      ) : null}
    </>
  );
}
