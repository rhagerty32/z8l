import { Check, Plus } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import {
  labelPickerOptions,
  movePickerOptions,
  pickerKeyAction,
  snoozePickerOptions,
  type PickerOption,
} from "../actionPicker";
import { parseNaturalWhen } from "../naturalWhen";
import { Icon } from "../icons";
import { listSchedulePresets, resolveSchedulePreset } from "../schedulePresets";
import type { ShortcutBinding } from "../shortcuts";
import { formatSnoozeWhen, isSnoozed } from "../snooze";
import { actions, useAppPick, type AppState } from "../store";
import { applyLabelSelection, bulkMove, bulkSnooze, bulkUnsnooze, idsTouching } from "../threadBulk";
import { closeThreadPicker, getThreadPicker, subscribeThreadPicker } from "../threadPicker";
import type { Mailbox } from "../types";
import { placeAnchoredPopover } from "./ContextMenu";
import { LabelTagIcon } from "./LabelTag";
import { ShortcutKeys } from "./ShortcutHint";

const UP: ShortcutBinding = { key: "arrowup" };
const DOWN: ShortcutBinding = { key: "arrowdown" };
const J: ShortcutBinding = { key: "j" };
const K: ShortcutBinding = { key: "k" };
const ENTER: ShortcutBinding = { key: "enter" };
const ESCAPE: ShortcutBinding = { key: "escape" };
const SPACE: ShortcutBinding = { key: "space" };
const X: ShortcutBinding = { key: "x" };

const MOVE_FOLDERS: { id: Mailbox; label: string; icon: "primary" | "archive" | "spam" | "trash" }[] = [
  { id: "inbox", label: "Inbox", icon: "primary" },
  { id: "archive", label: "Archive", icon: "archive" },
  { id: "spam", label: "Spam", icon: "spam" },
  { id: "trash", label: "Trash", icon: "trash" },
];

const PICKER_KEYS = ["conversations", "gmailLabels"] as const;

export function ThreadActionPicker() {
  const request = useSyncExternalStore(subscribeThreadPicker, getThreadPicker, getThreadPicker);
  if (!request) return null;
  return <PickerFrame key={request.token} />;
}

function PickerFrame() {
  const state = useAppPick(PICKER_KEYS);
  const request = getThreadPicker();
  const inputRef = useRef<HTMLInputElement>(null);
  const moveSeeded = useRef(false);
  const activeRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(() =>
    request ? placeAnchoredPopover(request.anchor, 300, 320, "end") : { left: 0, top: 0 },
  );
  const [query, setQuery] = useState(request?.query ?? "");
  const [active, setActive] = useState(0);
  const [labelOn, setLabelOn] = useState<string[]>(() => {
    if (!request || request.kind !== "label") return [];
    const conversation = state.conversations.find((item) => item.id === request.conversationId);
    return [...(conversation?.userLabelIDs ?? [])];
  });

  const conversation = request
    ? state.conversations.find((item) => item.id === request.conversationId) ?? null
    : null;
  const threadCount = request ? idsTouching(request.conversationId).length : 1;

  const rows = useMemo(() => {
    if (!request || !conversation) return [];
    if (request.kind === "label") {
      return labelPickerOptions(state.gmailLabels, new Set(labelOn), query);
    }
    if (request.kind === "move") {
      return movePickerOptions(MOVE_FOLDERS, conversation.mailbox, query);
    }
    const presets = listSchedulePresets().map((preset) => ({
      id: preset.id,
      label: preset.label,
      hint: formatSnoozeWhen(resolveSchedulePreset(preset)),
    }));
    return snoozePickerOptions(presets, query, new Date(), isSnoozed(conversation.id));
  }, [conversation, labelOn, query, request, state.gmailLabels]);

  const activeIndex = rows.length === 0 ? 0 : Math.min(active, rows.length - 1);
  const activeRow = rows[activeIndex] ?? null;

  useLayoutEffect(() => {
    const focus = () => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      const end = el.value.length;
      el.setSelectionRange(end, end);
    };
    focus();
    const frame = window.requestAnimationFrame(focus);
    return () => window.cancelAnimationFrame(frame);
  }, [request?.token]);

  useLayoutEffect(() => {
    if (request?.kind !== "move" || moveSeeded.current) return;
    moveSeeded.current = true;
    const index = rows.findIndex((row) => !row.checked);
    if (index > 0) setActive(index);
  }, [request?.kind, rows]);

  useLayoutEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, rows]);

  useEffect(() => {
    if (!request) return;
    const onDown = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest("[data-z8l-picker]")) return;
      event.preventDefault();
      closeThreadPicker(true);
    };
    window.addEventListener("mousedown", onDown, true);
    return () => window.removeEventListener("mousedown", onDown, true);
  }, [request]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || !request) return;
    const fit = () => {
      const el = rootRef.current;
      if (!el || !request) return;
      const next = placeAnchoredPopover(request.anchor, el.offsetWidth || 300, el.offsetHeight || 280, "end");
      setPos((prev) => (prev.left === next.left && prev.top === next.top ? prev : next));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(root);
    window.addEventListener("resize", fit);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [request]);

  if (!request || !conversation) return null;

  const finish = (restore: boolean) => closeThreadPicker(restore);

  const applyRow = (row: PickerOption) => {
    if (request.kind === "label") {
      if (row.kind === "create") {
        const name = query.trim();
        if (!name) return;
        void actions()
          .createUserLabel(name)
          .then((created) => {
            applyLabelSelection(request.conversationId, [...labelOn, created.id]);
            finish(true);
          })
          .catch(() => {
            inputRef.current?.focus();
          });
        return;
      }
      applyLabelSelection(request.conversationId, labelOn);
      finish(true);
      return;
    }
    if (request.kind === "move") {
      if (row.checked || row.id === conversation.mailbox) return;
      bulkMove(request.conversationId, row.id as Mailbox);
      finish(false);
      return;
    }
    if (row.kind === "wake") {
      bulkUnsnooze(request.conversationId);
      finish(false);
      return;
    }
    if (row.kind === "typed") {
      const parsed = parseNaturalWhen(query, new Date());
      if (!parsed) return;
      bulkSnooze(request.conversationId, parsed.at);
      finish(false);
      return;
    }
    const preset = listSchedulePresets().find((item) => item.id === row.id);
    if (!preset) return;
    bulkSnooze(request.conversationId, resolveSchedulePreset(preset));
    finish(false);
  };

  const toggleRow = (row: PickerOption) => {
    if (row.kind !== "option") return;
    setLabelOn((current) =>
      current.includes(row.id) ? current.filter((id) => id !== row.id) : [...current, row.id],
    );
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const action = pickerKeyAction(
      event.key,
      { meta: event.metaKey, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey },
      { query, mode: request.kind === "label" ? "label" : "single", activeKind: activeRow?.kind ?? null },
    );
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    if (action === "close") {
      finish(true);
      return;
    }
    if (action === "apply") {
      if (activeRow) applyRow(activeRow);
      return;
    }
    if (action === "toggle") {
      if (activeRow) toggleRow(activeRow);
      return;
    }
    if (action === "home") {
      setActive(0);
      return;
    }
    if (action === "end") {
      setActive(rows.length === 0 ? 0 : rows.length - 1);
      return;
    }
    setActive((index) => {
      const length = rows.length;
      if (length === 0) return 0;
      const current = Math.min(index, length - 1);
      const delta = action === "move-next" ? 1 : -1;
      return (current + delta + length) % length;
    });
  };

  const title = request.kind === "label" ? "Label" : request.kind === "move" ? "Move" : "Remind me later";
  const placeholder =
    request.kind === "label"
      ? threadCount > 1
        ? `Filter labels · ${threadCount} threads`
        : "Filter labels"
      : request.kind === "move"
        ? threadCount > 1
          ? `Filter folders · ${threadCount} threads`
          : "Filter folders"
        : "Time, like tomorrow or 2h";
  const listId = "thread-action-picker-list";
  const activeId = activeRow ? `thread-picker-${activeRow.id}` : undefined;

  return createPortal(
    <div
      ref={rootRef}
      className="menu action-picker"
      data-z8l-menu=""
      data-z8l-picker=""
      role="dialog"
      aria-label={title}
      style={{ left: pos.left, top: pos.top }}
      onKeyDown={onKeyDown}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <label className="action-picker-filter">
        <Icon name="search" size={14} />
        <input
          ref={inputRef}
          value={query}
          placeholder={placeholder}
          spellCheck={false}
          aria-label={placeholder}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={activeId}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
        />
      </label>
      {rows.length === 0 ? (
        <p className="action-picker-note" id={listId} role="status">
          {query.trim() ? `Nothing for “${query.trim()}”.` : "Nothing to choose."}
        </p>
      ) : (
        <div className="action-picker-list" id={listId} role="listbox" aria-label={title}>
          {rows.map((row, index) => {
            const selected = index === activeIndex;
            return (
              <button
                key={row.id}
                id={`thread-picker-${row.id}`}
                ref={selected ? activeRef : undefined}
                type="button"
                role="option"
                aria-selected={selected}
                aria-checked={row.checked || undefined}
                tabIndex={-1}
                className={[
                  selected ? "is-active" : "",
                  row.checked ? "is-checked" : "",
                  row.kind === "create" ? "action-picker-create" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                onMouseEnter={() => setActive(index)}
                onClick={() => {
                  if (request.kind === "label" && row.kind === "option") {
                    toggleRow(row);
                    inputRef.current?.focus();
                    return;
                  }
                  applyRow(row);
                }}
              >
                <span className="menu-icon">{rowIcon(request.kind, row, state)}</span>
                <span className="menu-label">{row.label}</span>
                {row.hint ? <span className="menu-hint">{row.hint}</span> : null}
                {row.checked ? (
                  <span className="menu-check">
                    <Check size={14} strokeWidth={2} aria-hidden />
                  </span>
                ) : null}
                {selected ? <ShortcutKeys binding={ENTER} /> : null}
              </button>
            );
          })}
        </div>
      )}
      <p className="menu-hints">
        <span>
          <ShortcutKeys binding={UP} />
          <ShortcutKeys binding={DOWN} />
          <ShortcutKeys binding={J} />
          <ShortcutKeys binding={K} />
          move
        </span>
        {request.kind === "label" ? (
          <span>
            <ShortcutKeys binding={SPACE} />
            <ShortcutKeys binding={X} />
            toggle
          </span>
        ) : null}
        <span>
          <ShortcutKeys binding={ENTER} />
          {request.kind === "label" ? "apply" : "choose"}
        </span>
        <span>
          <ShortcutKeys binding={ESCAPE} />
          close
        </span>
      </p>
    </div>,
    document.body,
  );
}

function rowIcon(kind: "label" | "snooze" | "move", row: PickerOption, state: Pick<AppState, "gmailLabels">) {
  if (row.kind === "create") return <Plus size={14} strokeWidth={1.75} aria-hidden />;
  if (kind === "snooze" || row.kind === "wake" || row.kind === "typed") return <Icon name="snooze" size={14} />;
  if (kind === "move") {
    const folder = MOVE_FOLDERS.find((item) => item.id === row.id);
    return <Icon name={folder?.icon ?? "archive"} size={14} />;
  }
  const label = state.gmailLabels.find((item) => item.id === row.id);
  if (!label) return <Icon name="tag" size={14} />;
  return <LabelTagIcon label={label} />;
}
