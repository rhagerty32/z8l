import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BellOff, Circle, CircleUser, Clock, Forward, Mail, MessageSquare, Paperclip, Plus, RefreshCw, Reply, RotateCcw, Tag, Type, X, ChevronDown } from "lucide-react";
import { isThreadMuted, patchAppPrefs, patchThreadListPrefs, setThreadListPreset, setThreadRowLayout, useAppPrefs } from "../appPrefs";
import { presentEsignList } from "../esign/parse";
import { EsignListStatus } from "../esign/SignatureCard";
import { listSenderName, messageTime, presentReactionPreview, relativeListTime, rowPeopleFor, type RowPeople } from "../format";
import { inviteRowTitle } from "../invites/inviteFormat";
import { labelSwatch } from "../labelStorage";
import { listedConversations, useAppPick, userLabelsOn } from "../store";
import { previewThreads, previewUsesRealThreads } from "../threadRowPreview";
import { conversationHasTodo, resolveTodoLabelId } from "../todo";
import { Icon } from "../icons";
import { initialsFrom, selfEmailSet } from "../person";
import { conversationSentLast } from "../sentLast";
import { DEFAULT_ROW_QUICK, ROW_QUICK_ACTIONS, type RowQuickAction } from "../rowQuickActions";
import { THREAD_LIST_PRESET_COPY, THREAD_LIST_UNREAD, TL_AVATAR, type ThreadListPresetId } from "../threadListSettings";
import {
  ROW_ITEM_FORMS,
  ROW_ITEM_TITLE,
  ROW_LANES,
  addSpacer,
  entryForm,
  entryId,
  hoverClusterReplacesTime,
  hoverLanesFromSlots,
  itemVisible,
  MAX_SPACERS_PER_LANE,
  layoutRowGeometry,
  moveHoverAction,
  moveRowItem,
  normalizeThreadRowLayout,
  removeSpacer,
  setItemForm,
  slotsFromHoverLanes,
  type HoverLane,
  type RowItemId,
  type RowLane,
  type ThreadRowLayout,
} from "../threadRowLayout";
import type { Conversation, GmailLabel, Person, PersonColor } from "../types";
import { Avatar } from "./Avatar";
import { ContextMenu, MenuItem } from "./ContextMenu";
import { PrefSwitch } from "./SettingsGeneral";
import { resolveQuick, RowQuickActions } from "./RowQuickActions";
import { ThreadRowBody } from "./ThreadRowBody";

/**
 * Settings › Thread list › Customize. T3-style lane editor: live preview, drag
 * items between Top / Middle / Bottom / Hidden; hover actions are Left / Right
 * slots in one pill with •••, on the row's left or right corner. Everything
 * applies live; Done just closes. Rows are always one height — no fit choice.
 *
 * The preview shows the mailbox list itself when an account is signed in —
 * real senders, subjects and times, scrollable, hoverable exactly like the
 * list — but inert: clicks, context menus and drags do nothing, and the hover
 * buttons only paint. The UI-preview shell and a signed-out mailbox fall back
 * to sample threads. Nothing leaves the machine; the rows come from the store
 * the list already loaded.
 */

// ---------- Sample threads for the preview ----------

type SampleThread = {
  id: string;
  sender: string;
  email: string;
  subject: string;
  preview: string;
  time: string;
  unread: boolean;
  attachCount: number;
  messageCount: number;
  labels: { name: string; color: string }[];
  pinned?: boolean;
  sentLast?: boolean;
  muted?: boolean;
  todo?: boolean;
  color: PersonColor;
};

const SAMPLES: SampleThread[] = [
  { id: "s1", sender: "Dean Smith", email: "dean@example.com", subject: "Access Control Review", preview: "Walked the garage with facilities this morning. Two gates still fail the badge test at the east entrance, notes inside.", time: "9:42 AM", unread: true, attachCount: 2, messageCount: 4, labels: [{ name: "Ops", color: "#45b06b" }], todo: true, color: "green" },
  { id: "s2", sender: "Cooper Young", email: "cooper@example.com", subject: "Revenue Share Update", preview: "November numbers are in. Net is up 11% after the rate change, and I split it out by property in the sheet.", time: "9:18 AM", unread: true, attachCount: 1, messageCount: 3, labels: [{ name: "Finance", color: "#a55bd6" }, { name: "Q4", color: "#ef8c1f" }], color: "purple" },
  { id: "s3", sender: "Lorenzo Vitale", email: "lorenzo@example.com", subject: "Hotel parking rollout", preview: "The hotel wants to start the valet pilot on the 14th. Can we confirm signage and the QR codes by Friday?", time: "8:51 AM", unread: false, attachCount: 0, messageCount: 6, labels: [], pinned: true, sentLast: true, color: "orange" },
  { id: "s4", sender: "Priya Raman", email: "priya@example.com", subject: "Packaging dielines, round 2 — final files for the spring run", preview: "Attached the corrected dielines. The bleed on the back panel was off by two millimeters, all fixed now.", time: "Yesterday", unread: false, attachCount: 3, messageCount: 2, labels: [{ name: "Design", color: "#3d7a59" }], color: "green" },
  { id: "s5", sender: "Marco Bellini", email: "marco@example.com", subject: "Hotel Alba quote: March offsite", preview: "They can hold the courtyard rooms until Thursday. Breakfast is included if we book twenty or more.", time: "Yesterday", unread: true, attachCount: 0, messageCount: 1, labels: [{ name: "Travel", color: "#5b9cff" }], muted: true, color: "purple" },
  { id: "s6", sender: "Ana Ruiz", email: "ana@example.com", subject: "(no subject)", preview: "Sending the signed copy back now — let me know if the countersignature page came through clean.", time: "Tue", unread: false, attachCount: 1, messageCount: 5, labels: [], color: "orange" },
  { id: "s7", sender: "Sam Allen", email: "sam@example.com", subject: "Open house sync moved to Thursday", preview: "Same time, new day. Robert can't make Wednesday, so we're shifting the whole group to Thursday morning.", time: "Tue", unread: true, attachCount: 0, messageCount: 8, labels: [{ name: "Meetings", color: "#ef8c1f" }, { name: "Team", color: "#45b06b" }, { name: "Later", color: "#94a3b8" }], todo: true, color: "green" },
  { id: "s8", sender: "June Park", email: "june@example.com", subject: "Your receipt from Blue Bottle", preview: "Thanks for your order. Your total was $18.40 and your points balance is now 240.", time: "Mon", unread: false, attachCount: 0, messageCount: 1, labels: [{ name: "Receipts", color: "#94a3b8" }], color: "purple" },
  { id: "s9", sender: "Theo Lindqvist", email: "theo@example.com", subject: "Re: Garage camera placement", preview: "Level two needs one more camera by the stairwell. The current angle misses the payment kiosk entirely.", time: "Mon", unread: false, attachCount: 4, messageCount: 12, labels: [{ name: "Ops", color: "#45b06b" }], pinned: true, color: "orange" },
  { id: "s10", sender: "Maya Chen", email: "maya@example.com", subject: "Draft: spring launch notes", preview: "First pass is in the doc. I flagged the two claims legal still needs to look at before we ship anything.", time: "Sun", unread: true, attachCount: 0, messageCount: 2, labels: [], color: "green" },
];

function samplePerson(sample: SampleThread): Person {
  return { name: sample.sender, email: sample.email, initials: initialsFrom(sample.sender), color: sample.color };
}

/** The meatball, as it appears on hover. Inert here: it only paints. */
function InertMore() {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-hidden="true"
      className="conv-more"
      data-row-action="more"
      title="Conversation actions"
      onClick={(event) => event.preventDefault()}
    >
      <Icon name="more" size={14} />
    </button>
  );
}

/**
 * One preview row: the same chrome as a list row — the hover pill (custom
 * actions left to right with •••, on the chosen corner) included — with
 * every action inert. The first row keeps its pill shown so the cluster is
 * visible at rest; every row reveals it on hover when the toggle is on.
 */
function PreviewRow({
  conversation,
  wide,
  showHover,
  forceQuick,
  unread,
  selected,
  children,
}: {
  conversation: Conversation;
  wide: boolean;
  showHover: boolean;
  forceQuick: boolean;
  unread: boolean;
  selected?: boolean;
  children: ReactNode;
}) {
  const prefs = useAppPrefs();
  const tl = prefs.threadList;
  const layout = prefs.threadRowLayout.layout;
  const geo = layoutRowGeometry(layout, tl.density, wide);
  const side = prefs.rowQuickActions.side;
  return (
    <div
      className={[
        "conv-row",
        "tl-row",
        wide ? "is-wide" : "",
        unread ? "is-unread" : "",
        selected ? "is-selected" : "",
        forceQuick ? "is-quick-shown" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-tl-density={tl.density}
      data-tl-unread={tl.unread}
      data-hover-side={side}
      data-hover-replaces-time={hoverClusterReplacesTime(layout, side) || undefined}
      style={{ "--conv-row-height": `${geo.height}px`, "--tl-pad": `${geo.pad}px`, "--tl-first-lh": `${geo.firstLine}px`, "--tl-hover-top": `${geo.hoverTop}px`, "--tl-hover-h": `${geo.hoverHeight}px` } as CSSProperties}
      aria-hidden="true"
    >
      <span aria-hidden="true" />
      {showHover ? <RowQuickActions conversation={conversation} more={<InertMore />} inert /> : null}
      {children}
    </div>
  );
}

function SampleRow({
  sample,
  wide,
  showHover,
  forceQuick,
}: {
  sample: SampleThread;
  wide: boolean;
  showHover: boolean;
  forceQuick: boolean;
}) {
  const prefs = useAppPrefs();
  const tl = prefs.threadList;
  const layout = prefs.threadRowLayout.layout;
  const size = TL_AVATAR[tl.density === "compact" ? 0 : tl.density === "comfy" ? 2 : 1];
  const conversation = { id: sample.id, unread: sample.unread, mailbox: "inbox", pinnedAt: sample.pinned ? "x" : null } as Conversation;
  return (
    <PreviewRow conversation={conversation} wide={wide} showHover={showHover} forceQuick={forceQuick} unread={sample.unread}>
      <ThreadRowBody
        tl={tl}
        layout={layout}
        wide={wide}
        unread={sample.unread}
        pinned={sample.pinned}
        sentLast={sample.sentLast}
        muted={sample.muted}
        todoOn={sample.todo}
        sender={sample.sender}
        senderEmail={sample.email}
        subject={sample.subject}
        subjectEmpty={sample.subject === "(no subject)"}
        preview={sample.preview}
        hasPreview={Boolean(sample.preview)}
        time={sample.time}
        attachCount={sample.attachCount}
        messageCount={sample.messageCount}
        labels={
          sample.labels.length > 0 ? (
            <span className="conv-labels">
              {sample.labels.slice(0, 3).map((label) => (
                <span key={label.name} className="conv-label" title={label.name}>
                  <span className="conv-label-dot" style={{ background: label.color }} />
                </span>
              ))}
              {sample.labels.length > 3 ? <span className="conv-count">+{sample.labels.length - 3}</span> : null}
            </span>
          ) : undefined
        }
        labelsCount={sample.labels.length}
        avatar={<Avatar person={samplePerson(sample)} size={size} />}
      />
    </PreviewRow>
  );
}

/**
 * A real thread, rendered from its list face — the same fields the list row
 * uses before a thread's messages load. No handlers: the preview container
 * swallows clicks, and nothing here can select, archive or open anything.
 */
function RealRow({
  conversation,
  people,
  labels,
  selected,
  wide,
  showHover,
  forceQuick,
}: {
  conversation: Conversation;
  people: RowPeople;
  labels: GmailLabel[];
  selected: boolean;
  wide: boolean;
  showHover: boolean;
  forceQuick: boolean;
}) {
  const prefs = useAppPrefs();
  const tl = prefs.threadList;
  const layout = prefs.threadRowLayout.layout;
  const size = TL_AVATAR[tl.density === "compact" ? 0 : tl.density === "comfy" ? 2 : 1];
  const rawPreview = presentReactionPreview(conversation.preview ?? "");
  const esignList = presentEsignList({
    subject: conversation.subject,
    preview: rawPreview,
    localTitle: conversation.localTitle,
    stored: conversation.esign,
  });
  const preview = esignList?.preview ?? rawPreview;
  const senderName = listSenderName(people, conversation);
  const sender = esignList ? senderName.replace(/\s*\(via Google Workspace eSignatures\)\s*$/i, "") : senderName;
  const subject = conversation.invite
    ? inviteRowTitle(conversation)
    : esignList?.title || conversation.localTitle?.trim() || conversation.subject.trim();
  const detail = subject || preview || "(no subject)";
  const rowLabels = userLabelsOn(conversation, labels);
  const todoLabelId = resolveTodoLabelId(labels);
  const face = itemVisible(layout, "avatar") ? (rowPeopleFor(people, conversation)[0] ?? null) : null;
  const scheduled = Boolean(conversation.scheduledAt);
  const draft = Boolean(conversation.hasDraft) && !scheduled;
  return (
    <PreviewRow
      conversation={conversation}
      wide={wide}
      showHover={showHover}
      forceQuick={forceQuick}
      unread={conversation.unread}
      selected={selected}
    >
      <ThreadRowBody
        tl={tl}
        layout={layout}
        wide={wide}
        unread={conversation.unread}
        pinned={Boolean(conversation.pinnedAt)}
        sentLast={conversationSentLast(conversation, undefined, selfEmailSet(people.account, people.google?.email))}
        muted={isThreadMuted(conversation.id)}
        todoOn={conversationHasTodo(conversation, todoLabelId)}
        sender={sender}
        senderEmail={conversation.lastFrom || undefined}
        senderMarks={
          conversation.hasDraft && !draft && !scheduled ? (
            <span className="conv-draft-mark" title="Draft" aria-label="Draft">
              <Icon name="drafts" size={12} />
            </span>
          ) : undefined
        }
        subject={detail}
        subjectEmpty={!detail || detail === "(no subject)"}
        preview={esignList ? <EsignListStatus mark={esignList.mark} /> : preview}
        hasPreview={Boolean(esignList) || (Boolean(preview) && preview !== detail)}
        invite={conversation.invite}
        timeClassName={scheduled ? "is-scheduled" : draft ? "is-draft" : undefined}
        timeTitle={
          scheduled
            ? `Scheduled to send ${new Date(conversation.scheduledAt ?? "").toLocaleString()}`
            : draft
              ? "Draft"
              : undefined
        }
        time={
          scheduled ? (
            <>
              <Icon name="snooze" size={11} />
              {messageTime(conversation.scheduledAt ?? conversation.lastMessageAt)}
            </>
          ) : draft ? (
            <>
              <Icon name="drafts" size={11} />
              Draft
            </>
          ) : (
            relativeListTime(conversation.lastMessageAt)
          )
        }
        attachCount={conversation.attachmentCount ?? 0}
        messageCount={conversation.messageCount ?? 0}
        labels={
          rowLabels.length > 0 ? (
            <span className="conv-labels" aria-label={rowLabels.map((label) => label.name).join(", ")}>
              {rowLabels.slice(0, 3).map((label) => (
                <span key={label.id} className="conv-label" title={label.name}>
                  <span className="conv-label-dot" style={{ background: labelSwatch(label) }} />
                </span>
              ))}
              {rowLabels.length > 3 ? <span className="conv-count">+{rowLabels.length - 3}</span> : null}
            </span>
          ) : undefined
        }
        labelsCount={rowLabels.length}
        avatar={face ? <Avatar person={face} size={size} /> : null}
      />
    </PreviewRow>
  );
}

// ---------- Drag-and-drop lane board (pointer + keyboard, no library) ----------

type Chip = {
  key: string;
  label: string;
  icon?: ReactNode;
  spacer?: boolean;
  form?: { value: string; options: { form: string; title: string }[]; onChange: (form: string) => void };
  onRemove?: () => void;
};

type BoardLane = { id: string; title: string; dashed?: boolean; placeholder?: string; items: Chip[] };

type MoveOutcome = { ok: boolean; reason?: string };

function ChipFormSelect({ label, form }: { label: string; form: NonNullable<Chip["form"]> }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const current = form.options.find((option) => option.form === form.value) ?? form.options[0];
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="tl-chip-form"
        aria-label={`${label} form: ${current?.title ?? ""}`}
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => {
          const rect = triggerRef.current?.getBoundingClientRect();
          if (rect) setMenu({ x: rect.left, y: rect.bottom + 4 });
        }}
      >
        <span>{current?.title}</span>
        <ChevronDown size={11} aria-hidden="true" />
      </button>
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} returnTo={triggerRef.current} initialItemLabel={current?.title}>
          {form.options.map((option) => (
            <MenuItem
              key={option.form}
              checked={option.form === form.value}
              onClick={() => {
                form.onChange(option.form);
                setMenu(null);
              }}
            >
              {option.title}
            </MenuItem>
          ))}
        </ContextMenu>
      ) : null}
    </>
  );
}

function Grip() {
  return (
    <span className="tl-chip-grip" aria-hidden="true">
      {Array.from({ length: 6 }, (_, i) => (
        <i key={i} />
      ))}
    </span>
  );
}

function LaneBoard({
  label,
  lanes,
  onMove,
  onRestore,
  announce,
}: {
  label: string;
  lanes: BoardLane[];
  onMove: (fromLane: string, fromIndex: number, toLane: string, toIndex: number) => MoveOutcome;
  /** Esc while keyboard-grabbed: put the lanes back to these chip keys. */
  onRestore: (snapshot: Record<string, string[]>) => void;
  announce: (message: string) => void;
}) {
  const boardRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{
    lane: string;
    index: number;
    key: string;
    label: string;
    spacer?: boolean;
    x: number;
    y: number;
    dx: number;
    dy: number;
    w: number;
    targetLane: string;
    targetIndex: number;
  } | null>(null);
  const [grabbed, setGrabbed] = useState<{ lane: string; index: number; key: string; snapshot: Record<string, string[]> } | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const lanesRef = useRef(lanes);
  lanesRef.current = lanes;

  const focusChip = (key: string) => {
    requestAnimationFrame(() => {
      boardRef.current?.querySelector<HTMLElement>(`[data-chip-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
    });
  };

  const targetAt = (x: number, y: number): { lane: string; index: number } | null => {
    const board = boardRef.current;
    if (!board) return null;
    // Outside the board (with a small grace margin) there is no target:
    // dropping there cancels the drag instead of snapping to the nearest
    // lane, so a drag can always be abandoned.
    const br = board.getBoundingClientRect();
    if (x < br.left - 24 || x > br.right + 24 || y < br.top - 24 || y > br.bottom + 24) return null;
    const laneEls = [...board.querySelectorAll<HTMLElement>("[data-dnd-lane]")];
    let laneEl = laneEls.find((el) => {
      const r = el.getBoundingClientRect();
      return x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 6 && y <= r.bottom + 6;
    });
    if (!laneEl) {
      // Nearest lane by vertical distance, so a fast drag never loses its target.
      let best = Number.POSITIVE_INFINITY;
      for (const el of laneEls) {
        const r = el.getBoundingClientRect();
        const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
        if (d < best) {
          best = d;
          laneEl = el;
        }
      }
    }
    if (!laneEl) return null;
    const chips = [...laneEl.querySelectorAll<HTMLElement>("[data-chip-key]")].filter(
      (el) => el.dataset.chipKey !== dragRef.current?.key,
    );
    let index = chips.length;
    for (let i = 0; i < chips.length; i += 1) {
      const r = chips[i].getBoundingClientRect();
      if (y < r.top - 2 || (y <= r.bottom + 2 && x < r.left + r.width / 2)) {
        index = i;
        break;
      }
    }
    // The dragged chip still occupies its slot in the DOM order; convert the
    // visual index (without it) to a post-removal index for onMove.
    return { lane: laneEl.dataset.dndLane as string, index };
  };

  useEffect(() => {
    if (!drag) return;
    const move = (event: PointerEvent) => {
      const current = dragRef.current;
      if (!current) return;
      const target = targetAt(event.clientX, event.clientY);
      setDrag({
        ...current,
        x: event.clientX,
        y: event.clientY,
        // "" = outside the board: releasing there cancels.
        targetLane: target?.lane ?? "",
        targetIndex: target?.index ?? current.targetIndex,
      });
    };
    const finish = (cancelled: boolean) => {
      const current = dragRef.current;
      setDrag(null);
      if (!current) return;
      if (cancelled || !current.targetLane) {
        announce(`Drag cancelled. ${current.label} is back where it started.`);
        focusChip(current.key);
        return;
      }
      const outcome = onMove(current.lane, current.index, current.targetLane, current.targetIndex);
      announce(
        outcome.ok
          ? `Dropped ${current.label} in ${laneTitle(current.targetLane)}, position ${current.targetIndex + 1}.`
          : (outcome.reason ?? "That move isn't allowed."),
      );
      focusChip(current.key);
    };
    const up = () => finish(false);
    const esc = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      finish(true);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
    window.addEventListener("keydown", esc, true);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", esc, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag !== null]);

  const laneTitle = (id: string) => lanesRef.current.find((lane) => lane.id === id)?.title ?? id;

  const onChipPointerDown = (lane: BoardLane, index: number, chip: Chip) => (event: ReactPointerEvent) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("select, button")) return;
    const el = event.currentTarget as HTMLElement;
    const rect = el.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const begin = (moveEvent: PointerEvent) => {
      if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 4) return;
      window.removeEventListener("pointermove", begin);
      setDrag({
        lane: lane.id,
        index,
        key: chip.key,
        label: chip.label,
        spacer: chip.spacer,
        x: moveEvent.clientX,
        y: moveEvent.clientY,
        dx: startX - rect.left,
        dy: startY - rect.top,
        w: rect.width,
        targetLane: lane.id,
        targetIndex: index,
      });
      announce(`Picked up ${chip.label}.`);
    };
    const cancel = () => window.removeEventListener("pointermove", begin);
    window.addEventListener("pointermove", begin);
    window.addEventListener("pointerup", cancel, { once: true });
  };

  const onChipKeyDown = (lane: BoardLane, index: number, chip: Chip) => (event: ReactKeyboardEvent) => {
    if ((event.target as HTMLElement).closest("select, button")) return;
    const isGrabbed = grabbed?.key === chip.key;
    if (!isGrabbed) {
      if (event.key === " " || event.key === "Enter") {
        event.preventDefault();
        const snapshot = Object.fromEntries(lanesRef.current.map((l) => [l.id, l.items.map((item) => item.key)]));
        setGrabbed({ lane: lane.id, index, key: chip.key, snapshot });
        announce(`Picked up ${chip.label}. Arrow keys move it, space drops it, escape cancels.`);
      }
      return;
    }
    const laneOrder = lanesRef.current.map((l) => l.id);
    const laneAt = laneOrder.indexOf(grabbed.lane);
    const tryMove = (toLane: string, toIndex: number) => {
      const outcome = onMove(grabbed.lane, grabbed.index, toLane, toIndex);
      if (outcome.ok) {
        setGrabbed({ ...grabbed, lane: toLane, index: toIndex });
        announce(`${chip.label}, ${laneTitle(toLane)}, position ${toIndex + 1}.`);
        focusChip(chip.key);
      } else {
        announce(outcome.reason ?? "That move isn't allowed.");
      }
    };
    switch (event.key) {
      case " ":
      case "Enter":
        event.preventDefault();
        setGrabbed(null);
        announce(`Dropped ${chip.label} in ${laneTitle(grabbed.lane)}, position ${grabbed.index + 1}.`);
        break;
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        onRestore(grabbed.snapshot);
        setGrabbed(null);
        announce(`Cancelled. ${chip.label} is back where it started.`);
        focusChip(chip.key);
        break;
      case "ArrowLeft":
        event.preventDefault();
        if (grabbed.index > 0) tryMove(grabbed.lane, grabbed.index - 1);
        break;
      case "ArrowRight": {
        event.preventDefault();
        const count = lanesRef.current[laneAt]?.items.length ?? 0;
        if (grabbed.index < count - 1) tryMove(grabbed.lane, grabbed.index + 1);
        break;
      }
      case "ArrowUp":
        event.preventDefault();
        if (laneAt > 0) tryMove(laneOrder[laneAt - 1], Math.min(grabbed.index, lanesRef.current[laneAt - 1].items.length));
        break;
      case "ArrowDown":
        event.preventDefault();
        if (laneAt < laneOrder.length - 1)
          tryMove(laneOrder[laneAt + 1], Math.min(grabbed.index, lanesRef.current[laneAt + 1].items.length));
        break;
      default:
        break;
    }
  };

  return (
    <div className="tl-board" ref={boardRef} role="group" aria-label={label}>
      {lanes.map((lane) => (
        <div key={lane.id} className="tl-board-row">
          <span className="tl-board-lane-label">{lane.title}</span>
          <div
            className={["tl-board-lane", lane.dashed ? "is-dashed" : "", drag?.targetLane === lane.id ? "is-target" : ""].filter(Boolean).join(" ")}
            data-dnd-lane={lane.id}
          >
            {lane.items.length === 0 && !drag ? <span className="tl-board-placeholder">{lane.placeholder ?? "Empty"}</span> : null}
            {lane.items.map((chip, index) => {
              const isDragged = drag?.key === chip.key;
              const filteredIndex = lane.items.slice(0, index).filter((item) => item.key !== drag?.key).length;
              const showIndicatorBefore = drag && drag.targetLane === lane.id && drag.targetIndex === filteredIndex && !isDragged;
              return (
                <span key={chip.key} className="tl-chip-wrap">
                  {showIndicatorBefore ? <span className="tl-drop-indicator" aria-hidden="true" /> : null}
                  <span
                    className={[
                      "tl-chip",
                      chip.spacer ? "is-spacer" : "",
                      isDragged ? "is-dragging" : "",
                      grabbed?.key === chip.key ? "is-grabbed" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    data-chip-key={chip.key}
                    tabIndex={0}
                    role="button"
                    aria-label={`${chip.label}, ${lane.title}, position ${index + 1} of ${lane.items.length}. Press space to pick up, arrow keys to move.`}
                    aria-pressed={grabbed?.key === chip.key}
                    onPointerDown={onChipPointerDown(lane, index, chip)}
                    onKeyDown={onChipKeyDown(lane, index, chip)}
                  >
                    <Grip />
                    {chip.icon}
                    <span className="tl-chip-label">{chip.label}</span>
                    {chip.form ? <ChipFormSelect label={chip.label} form={chip.form} /> : null}
                    {chip.onRemove ? (
                      <button
                        type="button"
                        className="tl-chip-remove"
                        aria-label={`Remove ${chip.label}`}
                        onClick={chip.onRemove}
                        onPointerDown={(event) => event.stopPropagation()}
                      >
                        <X size={11} aria-hidden="true" />
                      </button>
                    ) : null}
                  </span>
                </span>
              );
            })}
            {drag && drag.targetLane === lane.id && drag.targetIndex >= lane.items.filter((item) => item.key !== drag.key).length ? (
              <span className="tl-drop-indicator" aria-hidden="true" />
            ) : null}
          </div>
        </div>
      ))}
      {drag
        ? createPortal(
            <span
              className={["tl-chip", "tl-chip-overlay", drag.spacer ? "is-spacer" : ""].filter(Boolean).join(" ")}
              style={{
                left: Math.max(8, Math.min(drag.x - drag.dx, window.innerWidth - drag.w - 8)),
                top: Math.max(8, Math.min(drag.y - drag.dy, window.innerHeight - 36)),
                width: drag.w,
              }}
              aria-hidden="true"
            >
              <Grip />
              <span className="tl-chip-label">{drag.label}</span>
            </span>,
            document.body,
          )
        : null}
    </div>
  );
}

// ---------- Editor modal ----------

const ITEM_ICON: Partial<Record<RowItemId, ReactNode>> = {
  avatar: <CircleUser size={13} aria-hidden="true" />,
  sender: <Mail size={13} aria-hidden="true" />,
  subject: <Type size={13} aria-hidden="true" />,
  preview: <MessageSquare size={13} aria-hidden="true" />,
  time: <Clock size={13} aria-hidden="true" />,
  labels: <Tag size={13} aria-hidden="true" />,
  unreadDot: <Circle size={9} fill="currentColor" aria-hidden="true" />,
  attachmentCount: <Paperclip size={13} aria-hidden="true" />,
  replyCount: <Reply size={13} aria-hidden="true" />,
  pinned: <Icon name="pin" size={13} />,
  sentLast: <Forward size={13} aria-hidden="true" />,
  muted: <BellOff size={13} aria-hidden="true" />,
  todoRing: <Icon name="todoCircleCheck" size={13} />,
};

const LANE_TITLES: Record<RowLane, string> = { top: "Top", middle: "Middle", bottom: "Bottom", hidden: "Hidden" };
const PRESET_IDS: ThreadListPresetId[] = ["classic", "subjectFirst", "compact", "conversation", "custom"];

/** Everything `listedConversations` reads, plus what the preview rows name. */
const PREVIEW_MAIL_KEYS = [
  "account",
  "google",
  "people",
  "conversations",
  "messages",
  "gmailLabels",
  "nav",
  "search",
  "remoteSearch",
  "listPrefixes",
  "selectedID",
  "uiPreview",
] as const;

export function ThreadRowEditor({ onClose }: { onClose: () => void }) {
  const prefs = useAppPrefs();
  const layout = prefs.threadRowLayout.layout;
  const preset = prefs.threadRowLayout.preset;
  const [previewWidth, setPreviewWidth] = useState<240 | 360 | 640 | 720>(360);
  const wide = previewWidth >= 640;
  const [showQuick, setShowQuick] = useState(true);
  const [seed, setSeed] = useState(0);
  const [announcement, setAnnouncement] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  // The mailbox list as it stands. While Settings is open the store pick is
  // held at the snapshot from when it opened, so background sync cannot
  // repaint the preview mid-edit; layout prefs still apply live.
  const mail = useAppPick(PREVIEW_MAIL_KEYS);
  const listed = useMemo(() => listedConversations(mail), [mail]);
  const useReal = previewUsesRealThreads({
    hasAccount: Boolean(mail.account),
    uiPreview: mail.uiPreview,
    listedCount: listed.length,
  });
  const realRows = useMemo(() => previewThreads(listed, seed), [listed, seed]);
  const rowPeople: RowPeople = { account: mail.account, google: mail.google, people: mail.people };
  const previewGeo = layoutRowGeometry(layout, prefs.threadList.density, wide);

  const samples = useMemo(() => {
    const pool = [...SAMPLES];
    // Deterministic shuffle per seed, so Randomize gives a new set each press.
    let state = seed * 2654435761 + 97;
    const rand = () => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return state / 2147483648;
    };
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool;
  }, [seed]);

  // A shuffled set starts at the top, wherever the last set was scrolled to.
  useEffect(() => {
    if (previewRef.current) previewRef.current.scrollTop = 0;
  }, [seed]);

  useEffect(() => {
    returnFocus.current = document.activeElement as HTMLElement | null;
    dialogRef.current?.querySelector<HTMLElement>(".tl-editor-done")?.focus({ preventScroll: true });
    return () => returnFocus.current?.focus?.({ preventScroll: true });
  }, []);

  const announce = (message: string) => setAnnouncement(message);

  const layoutLanes: BoardLane[] = ROW_LANES.map((lane) => {
    return {
      id: lane,
      title: LANE_TITLES[lane],
      dashed: lane === "hidden",
      placeholder: lane === "hidden" ? "Drop an item here to hide it." : "Empty — this line takes no room.",
      items: layout[lane].map((entry, index) => {
        const id = entryId(entry) as RowItemId;
        if (id === "spacer") {
          return {
            key: `spacer:${lane}:${index}`,
            label: "space",
            spacer: true,
            onRemove: () => {
              setThreadRowLayout(removeSpacer(layout, lane, index));
              announce("Spacer removed.");
            },
          };
        }
        const forms = ROW_ITEM_FORMS[id];
        return {
          key: id,
          label: ROW_ITEM_TITLE[id],
          icon: ITEM_ICON[id],
          form: forms
            ? {
                value: entryForm(entry) ?? forms[0].form,
                options: forms,
                onChange: (form: string) => {
                  setThreadRowLayout(setItemForm(layout, id, form));
                  announce(`${ROW_ITEM_TITLE[id]}: ${forms.find((f) => f.form === form)?.title}.`);
                },
              }
            : undefined,
        };
      }),
    };
  });

  const moveLayout = (fromLane: string, fromIndex: number, toLane: string, toIndex: number): MoveOutcome => {
    const result = moveRowItem(layout, fromLane as RowLane, fromIndex, toLane as RowLane, toIndex);
    if (result.ok) setThreadRowLayout(result.layout);
    return result;
  };

  const restoreLayout = (snapshot: Record<string, string[]>) => {
    const rebuilt: ThreadRowLayout = { top: [], middle: [], bottom: [], hidden: [] };
    for (const lane of ROW_LANES) {
      for (const key of snapshot[lane] ?? []) {
        if (key.startsWith("spacer")) {
          rebuilt[lane].push("spacer");
        } else {
          const id = key as RowItemId;
          const current = ROW_LANES.flatMap((l) => layout[l]).find((entry) => entryId(entry) === id);
          rebuilt[lane].push(current ?? id);
        }
      }
    }
    setThreadRowLayout(normalizeThreadRowLayout(rebuilt));
  };

  const hover = hoverLanesFromSlots(prefs.rowQuickActions);
  const hoverChip = (id: RowQuickAction): Chip => ({
    key: id,
    label: ROW_QUICK_ACTIONS.find((action) => action.id === id)?.title ?? id,
    icon: resolveQuick(id, { id: "editor", unread: true, mailbox: "inbox", pinnedAt: null } as Conversation, null)?.icon,
  });
  const hoverLanes: BoardLane[] = [
    { id: "left", title: "Left", placeholder: "Drop an action here for the left of the pill.", items: hover.left.map(hoverChip) },
    { id: "right", title: "Right", placeholder: "Drop an action here for the right of the pill.", items: hover.right.map(hoverChip) },
    { id: "hidden", title: "Hidden", dashed: true, placeholder: "Drop an action here to hide it.", items: hover.hidden.map(hoverChip) },
  ];

  const moveHover = (fromLane: string, fromIndex: number, toLane: string, toIndex: number): MoveOutcome => {
    const result = moveHoverAction(hover, fromLane as HoverLane, fromIndex, toLane as HoverLane, toIndex);
    if (result.ok) patchAppPrefs({ rowQuickActions: slotsFromHoverLanes(result.lanes, prefs.rowQuickActions) });
    return result;
  };

  const restoreHover = (snapshot: Record<string, string[]>) => {
    patchAppPrefs({
      rowQuickActions: slotsFromHoverLanes(
        {
          left: (snapshot.left ?? []) as RowQuickAction[],
          right: (snapshot.right ?? []) as RowQuickAction[],
          hidden: (snapshot.hidden ?? []) as RowQuickAction[],
        },
        prefs.rowQuickActions,
      ),
    });
  };

  const isStock =
    preset === "classic" &&
    prefs.rowQuickActions.left === DEFAULT_ROW_QUICK.left &&
    prefs.rowQuickActions.right === DEFAULT_ROW_QUICK.right &&
    prefs.rowQuickActions.side === DEFAULT_ROW_QUICK.side &&
    prefs.rowQuickActions.more === DEFAULT_ROW_QUICK.more &&
    prefs.threadList.density === "default" && prefs.threadList.unread === "both" && !prefs.threadList.unreadFill;

  return createPortal(
    <div
      className="tl-editor-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="tl-editor"
        role="dialog"
        aria-modal="true"
        aria-label="Thread rows"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
      >
        <header className="tl-editor-head">
          <div>
            <h2>Thread rows</h2>
            <p>Choose what each thread row shows, and where. Every row stays the same height.</p>
          </div>
          <button type="button" className="tl-editor-close" aria-label="Close" onClick={onClose}>
            <X size={15} aria-hidden="true" />
          </button>
        </header>

        <div className="tl-editor-body">
          <div className="tl-editor-preview-head">
            <div className="tl-seg" role="radiogroup" aria-label="Preview width">
              {([240, 360, 640, 720] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  role="radio"
                  aria-checked={previewWidth === w}
                  className={previewWidth === w ? "is-on" : undefined}
                  onClick={() => setPreviewWidth(w)}
                >
                  {w}
                </button>
              ))}
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={showQuick}
              className="tl-editor-switch"
              onClick={() => setShowQuick((value) => !value)}
            >
              <span className={showQuick ? "tl-switch-track is-on" : "tl-switch-track"} aria-hidden="true">
                <i />
              </span>
              Hover actions
            </button>
            <button
              type="button"
              className="tl-editor-randomize"
              title={useReal ? "Shuffle which of your threads the preview shows" : "Shuffle the sample threads"}
              onClick={() => {
                setSeed((value) => value + 1);
                announce(useReal ? "Preview shuffled — a different set of your threads." : "Sample threads shuffled.");
              }}
            >
              <RefreshCw size={12} aria-hidden="true" /> Randomize
            </button>
          </div>
          <div className="tl-editor-well">
            <div className="tl-editor-preview-wrap">
              <div
                ref={previewRef}
                className={`tl-editor-preview tl-static-rows${previewWidth === 640 ? " is-wide" : previewWidth === 240 ? " is-w240" : previewWidth === 720 ? " is-w720" : ""}`}
                role="region"
                aria-label={useReal ? "Preview of your threads" : "Preview with sample threads"}
                tabIndex={0}
                style={{ maxHeight: previewGeo.height * 5 }}
                onClick={(event) => event.preventDefault()}
                onDoubleClick={(event) => event.preventDefault()}
                onContextMenu={(event) => event.preventDefault()}
                onDragStart={(event) => event.preventDefault()}
              >
                {useReal
                  ? realRows.map((conversation, index) => (
                      <RealRow
                        key={conversation.id}
                        conversation={conversation}
                        people={rowPeople}
                        labels={mail.gmailLabels}
                        selected={conversation.id === mail.selectedID}
                        wide={wide}
                        showHover={showQuick}
                        forceQuick={showQuick && index === 0}
                      />
                    ))
                  : samples.map((sample, index) => (
                      <SampleRow key={sample.id} sample={sample} wide={wide} showHover={showQuick} forceQuick={showQuick && index === 0} />
                    ))}
              </div>
              <p className="tl-editor-preview-note">
                {useReal
                  ? `Your threads${listed.length > realRows.length ? `, first ${realRows.length}` : ""} — scroll and hover to check the actions. Clicking a row here does nothing.`
                  : "Sample threads — scroll and hover to check the actions. Clicking a row here does nothing."}
              </p>
            </div>
          </div>

          <div className="tl-editor-section-head">
            <h3>Layout</h3>
            <span>Drag items to move them</span>
            <button
              type="button"
              className="tl-editor-spacer-btn"
              disabled={layout.top.filter((entry) => entry === "spacer").length >= MAX_SPACERS_PER_LANE}
              title={
                layout.top.filter((entry) => entry === "spacer").length >= MAX_SPACERS_PER_LANE
                  ? "The top line already has two spacers — drag one to another line instead."
                  : undefined
              }
              onClick={() => {
                setThreadRowLayout(addSpacer(layout, "top"));
                announce("Spacer added to the top line. Items before it stay left, items after it stay right.");
              }}
            >
              <Plus size={12} aria-hidden="true" /> Spacer
            </button>
          </div>
          <div className="tl-editor-presets" role="radiogroup" aria-label="Layout preset">
            {PRESET_IDS.map((id) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={preset === id}
                className={preset === id ? "is-on" : undefined}
                onClick={() => {
                  if (id !== "custom") setThreadListPreset(id);
                }}
              >
                {THREAD_LIST_PRESET_COPY[id].title}
              </button>
            ))}
          </div>
          <LaneBoard label="Thread row layout" lanes={layoutLanes} onMove={moveLayout} onRestore={restoreLayout} announce={announce} />
          <p className="tl-editor-note">
            Sender and subject can't both be hidden — a row needs one of them. The unread dot also follows the Unread style in Details below: Bold hides it wherever it sits.
          </p>

          <div className="tl-editor-section-head">
            <h3>Hover actions</h3>
            <span>Up to two custom actions, left to right in one pill with •••</span>
          </div>
          <div className="tl-group tl-hover-controls">
            <div className="tl-option">
              <div className="tl-option-text">
                <span className="tl-option-title">Pill position</span>
                <span className="tl-option-hint">Right takes the time's place on hover; left overlays the row start.</span>
              </div>
              <div className="tl-seg" role="radiogroup" aria-label="Hover pill position">
                {([["left", "Top left"], ["right", "Top right"]] as const).map(([id, title]) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={prefs.rowQuickActions.side === id}
                    className={prefs.rowQuickActions.side === id ? "is-on" : undefined}
                    onClick={() => {
                      patchAppPrefs({ rowQuickActions: { ...prefs.rowQuickActions, side: id } });
                      announce(`Hover pill: ${title.toLowerCase()}.`);
                    }}
                  >
                    {title}
                  </button>
                ))}
              </div>
            </div>
            <div className="tl-option">
              <div className="tl-option-text">
                <span className="tl-option-title">••• position</span>
                <span className="tl-option-hint">Where the conversation menu sits inside the pill.</span>
              </div>
              <div className="tl-seg" role="radiogroup" aria-label="Conversation menu position in hover pill">
                {([["start", "First"], ["end", "Last"]] as const).map(([id, title]) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={prefs.rowQuickActions.more === id}
                    className={prefs.rowQuickActions.more === id ? "is-on" : undefined}
                    onClick={() => {
                      patchAppPrefs({ rowQuickActions: { ...prefs.rowQuickActions, more: id } });
                      announce(`Conversation menu: ${title.toLowerCase()} in the pill.`);
                    }}
                  >
                    {title}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <LaneBoard label="Hover actions" lanes={hoverLanes} onMove={moveHover} onRestore={restoreHover} announce={announce} />
          <p className="tl-editor-note">
            Left and Right are the pill's order, exactly as the preview shows. Dropping an action on an occupied slot swaps it with the one there.
          </p>

          <div className="tl-editor-section-head">
            <h3>Details</h3>
            <span>Density and unread styling</span>
          </div>
          <div className="tl-group">
            <div className="tl-option">
              <div className="tl-option-text"><span className="tl-option-title">Density</span></div>
              <div className="tl-seg" role="radiogroup" aria-label="Density">
                {([["compact","Compact"],["default","Default"],["comfy","Comfy"]] as const).map(([id,title]) => (
                  <button key={id} type="button" role="radio" aria-checked={prefs.threadList.density===id} className={prefs.threadList.density===id?"is-on":undefined} onClick={()=>patchThreadListPrefs({density:id})}>{title}</button>
                ))}
              </div>
            </div>
            <div className="tl-option">
              <div className="tl-option-text"><span className="tl-option-title">Unread</span></div>
              <div className="tl-seg" role="radiogroup" aria-label="Unread">
                {THREAD_LIST_UNREAD.map((o)=>(
                  <button key={o.id} type="button" role="radio" aria-checked={prefs.threadList.unread===o.id} className={prefs.threadList.unread===o.id?"is-on":undefined} onClick={()=>patchThreadListPrefs({unread:o.id})}>{o.title}</button>
                ))}
              </div>
            </div>
            <div className="tl-option">
              <div className="tl-option-text"><span className="tl-option-title">Unread background</span></div>
              <PrefSwitch label="Unread background" on={prefs.threadList.unreadFill} onChange={(unreadFill)=>patchThreadListPrefs({unreadFill})} />
            </div>
          </div>
        </div>

        <footer className="tl-editor-foot">
          <button
            type="button"
            className="tl-editor-reset"
            disabled={isStock}
            onClick={() => {
              setThreadListPreset("classic");
              patchAppPrefs({ rowQuickActions: { ...DEFAULT_ROW_QUICK } });
              patchThreadListPrefs({ density: "default", unread: "both", unreadFill: false });
              announce("Reset to the Classic layout and default hover actions.");
            }}
          >
            <RotateCcw size={12} aria-hidden="true" /> Reset
          </button>
          <button type="button" className="tl-editor-done" onClick={onClose}>
            Done
          </button>
        </footer>
        <div className="sr-only" aria-live="polite">
          {announcement}
        </div>
      </div>
    </div>,
    document.body,
  );
}
