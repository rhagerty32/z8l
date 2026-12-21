import { Plug } from "lucide-react";
import { useSyncExternalStore } from "react";
import gohighlevelIcon from "../assets/gohighlevel.svg";
import grokBotIcon from "../assets/grokbot.png";
import linearIcon from "../assets/linear.svg";
import museIcon from "../assets/muse.svg";
import slackIcon from "../assets/slack.png";
import ticktickIcon from "../assets/ticktick.svg";
import { closePluginModal, openPluginModal, pluginModalSnapshot, subscribePluginModal, type PluginKind } from "../pluginModal";
import { usePluginHeaderOrder, type PluginHeaderId } from "../pluginHeaderOrder";
import { getState, subscribe } from "../store";
import { restoreContextMenuFocus, MenuItem, MenuSubmenu } from "./ContextMenu";
import { GoHighLevelPopover } from "./GoHighLevelSend";
import { GrokBotSendModal } from "./GrokBotSend";
import { LinearPopover } from "./LinearSend";
import { MuseSendModal } from "./MuseSend";
import { SlackSendPopover } from "./SlackSend";
import { TickTickPopover } from "./TickTickSend";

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
  if (request.kind === "muse") {
    return (
      <MuseSendModal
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
  if (request.kind === "ticktick") {
    return (
      <TickTickPopover
        conversation={conversation}
        messages={messages}
        triggerRef={{ current: restore }}
        onClose={() => finish(true, restore)}
      />
    );
  }
  if (request.kind === "gohighlevel") {
    return (
      <GoHighLevelPopover
        conversation={conversation}
        messages={messages}
        triggerRef={{ current: restore }}
        onClose={() => finish(true, restore)}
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
  const order = usePluginHeaderOrder();
  const items: Record<PluginHeaderId, { label: string; icon: string }> = {
    grok: { label: "Grok Bot", icon: grokBotIcon },
    muse: { label: "Muse", icon: museIcon },
    slack: { label: "Slack", icon: slackIcon },
    linear: { label: "Linear", icon: linearIcon },
    ticktick: { label: "TickTick", icon: ticktickIcon },
    gohighlevel: { label: "GoHighLevel", icon: gohighlevelIcon },
  };
  return (
    <MenuSubmenu label="Plugins" icon={<Plug size={14} strokeWidth={1.75} />}>
      {order.map((id) => (
        <MenuItem key={id} icon={<PluginLogo src={items[id].icon} />} onClick={() => open(id)}>
          {items[id].label}
        </MenuItem>
      ))}
    </MenuSubmenu>
  );
}
