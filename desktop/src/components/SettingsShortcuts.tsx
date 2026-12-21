import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Search } from "lucide-react";
import {
  COMPOSER_SHORTCUT_NOTE,
  SHORTCUT_SCOPE_LABELS,
  SHORTCUT_SECTIONS,
  SHORTCUTS,
  assignBinding,
  bindingFromEvent,
  bindingsEqual,
  checkBinding,
  clearShortcutSettingsFocus,
  findShortcutConflict,
  formatShortcutLabel,
  getBinding,
  getShortcutFocusRequest,
  resetBinding,
  resetBindings,
  setShortcutRecording,
  subscribeShortcutFocus,
  swapBindings,
  unbindShortcut,
  useShortcutBindings,
  type ShortcutBinding,
  type ShortcutDefinition,
  type ShortcutId,
} from "../shortcuts";
import { patchAppPrefs, useAppPrefs } from "../appPrefs";
import { COPY_SHORTCUT_TARGETS, type CopyShortcutTarget } from "../copyLinks";
import { goSequenceParts, goTargetForShortcut, type GoContext } from "../goTo";
import { shortcutNavLabel } from "../inboxSort";
import { stepPersonItem } from "../personPopoverNav";
import { EmptyIllustration } from "./empty-art/EmptyArt";
import { EmptyState, SurfaceHint } from "./EmptyState";
import { Keycaps, ShortcutKeys } from "./ShortcutHint";
import { GeneralSection } from "./SettingsGeneral";

export function SettingsShortcuts() {
  useShortcutBindings();
  const prefs = useAppPrefs();
  const [recording, setRecording] = useState<ShortcutId | null>(null);
  const [note, setNote] = useState("");
  const [query, setQuery] = useState("");
  const [focusedId, setFocusedId] = useState<ShortcutId | null>(null);
  /** A chord that another action already has, waiting on Swap, Replace, or Cancel. */
  const [pending, setPending] = useState<{ id: ShortcutId; binding: ShortcutBinding; with: ShortcutDefinition } | null>(null);
  const armedAt = useRef(0);
  const rowRefs = useRef(new Map<ShortcutId, HTMLButtonElement>());
  const focusRequest = useSyncExternalStore(subscribeShortcutFocus, getShortcutFocusRequest, getShortcutFocusRequest);
  const seenFocus = useRef(0);

  const startRecording = (id: ShortcutId) => {
    setPending(null);
    setNote(`Type a shortcut for ${SHORTCUTS.find((item) => item.id === id)?.label ?? "this action"}.`);
    setShortcutRecording(id);
    armedAt.current = Date.now();
    setFocusedId(id);
    setRecording(id);
    queueMicrotask(() => rowRefs.current.get(id)?.focus({ preventScroll: true }));
  };

  useEffect(() => {
    if (!recording) {
      setShortcutRecording(null);
      if (focusedId) {
        queueMicrotask(() => rowRefs.current.get(focusedId)?.focus({ preventScroll: true }));
      }
      return;
    }

    setShortcutRecording(recording);
    armedAt.current = Date.now();

    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (Date.now() - armedAt.current < 300) return;

      if (e.key === "Escape" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        if (recording === "cancel") {
          const binding = { key: "escape" };
          const displaced = assignBinding(recording, binding);
          setNote(
            displaced ? `${displaced.label} was cleared because it used ${formatShortcutLabel(binding)}.` : "",
          );
        } else {
          setNote("");
        }
        setRecording(null);
        return;
      }

      if ((e.key === "Backspace" || e.key === "Delete") && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        const def = SHORTCUTS.find((item) => item.id === recording);
        unbindShortcut(recording);
        setNote(def ? `Unbound ${def.label}.` : "");
        setRecording(null);
        return;
      }

      const binding = bindingFromEvent(e);
      if (!binding) return;

      const check = checkBinding(recording, binding);
      if (check.status === "invalid") {
        setNote(check.reason);
        return;
      }
      if (check.status === "conflict") {
        setPending({ id: recording, binding, with: check.with });
        setNote("");
        setRecording(null);
        return;
      }

      assignBinding(recording, binding);
      setNote("");
      setRecording(null);
    };

    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording, focusedId]);

  useLayoutEffect(() => {
    const request = focusRequest;
    if (!request.id || request.token === seenFocus.current) return;
    if (query !== "") {
      setQuery("");
      return;
    }
    const id = request.id;
    const token = request.token;
    const apply = () => {
      const row = rowRefs.current.get(id);
      if (!row) return false;
      setFocusedId(id);
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: "nearest" });
      return true;
    };
    if (!apply()) {
      seenFocus.current = token;
      clearShortcutSettingsFocus(token);
      return;
    }
    seenFocus.current = token;
    const frame = window.requestAnimationFrame(() => {
      apply();
      clearShortcutSettingsFocus(token);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusRequest, query]);

  const finishPending = (message: string, id: ShortcutId) => {
    setPending(null);
    setNote(message);
    setFocusedId(id);
    queueMicrotask(() => rowRefs.current.get(id)?.focus({ preventScroll: true }));
  };

  const resolvePending = (choice: "swap" | "replace" | "cancel") => {
    if (!pending) return;
    const { id, binding, with: other } = pending;
    const label = SHORTCUTS.find((item) => item.id === id)?.label ?? "this action";
    if (choice === "cancel") {
      finishPending("", id);
    } else if (choice === "swap") {
      swapBindings(id, binding);
      const mine = getBinding(other.id);
      finishPending(
        mine.key
          ? `${label} is now ${formatShortcutLabel(binding)}. ${other.label} took ${formatShortcutLabel(mine)}.`
          : `${label} is now ${formatShortcutLabel(binding)}. ${other.label} is unbound.`,
        id,
      );
    } else {
      assignBinding(id, binding);
      finishPending(`${label} is now ${formatShortcutLabel(binding)}. ${other.label} is unbound.`, id);
    }
  };

  const goCtx: GoContext = {
    inboxSortMode: prefs.inboxSortMode,
    waitingEnabled: prefs.waitingEnabled,
    legacySentMailbox: prefs.legacySentMailbox,
  };

  const sequenceFor = (id: ShortcutId) => {
    const second = goTargetForShortcut(id, goCtx)?.key;
    if (!second) return [];
    return goSequenceParts(getBinding("openGo"), second);
  };

  const matchesQuery = (id: ShortcutId, label: string, description: string) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    const scopeText = (SHORTCUTS.find((item) => item.id === id)?.scopes ?? [])
      .map((scope) => SHORTCUT_SCOPE_LABELS[scope].toLowerCase())
      .join(" ");
    const bindingLabel = formatShortcutLabel(getBinding(id)).toLowerCase();
    const sequence = sequenceFor(id).join(" ").toLowerCase();
    const sequenceTight = sequenceFor(id).join("").toLowerCase();
    return (
      label.toLowerCase().includes(q) ||
      description.toLowerCase().includes(q) ||
      scopeText.includes(q) ||
      bindingLabel.includes(q) ||
      sequence.includes(q) ||
      sequenceTight.includes(q)
    );
  };

  const sections = SHORTCUT_SECTIONS.map((section) => {
    const actions = SHORTCUTS.filter((shortcut) => {
      if (
        !prefs.waitingEnabled &&
        (shortcut.id === "navWaiting" || shortcut.id === "dismissWaiting" || shortcut.id === "goKeyWaiting")
      ) {
        return false;
      }
      const label = shortcutNavLabel(shortcut.id, prefs.inboxSortMode) ?? shortcut.label;
      return shortcut.section === section.id && matchesQuery(shortcut.id, label, shortcut.description);
    });
    return { section, actions };
  }).filter((item) => item.actions.length > 0);

  const visibleIds = sections.flatMap((item) => item.actions.map((shortcut) => shortcut.id));

  const focusRow = (id: ShortcutId | undefined) => {
    if (!id) return;
    setFocusedId(id);
    const row = rowRefs.current.get(id);
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
  };

  const onPaneKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && query.trim() && !recording) {
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
      return;
    }
    if (recording) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (
      event.key !== "ArrowDown" &&
      event.key !== "ArrowUp" &&
      event.key !== "Home" &&
      event.key !== "End"
    ) {
      return;
    }

    const target = event.target instanceof HTMLElement ? event.target : null;
    if (!target || target.closest(".shortcut-reset")) return;
    if (!visibleIds.length) return;

    const inRow = target.closest<HTMLElement>("[data-shortcut-id]");
    const inChrome = Boolean(target.closest(".settings-search, [data-shortcut-restore]"));
    if (!inRow && !inChrome) return;

    event.preventDefault();
    event.stopPropagation();

    if (!inRow) {
      focusRow(event.key === "ArrowUp" || event.key === "End" ? visibleIds[visibleIds.length - 1] : visibleIds[0]);
      return;
    }

    const currentId = (inRow.dataset.shortcutId as ShortcutId | undefined) ?? focusedId;
    const current = currentId ? visibleIds.indexOf(currentId) : -1;
    focusRow(visibleIds[stepPersonItem(visibleIds.length, current, event.key)]);
  };

  return (
    <div
      className="settings-shortcuts"
      onKeyDown={onPaneKeyDown}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        setFocusedId(null);
      }}
    >
      <header className="settings-header">
        <div>
          <h2>Keyboard shortcuts</h2>
          <p>Click or ↵ a row, then press the new keys. ⎋ cancels. ⌫ unbinds.</p>
        </div>
        <div className="settings-header-actions">
          <button
            className="text-btn"
            type="button"
            data-shortcut-restore=""
            onClick={() => {
              resetBindings();
              setNote("Restored the default shortcuts.");
              setPending(null);
              setRecording(null);
            }}
            onFocus={() => setFocusedId(null)}
          >
            Reset all
          </button>
          <label className="settings-search">
            <Search size={14} strokeWidth={1.75} aria-hidden />
            <input
              type="search"
              value={query}
              placeholder="Filter shortcuts"
              aria-label="Filter shortcuts"
              onChange={(e) => {
                setQuery(e.target.value);
                setNote("");
              }}
              onFocus={() => setFocusedId(null)}
            />
          </label>
        </div>
      </header>

      <div className="settings-body settings-shortcuts-body">
        {!query.trim() || /copy|clipboard|link/.test(query.trim().toLowerCase()) ? (
          <GeneralSection
            kicker="What Copy writes"
            note="What the Copy shortcut puts on the clipboard for the open thread."
            extra={
              <label className="shortcut-copy-target">
                Copies
                <select
                  aria-label="What Copy writes"
                  value={prefs.copyShortcutTarget}
                  onChange={(event) =>
                    patchAppPrefs({ copyShortcutTarget: event.target.value as CopyShortcutTarget })
                  }
                >
                  {COPY_SHORTCUT_TARGETS.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
            }
          />
        ) : null}
        {sections.length === 0 ? (
          <EmptyState
            title="No shortcuts match"
            art={<EmptyIllustration name="no-shortcuts" />}
            hint={
              query.trim() ? (
                <SurfaceHint label="Clear" onClick={() => setQuery("")} />
              ) : null
            }
          />
        ) : (
          <div className="shortcut-well">
            {sections.map(({ section, actions }) => (
              <section key={section.id} className="shortcut-section">
                <div className="shortcut-section-head">
                  <h3 className="shortcut-section-kicker">{section.title}</h3>
                  {section.id === "composer" ? (
                    <span className="shortcut-section-note">{COMPOSER_SHORTCUT_NOTE}</span>
                  ) : null}
                </div>
                <ul className="shortcut-list">
                  {actions.map((shortcut) => {
                    const binding = getBinding(shortcut.id);
                    const sequence = sequenceFor(shortcut.id);
                    const isDefault = bindingsEqual(binding, shortcut.default);
                    const isListening = recording === shortcut.id;
                    const conflict = findShortcutConflict(shortcut.id, binding);
                    const custom = !isDefault && Boolean(binding.key);
                    const selected = focusedId === shortcut.id;
                    const rowClass = [
                      "shortcut-row",
                      isListening ? "is-listening" : "",
                      conflict ? "has-conflict" : "",
                      selected ? "is-selected" : "",
                    ]
                      .filter(Boolean)
                      .join(" ");

                    return (
                      <li key={shortcut.id} className="shortcut-row-wrap">
                        <button
                          className={rowClass}
                          type="button"
                          data-shortcut-id={shortcut.id}
                          aria-pressed={isListening}
                          ref={(el) => {
                            if (el) rowRefs.current.set(shortcut.id, el);
                            else rowRefs.current.delete(shortcut.id);
                          }}
                          onClick={() => startRecording(shortcut.id)}
                          onFocus={() => setFocusedId(shortcut.id)}
                        >
                          <div className="shortcut-info">
                            <div className="shortcut-title">
                              <strong>{shortcutNavLabel(shortcut.id, prefs.inboxSortMode) ?? shortcut.label}</strong>
                              {conflict ? (
                                <span className="shortcut-badge is-conflict">
                                  Conflicts with {conflict.label}
                                </span>
                              ) : custom ? (
                                <span className="shortcut-badge">Custom</span>
                              ) : null}
                            </div>
                            <span className="shortcut-desc">{shortcut.description}</span>
                            <span className="shortcut-scope">
                              {shortcut.scopes.map((scope) => SHORTCUT_SCOPE_LABELS[scope]).join(" · ")}
                            </span>
                          </div>
                          <div className={sequence.length ? "shortcut-actions has-sequence" : "shortcut-actions"}>
                            {isListening ? (
                              <span className="shortcut-listening-pill">Listening</span>
                            ) : (
                              <>
                                {binding.key || sequence.length === 0 ? <ShortcutKeys binding={binding} /> : null}
                                {sequence.length ? (
                                  <span className="shortcut-sequence">
                                    {binding.key ? <span className="shortcut-or">or</span> : null}
                                    <Keycaps parts={sequence} />
                                  </span>
                                ) : null}
                              </>
                            )}
                          </div>
                        </button>
                        {!isListening && (!isDefault || binding.key) ? (
                          <div className="shortcut-row-tools">
                            {binding.key ? (
                              <button
                                className="text-btn shortcut-unbind"
                                type="button"
                                onClick={() => {
                                  unbindShortcut(shortcut.id);
                                  setPending(null);
                                  setNote(`Unbound ${shortcut.label}.`);
                                  setFocusedId(shortcut.id);
                                  queueMicrotask(() => rowRefs.current.get(shortcut.id)?.focus({ preventScroll: true }));
                                }}
                                title="Remove this shortcut"
                              >
                                Unbind
                              </button>
                            ) : null}
                            {!isDefault ? (
                              <button
                                className="text-btn shortcut-reset"
                                type="button"
                                onClick={() => {
                                  resetBinding(shortcut.id);
                                  setPending(null);
                                  setNote(`Restored the default for ${shortcut.label}.`);
                                  setFocusedId(shortcut.id);
                                  queueMicrotask(() => rowRefs.current.get(shortcut.id)?.focus({ preventScroll: true }));
                                }}
                                title="Restore default"
                              >
                                Reset
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                        {pending?.id === shortcut.id ? (
                          <div
                            className="shortcut-conflict"
                            role="alertdialog"
                            aria-label="Shortcut conflict"
                            onKeyDown={(event) => {
                              if (event.key === "Escape") {
                                event.preventDefault();
                                event.stopPropagation();
                                resolvePending("cancel");
                              }
                            }}
                          >
                            <p>
                              <strong>{formatShortcutLabel(pending.binding)}</strong> already runs{" "}
                              <strong>{pending.with.label}</strong>
                              {pending.with.scopes.length ? ` (${pending.with.scopes.map((scope) => SHORTCUT_SCOPE_LABELS[scope]).join(", ")})` : ""}.
                            </p>
                            <div className="shortcut-conflict-actions">
                              <button
                                className="text-btn is-primary"
                                type="button"
                                autoFocus
                                onClick={() => resolvePending("swap")}
                                title={`Give ${pending.with.label} the keys ${shortcut.label} had`}
                              >
                                Swap
                              </button>
                              <button className="text-btn" type="button" onClick={() => resolvePending("replace")}>
                                Replace
                              </button>
                              <button className="text-btn" type="button" onClick={() => resolvePending("cancel")}>
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
        {note ? <p className="pref-note">{note}</p> : null}
      </div>
    </div>
  );
}
