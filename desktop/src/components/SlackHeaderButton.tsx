import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import slackIcon from "../assets/slack.png";
import { openPluginModal, pluginModalSnapshot, subscribePluginModal } from "../pluginModal";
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
}: {
  conversation: Conversation;
  messages: Message[];
  state: Pick<AppState, "people">;
}) {
  const slack = useSlack();
  const previewSeed = useRef(isUiPreviewEnv() ? slackPreview() : null).current;
  const seeded = previewSeed != null && previewSeed.mode !== "off";
  const modal = useSyncExternalStore(subscribePluginModal, pluginModalSnapshot);
  const open = modal?.kind === "slack" && modal.conversationId === conversation.id;
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    void refreshSlackStatus();
  }, []);

  useLayoutEffect(() => {
    const mode = previewSeed?.mode;
    if (mode !== "home" && mode !== "focus" && mode !== "attach") return;
    openPluginModal({ kind: "slack", conversationId: conversation.id, restore: triggerRef.current });
  }, [conversation.id, previewSeed]);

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
        onClick={() => openPluginModal({ kind: "slack", conversationId: conversation.id, restore: triggerRef.current })}
      >
        <img src={slackIcon} alt="" width={18} height={18} draggable={false} />
      </button>
    </>
  );
}
