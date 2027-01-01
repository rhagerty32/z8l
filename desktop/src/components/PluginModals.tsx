import { Plug } from "lucide-react";
import { useRef, useSyncExternalStore } from "react";
import gohighlevelIcon from "../assets/gohighlevel.svg";
import grokBotIcon from "../assets/grokbot.png";
import linearIcon from "../assets/linear.svg";
import museIcon from "../assets/muse.svg";
import slackIcon from "../assets/slack.png";
import ticktickIcon from "../assets/ticktick.svg";
import { closePluginModal, openPluginModal, pluginModalSnapshot, subscribePluginModal, type PluginKind, type PluginModalRequest } from "../pluginModal";
import { usePluginHeaderOrder, type PluginHeaderId } from "../pluginHeaderOrder";
import { useActivePlugins } from "../pluginActive";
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
  // Snapshot at open: background sync must not swap the payload under an open
  // modal, and the thread vanishing from the list must not silently unmount it.
  const frozen = useRef<{ key: string; conversation: (typeof state.conversations)[number]; messages: typeof state.messages[string] } | null>(null);
  if (!request) { frozen.current = null; return null; }
  const requestKey = `${request.kind}:${request.conversationId}`;
  const live = state.conversations.find((item) => item.id === request.conversationId);
  if (frozen.current?.key !== requestKey) {
    if (request.payload) {
      frozen.current = { key: requestKey, ...request.payload };
    } else {
      if (!live) return null;
      frozen.current = { key: requestKey, conversation: live, messages: state.messages[live.id] ?? [] };
    }
  }
  const conversation = frozen.current.conversation;
  const messages = frozen.current.messages;
  const restore = request.restore;
  if (request.kind === "grok") {
    return (
      <GrokBotSendModal
        key={requestKey}
        conversation={conversation}
        triggerRef={{ current: restore }}
        onClose={(back) => finish(back, restore)}
      />
    );
  }
  if (request.kind === "muse") {
    return (
      <MuseSendModal
        key={requestKey}
        conversation={conversation}
        triggerRef={{ current: restore }}
        onClose={(back) => finish(back, restore)}
      />
    );
  }
  if (request.kind === "slack") {
    return (
      <SlackSendPopover
        key={requestKey}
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
        key={requestKey}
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
        key={requestKey}
        conversation={conversation}
        messages={messages}
        triggerRef={{ current: restore }}
        onClose={() => finish(true, restore)}
      />
    );
  }
  return (
    <LinearPopover
        key={requestKey}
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
  payload,
  restore,
  onClose,
}: {
  conversationId: string;
  /** Frozen thread for non-store (CRM) conversations. */
  payload?: PluginModalRequest["payload"];
  restore: HTMLElement | null;
  onClose: () => void;
}) {
  const open = (kind: PluginKind) => {
    openPluginModal({ kind, conversationId, payload, restore });
    onClose();
  };
  const order = usePluginHeaderOrder();
  const active = useActivePlugins();
  const visible = order.filter((id) => active[id]);
  if (visible.length === 0) return null;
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
      {visible.map((id) => (
        <MenuItem key={id} icon={<PluginLogo src={items[id].icon} />} onClick={() => open(id)}>
          {items[id].label}
        </MenuItem>
      ))}
    </MenuSubmenu>
  );
}
