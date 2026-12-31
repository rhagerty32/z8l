import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { formatShortcut, getBinding, shortcutKeyParts } from "../shortcuts";
import { actions, useAppPick } from "../store";
import { isSnoozed } from "../snooze";
import { conversationHasTodo, resolveTodoLabelId, todoOpenCount, todoRemoteCount } from "../todo";
import { Keycaps } from "./ShortcutHint";

const RING_R = 6.25;
const RING_C = 2 * Math.PI * RING_R;
const PEAK_KEY = "z8l:todo-peak";
/** How long the green success state holds before returning to "Add to To do". */
export const TODO_SUCCESS_MS = 2500;

function storedPeak(): number {
  try { return Number(localStorage.getItem(PEAK_KEY)) || 0; } catch { return 0; }
}

/**
 * Three states:
 *  - off: dashed ring + plus, "Add to To do" (click adds)
 *  - on: solid-lined circle + check, "To do" (click completes)
 *  - success: green disc/check pop, "Done", holds ~2.5s, back to off.
 * Success fires on any on→off transition — click, T shortcut, menu, or a
 * reply send completing the to-do in store.ts — so every path animates alike.
 */
export function TodoToggle({ conversationID }: { conversationID: string }) {
  const { gmailLabels, conversations, labelCounts, todoLingerId, selectedID } = useAppPick(["gmailLabels", "conversations", "labelCounts", "todoLingerId", "selectedID"]);
  const conversation = conversations.find((item) => item.id === conversationID);
  const labelId = resolveTodoLabelId(gmailLabels);
  const on = conversation ? conversationHasTodo(conversation, labelId) : false;
  // Same count as the sidebar row: Gmail's total, floored at the to-dos
  // this window can see, so a just-marked thread shows in both badges
  // before the next counts refresh catches up.
  const open = todoOpenCount(conversations, {
    todoLabelId: labelId,
    remote: todoRemoteCount(labelCounts, labelId),
    lingerId: todoLingerId,
    selectedId: selectedID,
    isSnoozed,
  });

  const [success, setSuccess] = useState(false);
  const prevOn = useRef(on);
  const prevConversation = useRef(conversationID);
  useEffect(() => {
    if (prevConversation.current !== conversationID) {
      prevConversation.current = conversationID;
      prevOn.current = on;
      setSuccess(false);
      return;
    }
    if (prevOn.current && !on) setSuccess(true);
    if (on) setSuccess(false);
    prevOn.current = on;
  }, [on, conversationID]);
  useEffect(() => {
    if (!success) return;
    const timer = setTimeout(() => setSuccess(false), TODO_SUCCESS_MS);
    return () => clearTimeout(timer);
  }, [success]);

  // Ring = share cleared vs highest open count seen; resets at zero.
  const [peak, setPeak] = useState(() => Math.max(storedPeak(), open));
  useEffect(() => {
    setPeak((prev) => {
      const next = open === 0 ? 0 : Math.max(prev, open);
      try { localStorage.setItem(PEAK_KEY, String(next)); } catch { /* ignore */ }
      return next;
    });
  }, [open]);
  const cleared = success || on ? 1 : peak > 0 ? Math.min(1, Math.max(0, 1 - open / peak)) : 0;
  const binding = getBinding("toggleTodo");
  const many = open >= 10 && !success;
  const label = success ? "Done" : on ? "To do" : "+ To do";

  // Animate label width between states so the button hugs its contents.
  // Measure the inner text, not the clipped wrapper: wrapper scrollWidth
  // never shrinks below its current width, which left dead space in the
  // shorter "To do"/"Done" states.
  const labelTextRef = useRef<HTMLSpanElement>(null);
  const [labelWidth, setLabelWidth] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    const el = labelTextRef.current;
    if (el) setLabelWidth(Math.ceil(el.getBoundingClientRect().width));
  }, [label]);

  return (
    <button
      type="button"
      className={`thread-todo${on ? " is-on" : ""}${success ? " is-success" : ""}${many ? " is-many" : ""}`}
      title={success ? "Done" : `${on ? "In To do — click to complete" : "Add to To do"} (${formatShortcut(binding)}) \u00b7 ${open} open`}
      aria-label={success ? "Done" : on ? "In To do, complete" : "Add to To do"}
      aria-pressed={on}
      onClick={() => { if (!success) void actions().toggleTodo(conversationID); }}
    >
      <span className="thread-todo-ring" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 16 16">
          <circle className="thread-todo-ring-track" cx="8" cy="8" r={RING_R} />
          <circle className="thread-todo-ring-value" cx="8" cy="8" r={RING_R}
            strokeDasharray={RING_C} strokeDashoffset={RING_C * (1 - cleared)} />
        </svg>
        <span className={`thread-todo-ring-center${success ? " is-success" : on ? " is-on" : " is-add"}`}>
          {on || success ? (
            <svg width="8" height="8" viewBox="0 0 12 12" fill="none">
              <path d="M2.5 6.5 4.8 8.8 9.5 3.4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : null}
        </span>
      </span>
      <span className="thread-todo-label" style={labelWidth ? { width: labelWidth } : undefined}>
        <span key={label} ref={labelTextRef} className="thread-todo-label-text">{label}</span>
      </span>
      {open > 0 && <span className="thread-todo-count" key={open}>{open}</span>}
      <span className="thread-todo-keycap" aria-hidden="true">
        <Keycaps parts={shortcutKeyParts(binding)} />
      </span>
    </button>
  );
}
