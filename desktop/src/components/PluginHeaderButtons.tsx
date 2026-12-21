import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { AppState } from "../store";
import type { Conversation, Message } from "../types";
import {
  mergePluginHeaderOrder,
  movePluginHeader,
  pluginHeaderDropEdge,
  pluginHeaderDropIndex,
  setPluginHeaderOrder,
  usePluginHeaderOrder,
  type PluginHeaderId,
} from "../pluginHeaderOrder";
import { GoHighLevelHeaderButton } from "./GoHighLevelSend";
import { GrokBotHeaderButton } from "./GrokBotSend";
import { LinearHeaderButton } from "./LinearSend";
import { MuseHeaderButton } from "./MuseSend";
import { SlackHeaderButton } from "./SlackHeaderButton";
import { TickTickHeaderButton } from "./TickTickSend";

type DragVisual = { id: PluginHeaderId; toIndex: number; visible: PluginHeaderId[] };

export function PluginHeaderButtons({
  conversation,
  messages,
  state,
}: {
  conversation: Conversation;
  messages: Message[];
  state: Pick<AppState, "people">;
}) {
  const order = usePluginHeaderOrder();
  const rowRef = useRef<HTMLDivElement>(null);
  const suppressClick = useRef(false);
  const [drag, setDrag] = useState<DragVisual | null>(null);

  const visibleSlots = () => {
    const row = rowRef.current;
    if (!row) return [];
    return [...row.querySelectorAll<HTMLElement>("[data-plugin-header]")].filter((slot) => slot.querySelector("button"));
  };

  const visibleIds = (): PluginHeaderId[] =>
    visibleSlots()
      .map((slot) => slot.dataset.pluginHeader)
      .filter((value): value is PluginHeaderId => Boolean(value));

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>, id: PluginHeaderId) => {
    if (event.button !== 0) return;
    const startX = event.clientX;
    const pointerId = event.pointerId;
    let active = false;
    let toIndex = 0;
    let visible = visibleIds();

    const measure = (clientX: number) => {
      const slots = visibleSlots();
      visible = slots
        .map((slot) => slot.dataset.pluginHeader)
        .filter((value): value is PluginHeaderId => Boolean(value));
      return pluginHeaderDropIndex(
        slots.map((slot) => {
          const rect = slot.getBoundingClientRect();
          return { left: rect.left, width: rect.width };
        }),
        clientX,
      );
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (!active) {
        if (Math.abs(ev.clientX - startX) < 5) return;
        active = true;
        window.getSelection()?.removeAllRanges();
      }
      ev.preventDefault();
      toIndex = measure(ev.clientX);
      setDrag({ id, toIndex, visible });
    };

    const finish = (ev: PointerEvent, commit: boolean) => {
      if (ev.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      setDrag(null);
      if (!active) return;
      suppressClick.current = true;
      window.setTimeout(() => {
        suppressClick.current = false;
      }, 0);
      if (!commit) return;
      const moved = movePluginHeader(visible, id, toIndex);
      setPluginHeaderOrder(mergePluginHeaderOrder(order, moved));
    };

    const onUp = (ev: PointerEvent) => finish(ev, true);
    const onCancel = (ev: PointerEvent) => finish(ev, false);

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  const buttonFor = (id: PluginHeaderId): ReactNode => {
    if (id === "grok") return <GrokBotHeaderButton conversation={conversation} />;
    if (id === "muse") return <MuseHeaderButton conversation={conversation} />;
    if (id === "slack") return <SlackHeaderButton conversation={conversation} messages={messages} state={state} />;
    if (id === "linear") return <LinearHeaderButton conversation={conversation} messages={messages} state={state} />;
    if (id === "gohighlevel") return <GoHighLevelHeaderButton conversation={conversation} />;
    return <TickTickHeaderButton conversation={conversation} />;
  };

  return (
    <div
      ref={rowRef}
      className={drag ? "plugin-header-btns is-reordering" : "plugin-header-btns"}
      onClickCapture={(event) => {
        if (!suppressClick.current) return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {order.map((id) => {
        const visibleIndex = drag ? drag.visible.indexOf(id) : -1;
        const edge = drag && visibleIndex >= 0 ? pluginHeaderDropEdge(visibleIndex, drag.visible.length, drag.toIndex) : null;
        return (
          <div
            key={id}
            className={[
              "plugin-header-slot",
              drag?.id === id ? "is-dragging" : "",
              edge === "before" ? "is-drop-before" : "",
              edge === "after" ? "is-drop-after" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            data-plugin-header={id}
            onPointerDown={(event) => onPointerDown(event, id)}
          >
            {buttonFor(id)}
          </div>
        );
      })}
    </div>
  );
}
