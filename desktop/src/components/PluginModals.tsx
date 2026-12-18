import { Plug } from "lucide-react";
import { useSyncExternalStore } from "react";
import grokBotIcon from "../assets/grokbot.png";
import linearIcon from "../assets/linear.svg";
import slackIcon from "../assets/slack.png";
import { closePluginModal, openPluginModal, pluginModalSnapshot, subscribePluginModal, type PluginKind } from "../pluginModal";
import { getState, subscribe } from "../store";
import { restoreContextMenuFocus, MenuItem, MenuSubmenu } from "./ContextMenu";
import { GrokBotSendModal } from "./GrokBotSend";
import { LinearPopover } from "./LinearSend";
import { SlackSendPopover } from "./SlackSend";

function finish(restore: boolean, target: HTMLElement | null) {
  closePluginModal();
  if (restore && target?.isConnected) restoreContextMenuFocus(target);
}

export function PluginModalsHost() {
  const request = useSyncExternalStore(subscribePluginModal, pluginModalSnapshot);
  const state = useSyncExternalStore(subscribe, getState);
  if (!request) return null;
  const conversation = state.conversations.find((item) => item.id === request.conversationId);
  if (!conversation) return null;
  const messages = state.messages[conversation.id] ?? [];
  const restore = request.restore;
  if (request.kind === "grok") {
    return (
      <GrokBotSendModal
        conversation={conversation}
        triggerRef={{ current: restore }}
        onClose={(back) => finish(back, restore)}
      />
    );
  }
  if (request.kind === "slack") {
    return (
      <SlackSendPopover
        conversation={conversation}
        messages={messages}
        state={state}
        triggerRef={{ current: restore }}
        onClose={(back) => finish(back, restore)}
      />
    );
  }
  return (
    <LinearPopover
      conversation={conversation}
      messages={messages}
      triggerRef={{ current: restore }}
      onClose={() => finish(true, restore)}
    />
  );
}

function PluginLogo({ src }: { src: string }) {
  return <img className="menu-plugin-logo" src={src} alt="" width={14} height={14} />;
}

export function PluginMenuItems({
  conversationId,
  restore,
  onClose,
}: {
  conversationId: string;
  restore: HTMLElement | null;
  onClose: () => void;
}) {
  const open = (kind: PluginKind) => {
    openPluginModal({ kind, conversationId, restore });
    onClose();
  };
  return (
    <MenuSubmenu label="Plugins" icon={<Plug size={14} strokeWidth={1.75} />}>
      <MenuItem icon={<PluginLogo src={grokBotIcon} />} onClick={() => open("grok")}>
        Grok Bot
      </MenuItem>
      <MenuItem icon={<PluginLogo src={linearIcon} />} onClick={() => open("linear")}>
        Linear
      </MenuItem>
      <MenuItem icon={<PluginLogo src={slackIcon} />} onClick={() => open("slack")}>
        Slack
      </MenuItem>
    </MenuSubmenu>
  );
}
