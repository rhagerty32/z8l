import { PenLine } from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  ALIGN_TITLES,
  BLOCK_TITLES,
  CONTACT_KIND_TITLES,
  CONTACT_LAYOUT_TITLES,
  DIVIDER_STYLE_TITLES,
  FONT_TITLES,
  SOCIAL_META,
  TEMPLATE_TITLES,
  TEXT_ROLE_TITLES,
  applyingPerson,
  applyTemplate,
  canvasTitle,
  compiledHTML,
  emptyBlock,
  setColumnCount,
  wrappedHTML,
  type MailSignature,
  type SignatureAlign,
  type SignatureBlock,
  type SignatureBlockKind,
  type SignatureContactKind,
  type SignatureContactLayout,
  type SignatureDividerStyle,
  type SignatureFont,
  type SignatureSocialNetwork,
  type SignatureTemplate,
  type SignatureTextRole,
} from "../mailSignature";
import { stepPersonItem } from "../personPopoverNav";
import type { ShortcutBinding } from "../shortcuts";
import { setSignature, useSignature } from "../signatureStore";
import type { AppState } from "../store";
import type { Person } from "../types";
import { EmptyState } from "./EmptyState";
import { ShortcutKeys } from "./ShortcutHint";

const KINDS: SignatureBlockKind[] = [
  "text",
  "image",
  "contact",
  "grid",
  "divider",
  "spacer",
  "social",
  "button",
  "disclaimer",
  "html",
];

const TEMPLATES: SignatureTemplate[] = [
  "classic",
  "logoLeft",
  "photoCard",
  "compact",
  "banner",
  "minimal",
  "team",
  "legal",
];

const FONTS = Object.keys(FONT_TITLES) as SignatureFont[];

const ENTER_BINDING: ShortcutBinding = { key: "enter" };
const ESCAPE_BINDING: ShortcutBinding = { key: "escape" };
const BACKSPACE_BINDING: ShortcutBinding = { key: "backspace" };
const UP_BINDING: ShortcutBinding = { key: "arrowup" };
const DOWN_BINDING: ShortcutBinding = { key: "arrowdown" };
const DUPLICATE_BINDING: ShortcutBinding = { key: "d", meta: true };

function accountPerson(state: AppState): Person | null {
  if (!state.account) return null;
  return (
    state.people[state.account.email] ?? {
      name: state.account.displayName,
      email: state.account.email,
      initials: state.account.displayName.slice(0, 1).toUpperCase(),
      color: state.account.color,
    }
  );
}

function isTypingField(target: HTMLElement | null): boolean {
  if (!target) return false;
  return Boolean(target.closest("input, textarea, select"));
}

export function SettingsSignature({ state }: { state: AppState }) {
  const signature = useSignature();
  const [selectedID, setSelectedID] = useState(signature.blocks[0]?.id ?? "");
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [armed, setArmed] = useState(false);
  const [note, setNote] = useState("");
  const paneRef = useRef<HTMLDivElement>(null);
  const inspectorRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  const person = accountPerson(state);
  const selected = signature.blocks.find((block) => block.id === selectedID) ?? null;
  const preview = useMemo(() => wrappedHTML(signature), [signature]);
  const blockIds = useMemo(() => signature.blocks.map((block) => block.id), [signature.blocks]);

  const patch = (next: MailSignature) => {
    setSignature(next);
  };

  const updateSelected = (partial: Partial<SignatureBlock>) => {
    if (!selected) return;
    patch({
      ...signature,
      blocks: signature.blocks.map((block) =>
        block.id === selected.id ? { ...block, ...partial } : block,
      ),
    });
  };

  const updateArmedFrom = (target: EventTarget | null) => {
    if (!(target instanceof HTMLElement) || !paneRef.current?.contains(target)) {
      setArmed(false);
      return;
    }
    setArmed(Boolean(target.closest("[data-sig-block-id], [data-sig-inspector], textarea.sig-html")));
  };

  const focusRow = (id: string | undefined) => {
    if (!id) return;
    setSelectedID(id);
    setFocusedId(id);
    const row = rowRefs.current.get(id);
    const target = row?.querySelector<HTMLElement>("[data-sig-control='row']");
    target?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
    setArmed(true);
  };

  const focusInspector = () => {
    const field = inspectorRef.current?.querySelector<HTMLElement>(
      "input:not([type='file']):not([disabled]), textarea:not([disabled]), select:not([disabled]), button.pref-switch:not([disabled])",
    );
    field?.focus({ preventScroll: true });
    if (field) setArmed(true);
  };

  const focusToolbar = () => {
    const target =
      paneRef.current?.querySelector<HTMLElement>(".pref-switch:not([disabled])") ??
      paneRef.current?.querySelector<HTMLElement>(".pref-segment.sig-mode button");
    target?.focus({ preventScroll: true });
    setFocusedId(null);
    setArmed(false);
  };

  const addBlock = (kind: SignatureBlockKind) => {
    const block = emptyBlock(kind);
    patch({ ...signature, blocks: [...signature.blocks, block] });
    setNote(`Added ${BLOCK_TITLES[kind].toLowerCase()}.`);
    queueMicrotask(() => focusRow(block.id));
  };

  const moveBlock = (index: number, delta: number) => {
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= signature.blocks.length) return;
    const next = [...signature.blocks];
    [next[index], next[nextIndex]] = [next[nextIndex]!, next[index]!];
    patch({ ...signature, blocks: next });
  };

  const duplicateBlock = (block: SignatureBlock, index: number) => {
    const copy = { ...block, id: crypto.randomUUID() };
    const next = [...signature.blocks];
    next.splice(index + 1, 0, copy);
    patch({ ...signature, blocks: next });
    setNote(`Duplicated ${canvasTitle(block)}.`);
    queueMicrotask(() => focusRow(copy.id));
  };

  const removeBlock = (block: SignatureBlock, index: number) => {
    const next = signature.blocks.filter((item) => item.id !== block.id);
    patch({ ...signature, blocks: next });
    setNote(`Removed ${canvasTitle(block)}.`);
    if (selectedID === block.id) setSelectedID(next[Math.min(index, next.length - 1)]?.id ?? "");
    const nextFocus = next[Math.min(index, next.length - 1)]?.id;
    if (nextFocus) queueMicrotask(() => focusRow(nextFocus));
    else {
      setFocusedId(null);
      setArmed(false);
    }
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === "Process") return;
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (!target || !paneRef.current?.contains(target)) return;
      const inInspector = Boolean(target.closest("[data-sig-inspector]"));
      const inRow = Boolean(target.closest("[data-sig-block-id]"));
      const inHtml = Boolean(target.closest("textarea.sig-html"));
      if (!inInspector && !inRow && !inHtml && !armed) return;
      event.preventDefault();
      event.stopPropagation();
      if (inInspector) {
        focusRow(selectedID || focusedId || blockIds[0]);
        return;
      }
      if (inHtml) {
        paneRef.current
          ?.querySelector<HTMLElement>(".pref-segment.sig-mode button.is-active")
          ?.focus({ preventScroll: true });
        setArmed(false);
        return;
      }
      focusToolbar();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [armed, selectedID, focusedId, blockIds]);

  const onPaneKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (!target) return;
    const inRow = target.closest<HTMLElement>("[data-sig-block-id]");
    const inInspector = Boolean(target.closest("[data-sig-inspector]"));
    const inHtml = Boolean(target.closest("textarea.sig-html"));
    if (inInspector || inHtml || isTypingField(target)) return;

    const duplicate =
      (event.metaKey || event.ctrlKey) &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === "d";
    if (duplicate) {
      if (!inRow) return;
      const id = inRow.dataset.sigBlockId ?? focusedId;
      const index = id ? blockIds.indexOf(id) : -1;
      const block = index >= 0 ? signature.blocks[index] : null;
      if (!block) return;
      event.preventDefault();
      event.stopPropagation();
      duplicateBlock(block, index);
      return;
    }

    if (event.metaKey || event.ctrlKey || event.altKey) return;

    if ((event.key === "Backspace" || event.key === "Delete") && inRow) {
      const id = inRow.dataset.sigBlockId ?? focusedId;
      const index = id ? blockIds.indexOf(id) : -1;
      const block = index >= 0 ? signature.blocks[index] : null;
      event.preventDefault();
      event.stopPropagation();
      if (!block) return;
      removeBlock(block, index);
      return;
    }

    if ((event.key === "Enter" || event.key === " ") && inRow) {
      const id = inRow.dataset.sigBlockId ?? focusedId;
      if (!id) return;
      event.preventDefault();
      event.stopPropagation();
      setSelectedID(id);
      setFocusedId(id);
      queueMicrotask(() => focusInspector());
      return;
    }

    const moveKey =
      event.key === "j" ? "ArrowDown" : event.key === "k" ? "ArrowUp" : event.key;
    if (moveKey !== "ArrowDown" && moveKey !== "ArrowUp" && moveKey !== "Home" && moveKey !== "End") {
      return;
    }
    if (!inRow) return;
    if (!blockIds.length) return;

    event.preventDefault();
    event.stopPropagation();
    const currentId = inRow.dataset.sigBlockId ?? focusedId;
    const current = currentId ? blockIds.indexOf(currentId) : -1;
    focusRow(blockIds[stepPersonItem(blockIds.length, current, moveKey)]);
  };

  const empty = signature.blocks.length === 0;

  return (
    <div
      ref={paneRef}
      className={armed ? "settings-signature signature-settings is-armed" : "settings-signature signature-settings"}
      onKeyDown={onPaneKeyDown}
      onFocusCapture={(event) => updateArmedFrom(event.target)}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        setFocusedId(null);
        setArmed(false);
      }}
    >
      <header className="settings-header">
        <div>
          <h2>Signature</h2>
          <p>Blocks or HTML, appended when you send a new message or reply.</p>
        </div>
      </header>
      <div className="settings-body settings-signature-body">
        <div className="sig-settings-well">
          <section className="sig-settings-section">
            <div className="sig-settings-section-head">
              <span className="sig-settings-kicker">Usage</span>
              <span className="sig-settings-note">Appended on send. Replies can stay unsigned.</span>
            </div>
            <div className="signature-toolbar is-switches">
              <div className="sig-switch-pair">
                <span>Use signature</span>
                <PrefSwitch
                  label="Use signature"
                  on={signature.enabled}
                  onChange={(on) => patch({ ...signature, enabled: on })}
                />
              </div>
              <div className="sig-switch-pair">
                <span>New messages</span>
                <PrefSwitch
                  label="New messages"
                  on={signature.onNewMessages}
                  disabled={!signature.enabled}
                  onChange={(on) => patch({ ...signature, onNewMessages: on })}
                />
              </div>
              <div className="sig-switch-pair">
                <span>Replies</span>
                <PrefSwitch
                  label="Replies"
                  on={signature.onReplies}
                  disabled={!signature.enabled}
                  onChange={(on) => patch({ ...signature, onReplies: on })}
                />
              </div>
              <div className="pref-segment sig-mode" role="radiogroup" aria-label="Signature editor">
                <button
                  className={signature.mode === "visual" ? "is-active" : undefined}
                  type="button"
                  role="radio"
                  aria-checked={signature.mode === "visual"}
                  onClick={() => patch({ ...signature, mode: "visual" })}
                >
                  Visual
                </button>
                <button
                  className={signature.mode === "html" ? "is-active" : undefined}
                  type="button"
                  role="radio"
                  aria-checked={signature.mode === "html"}
                  onClick={() =>
                    patch({
                      ...signature,
                      mode: "html",
                      htmlSource: signature.htmlSource.trim() || compiledHTML({ ...signature, mode: "visual" }),
                    })
                  }
                >
                  HTML
                </button>
              </div>
            </div>
          </section>
        </div>

        <div className="sig-settings-well">
          <section className="sig-settings-section">
            <div className="sig-settings-section-head">
              <span className="sig-settings-kicker">Actions</span>
            </div>
            <div className="signature-toolbar is-actions">
              <select
                className="sig-template-select"
                value=""
                aria-label="Templates"
                onChange={(e) => {
                  const template = e.target.value as SignatureTemplate;
                  if (!template) return;
                  const next = applyTemplate(signature, template, person);
                  patch(next);
                  setSelectedID(next.blocks[0]?.id ?? "");
                  setFocusedId(null);
                  setNote(`Applied ${TEMPLATE_TITLES[template].toLowerCase()}.`);
                }}
              >
                <option value="">Templates</option>
                {TEMPLATES.map((template) => (
                  <option key={template} value={template}>
                    {TEMPLATE_TITLES[template]}
                  </option>
                ))}
              </select>
              <button
                className="ghost-chip"
                type="button"
                onClick={() => {
                  patch(applyingPerson(signature, person));
                  setNote(person ? `Filled from ${person.email}.` : "Sign in to fill from your account.");
                }}
              >
                Fill from account
              </button>
              <button
                className="ghost-chip"
                type="button"
                onClick={async () => {
                  try {
                    const text = await navigator.clipboard.readText();
                    if (!text.trim()) return;
                    patch({ ...signature, mode: "html", htmlSource: text.trim() });
                    setNote("Pasted HTML signature.");
                  } catch {
                    setNote("Couldn’t read the clipboard.");
                  }
                }}
              >
                Paste HTML
              </button>
              <button
                className="ghost-chip"
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(wrappedHTML(signature));
                  setNote("Copied signature HTML.");
                }}
              >
                Copy HTML
              </button>
              {note ? <span className="sig-note">{note}</span> : null}
            </div>
          </section>
        </div>

        {signature.mode === "html" ? (
          <div className="sig-settings-well sig-html-well">
            <section className="sig-settings-section">
              <div className="sig-settings-section-head">
                <span className="sig-settings-kicker">HTML</span>
                <span className="sig-settings-note">Paste Gmail HTML or write your own.</span>
              </div>
              <textarea
                className="sig-html"
                value={signature.htmlSource}
                onChange={(e) => patch({ ...signature, htmlSource: e.target.value })}
                spellCheck={false}
                placeholder="Paste Gmail HTML or write your own…"
                aria-label="Signature HTML"
              />
            </section>
          </div>
        ) : (
          <div className="signature-visual">
            <div className="sig-settings-well sig-palette">
              <section className="sig-settings-section">
                <div className="sig-settings-section-head">
                  <span className="sig-settings-kicker">Blocks</span>
                </div>
                <div className="sig-add-list">
                  {KINDS.map((kind) => (
                    <button
                      key={kind}
                      className="sig-add"
                      type="button"
                      onClick={() => addBlock(kind)}
                    >
                      {BLOCK_TITLES[kind]}
                    </button>
                  ))}
                </div>
              </section>
            </div>
            <div className="sig-settings-well sig-canvas">
              <section className="sig-settings-section">
                <div className="sig-settings-section-head">
                  <span className="sig-settings-kicker">Layout</span>
                </div>
                {empty ? (
                  <EmptyState
                    compact
                    align="start"
                    icon="compose"
                    kicker="Layout"
                    title="No blocks yet"
                    detail="Add one from Blocks, or apply a template."
                  />
                ) : (
                  <div className="sig-row-list">
                    {signature.blocks.map((block, index) => {
                      const selectedRow = focusedId === block.id;
                      const active = selectedID === block.id;
                      const rowClass = [
                        "sig-row",
                        selectedRow ? "is-selected" : "",
                        active ? "is-active" : "",
                      ]
                        .filter(Boolean)
                        .join(" ");
                      return (
                        <div
                          key={block.id}
                          className={rowClass}
                          data-sig-block-id={block.id}
                          ref={(el) => {
                            if (el) rowRefs.current.set(block.id, el);
                            else rowRefs.current.delete(block.id);
                          }}
                        >
                          <button
                            type="button"
                            className="sig-row-main"
                            data-sig-control="row"
                            aria-pressed={active}
                            aria-label={canvasTitle(block)}
                            onFocus={() => {
                              setFocusedId(block.id);
                              setSelectedID(block.id);
                            }}
                            onClick={() => {
                              setSelectedID(block.id);
                              setFocusedId(block.id);
                            }}
                          >
                            <PenLine size={14} strokeWidth={1.75} aria-hidden />
                            <span>{canvasTitle(block)}</span>
                          </button>
                          <button
                            type="button"
                            className="sig-tiny"
                            tabIndex={-1}
                            disabled={index === 0}
                            aria-label="Move up"
                            onClick={() => moveBlock(index, -1)}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            className="sig-tiny"
                            tabIndex={-1}
                            disabled={index === signature.blocks.length - 1}
                            aria-label="Move down"
                            onClick={() => moveBlock(index, 1)}
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            className="sig-tiny"
                            tabIndex={-1}
                            aria-label="Duplicate"
                            title="Duplicate"
                            onClick={() => duplicateBlock(block, index)}
                          >
                            ⧉
                          </button>
                          <button
                            type="button"
                            className="sig-tiny"
                            tabIndex={-1}
                            aria-label="Remove"
                            onClick={() => removeBlock(block, index)}
                          >
                            ×
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
            <div className="sig-settings-well sig-inspector" data-sig-inspector="" ref={inspectorRef}>
              <section className="sig-settings-section">
                <div className="sig-settings-section-head">
                  <span className="sig-settings-kicker">Inspector</span>
                  <span className="sig-settings-note">
                    {selected ? BLOCK_TITLES[selected.kind] : "Select a block to edit it."}
                  </span>
                </div>
                <div className="sig-fields">
                  <label>
                    Font
                    <select
                      value={signature.font}
                      onChange={(e) => patch({ ...signature, font: e.target.value as SignatureFont })}
                    >
                      {FONTS.map((font) => (
                        <option key={font} value={font}>
                          {FONT_TITLES[font]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Base size {signature.fontSize}px
                    <input
                      type="number"
                      min={10}
                      max={22}
                      value={signature.fontSize}
                      onChange={(e) => patch({ ...signature, fontSize: Number(e.target.value) })}
                    />
                  </label>
                  <label>
                    Text
                    <input
                      value={signature.textColor}
                      onChange={(e) => patch({ ...signature, textColor: e.target.value })}
                      spellCheck={false}
                    />
                  </label>
                  <label>
                    Accent
                    <input
                      value={signature.accentHex}
                      onChange={(e) => patch({ ...signature, accentHex: e.target.value })}
                      spellCheck={false}
                    />
                  </label>
                </div>
                {selected ? (
                  <BlockInspector
                    block={selected}
                    onChange={updateSelected}
                    onReplace={(nextBlock) =>
                      patch({
                        ...signature,
                        blocks: signature.blocks.map((item) => (item.id === nextBlock.id ? nextBlock : item)),
                      })
                    }
                  />
                ) : (
                  <EmptyState
                    compact
                    align="start"
                    icon="inspector"
                    kicker="Inspector"
                    title="No block selected"
                    detail="Choose a layout row, or press ↵ on one."
                  />
                )}
              </section>
            </div>
          </div>
        )}

        <div className="sig-settings-well sig-preview">
          <section className="sig-settings-section">
            <div className="sig-settings-section-head">
              <span className="sig-settings-kicker">Inbox preview</span>
              <span className="sig-settings-note">Recipients see this. Your bubbles do not.</span>
            </div>
            <iframe
              title="Signature preview"
              className="sig-frame"
              tabIndex={0}
              srcDoc={preview || "<p></p>"}
            />
          </section>
        </div>
      </div>
      <footer className="shortcut-hints">
        {signature.mode === "html" ? (
          <>
            <span>
              <ShortcutKeys binding={ESCAPE_BINDING} />
              back
            </span>
          </>
        ) : (
          <>
            <span>
              <ShortcutKeys binding={UP_BINDING} />
              <ShortcutKeys binding={DOWN_BINDING} />
              select
            </span>
            <span>
              <ShortcutKeys binding={ENTER_BINDING} />
              edit
            </span>
            <span>
              <ShortcutKeys binding={BACKSPACE_BINDING} />
              remove
            </span>
            <span>
              <ShortcutKeys binding={DUPLICATE_BINDING} />
              duplicate
            </span>
            <span>
              <ShortcutKeys binding={ESCAPE_BINDING} />
              back
            </span>
          </>
        )}
      </footer>
    </div>
  );
}

function BlockInspector({
  block,
  onChange,
  onReplace,
}: {
  block: SignatureBlock;
  onChange: (partial: Partial<SignatureBlock>) => void;
  onReplace: (block: SignatureBlock) => void;
}) {
  const pickImage = (apply: (dataURL: string) => void) => (
    <input
      type="file"
      accept="image/*"
      onChange={(e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => apply(String(reader.result ?? ""));
        reader.readAsDataURL(file);
      }}
    />
  );

  return (
    <div className="sig-fields">
      {block.kind === "text" ? (
        <>
          <label>
            Role
            <select
              value={block.role}
              onChange={(e) => onChange({ role: e.target.value as SignatureTextRole })}
            >
              {(Object.keys(TEXT_ROLE_TITLES) as SignatureTextRole[]).map((role) => (
                <option key={role} value={role}>
                  {TEXT_ROLE_TITLES[role]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Text
            <textarea value={block.text} onChange={(e) => onChange({ text: e.target.value })} />
          </label>
          <TextStyleControls block={block} onChange={onChange} />
          <label>
            Link URL
            <input value={block.link} onChange={(e) => onChange({ link: e.target.value })} />
          </label>
        </>
      ) : null}
      {block.kind === "image" ? (
        <>
          <label>
            Choose image
            {pickImage((imageData) => onChange({ imageData }))}
          </label>
          <label>
            Width {block.imageWidth}px
            <input
              type="number"
              min={32}
              max={640}
              step={8}
              value={block.imageWidth}
              onChange={(e) => onChange({ imageWidth: Number(e.target.value) })}
            />
          </label>
          <label>
            Radius {block.imageRadius}px
            <input
              type="number"
              min={0}
              max={80}
              value={block.imageRadius}
              onChange={(e) => onChange({ imageRadius: Number(e.target.value) })}
            />
          </label>
          <label>
            Alt text
            <input value={block.imageAlt} onChange={(e) => onChange({ imageAlt: e.target.value })} />
          </label>
          <label>
            Link URL
            <input value={block.imageLink} onChange={(e) => onChange({ imageLink: e.target.value })} />
          </label>
          <AlignPicker value={block.align} onChange={(align) => onChange({ align })} />
        </>
      ) : null}
      {block.kind === "contact" ? (
        <>
          <label>
            Layout
            <select
              value={block.contactLayout}
              onChange={(e) => onChange({ contactLayout: e.target.value as SignatureContactLayout })}
            >
              {(Object.keys(CONTACT_LAYOUT_TITLES) as SignatureContactLayout[]).map((layout) => (
                <option key={layout} value={layout}>
                  {CONTACT_LAYOUT_TITLES[layout]}
                </option>
              ))}
            </select>
          </label>
          <div className="sig-switch-pair">
            <span>Field labels</span>
            <PrefSwitch
              label="Field labels"
              on={block.contactShowLabels}
              onChange={(on) => onChange({ contactShowLabels: on })}
            />
          </div>
          <label>
            Inline separator
            <input
              value={block.contactSeparator}
              onChange={(e) => onChange({ contactSeparator: e.target.value })}
            />
          </label>
          {block.contactFields.map((item, index) => (
            <div key={item.id} className="sig-subcard">
              <div className="sig-switch-pair">
                <span>{CONTACT_KIND_TITLES[item.kind]}</span>
                <PrefSwitch
                  label={CONTACT_KIND_TITLES[item.kind]}
                  on={item.enabled}
                  onChange={(on) => {
                    const contactFields = block.contactFields.map((field, i) =>
                      i === index ? { ...field, enabled: on } : field,
                    );
                    onChange({ contactFields });
                  }}
                />
              </div>
              <input
                value={item.value}
                placeholder={CONTACT_KIND_TITLES[item.kind]}
                onChange={(e) => {
                  const contactFields = block.contactFields.map((field, i) =>
                    i === index ? { ...field, value: e.target.value } : field,
                  );
                  onChange({ contactFields });
                }}
              />
            </div>
          ))}
          <button
            className="ghost-chip"
            type="button"
            onClick={() =>
              onChange({
                contactFields: [
                  ...block.contactFields,
                  { id: crypto.randomUUID(), kind: "custom" as SignatureContactKind, value: "", enabled: true },
                ],
              })
            }
          >
            Add custom field
          </button>
        </>
      ) : null}
      {block.kind === "grid" ? (
        <>
          <label>
            Columns {block.columns}
            <input
              type="number"
              min={2}
              max={4}
              value={block.columns}
              onChange={(e) => onReplace(setColumnCount(block, Number(e.target.value)))}
            />
          </label>
          <label>
            Gap {block.gridGap}px
            <input
              type="number"
              min={4}
              max={40}
              value={block.gridGap}
              onChange={(e) => onChange({ gridGap: Number(e.target.value) })}
            />
          </label>
          {block.cells.map((cell, index) => (
            <div key={cell.id} className="sig-subcard">
              <strong>Column {index + 1}</strong>
              <label>
                Image
                {pickImage((imageData) => {
                  const cells = block.cells.map((item, i) => (i === index ? { ...item, imageData } : item));
                  onChange({ cells });
                })}
              </label>
              <label>
                Image width {cell.imageWidth}px
                <input
                  type="number"
                  min={24}
                  max={240}
                  step={4}
                  value={cell.imageWidth}
                  onChange={(e) => {
                    const cells = block.cells.map((item, i) =>
                      i === index ? { ...item, imageWidth: Number(e.target.value) } : item,
                    );
                    onChange({ cells });
                  }}
                />
              </label>
              <label>
                Title
                <input
                  value={cell.title}
                  onChange={(e) => {
                    const cells = block.cells.map((item, i) =>
                      i === index ? { ...item, title: e.target.value } : item,
                    );
                    onChange({ cells });
                  }}
                />
              </label>
              <label>
                Subtitle
                <input
                  value={cell.subtitle}
                  onChange={(e) => {
                    const cells = block.cells.map((item, i) =>
                      i === index ? { ...item, subtitle: e.target.value } : item,
                    );
                    onChange({ cells });
                  }}
                />
              </label>
              <label>
                Detail
                <input
                  value={cell.detail}
                  onChange={(e) => {
                    const cells = block.cells.map((item, i) =>
                      i === index ? { ...item, detail: e.target.value } : item,
                    );
                    onChange({ cells });
                  }}
                />
              </label>
              <label>
                Link
                <input
                  value={cell.link}
                  onChange={(e) => {
                    const cells = block.cells.map((item, i) =>
                      i === index ? { ...item, link: e.target.value } : item,
                    );
                    onChange({ cells });
                  }}
                />
              </label>
            </div>
          ))}
        </>
      ) : null}
      {block.kind === "divider" ? (
        <>
          <label>
            Color
            <input
              value={block.dividerColor}
              onChange={(e) => onChange({ dividerColor: e.target.value })}
              spellCheck={false}
            />
          </label>
          <label>
            Thickness {block.dividerThickness}px
            <input
              type="number"
              min={1}
              max={8}
              value={block.dividerThickness}
              onChange={(e) => onChange({ dividerThickness: Number(e.target.value) })}
            />
          </label>
          <label>
            Width {block.dividerWidthPercent}%
            <input
              type="number"
              min={10}
              max={100}
              step={5}
              value={block.dividerWidthPercent}
              onChange={(e) => onChange({ dividerWidthPercent: Number(e.target.value) })}
            />
          </label>
          <label>
            Style
            <select
              value={block.dividerStyle}
              onChange={(e) => onChange({ dividerStyle: e.target.value as SignatureDividerStyle })}
            >
              {(Object.keys(DIVIDER_STYLE_TITLES) as SignatureDividerStyle[]).map((style) => (
                <option key={style} value={style}>
                  {DIVIDER_STYLE_TITLES[style]}
                </option>
              ))}
            </select>
          </label>
        </>
      ) : null}
      {block.kind === "spacer" ? (
        <label>
          Height {block.spacerHeight}px
          <input
            type="number"
            min={4}
            max={64}
            value={block.spacerHeight}
            onChange={(e) => onChange({ spacerHeight: Number(e.target.value) })}
          />
        </label>
      ) : null}
      {block.kind === "social" ? (
        <>
          {block.socialLinks.map((link, index) => (
            <div key={link.id} className="sig-subcard">
              <label>
                Network
                <select
                  value={link.network}
                  onChange={(e) => {
                    const socialLinks = block.socialLinks.map((item, i) =>
                      i === index ? { ...item, network: e.target.value as SignatureSocialNetwork } : item,
                    );
                    onChange({ socialLinks });
                  }}
                >
                  {(Object.keys(SOCIAL_META) as SignatureSocialNetwork[]).map((network) => (
                    <option key={network} value={network}>
                      {SOCIAL_META[network].title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                URL
                <input
                  value={link.url}
                  placeholder="https://"
                  onChange={(e) => {
                    const socialLinks = block.socialLinks.map((item, i) =>
                      i === index ? { ...item, url: e.target.value } : item,
                    );
                    onChange({ socialLinks });
                  }}
                />
              </label>
            </div>
          ))}
          <button
            className="ghost-chip"
            type="button"
            onClick={() =>
              onChange({
                socialLinks: [...block.socialLinks, { id: crypto.randomUUID(), network: "website", url: "" }],
              })
            }
          >
            Add link
          </button>
        </>
      ) : null}
      {block.kind === "button" ? (
        <>
          <label>
            Label
            <input value={block.buttonLabel} onChange={(e) => onChange({ buttonLabel: e.target.value })} />
          </label>
          <label>
            URL
            <input value={block.buttonURL} onChange={(e) => onChange({ buttonURL: e.target.value })} />
          </label>
          <label>
            Fill
            <input
              value={block.buttonFill}
              onChange={(e) => onChange({ buttonFill: e.target.value })}
              spellCheck={false}
            />
          </label>
          <label>
            Text
            <input
              value={block.buttonTextColor}
              onChange={(e) => onChange({ buttonTextColor: e.target.value })}
              spellCheck={false}
            />
          </label>
          <label>
            Radius {block.buttonRadius}px
            <input
              type="number"
              min={0}
              max={24}
              value={block.buttonRadius}
              onChange={(e) => onChange({ buttonRadius: Number(e.target.value) })}
            />
          </label>
          <div className="sig-switch-pair">
            <span>Bold</span>
            <PrefSwitch label="Bold" on={block.bold} onChange={(on) => onChange({ bold: on })} />
          </div>
        </>
      ) : null}
      {block.kind === "disclaimer" ? (
        <>
          <label>
            Disclaimer
            <textarea value={block.text} onChange={(e) => onChange({ text: e.target.value })} />
          </label>
          <label>
            Size {block.fontSize}px
            <input
              type="number"
              min={9}
              max={14}
              value={block.fontSize}
              onChange={(e) => onChange({ fontSize: Number(e.target.value) })}
            />
          </label>
          <label>
            Color
            <input
              value={block.colorHex}
              onChange={(e) => onChange({ colorHex: e.target.value })}
              spellCheck={false}
            />
          </label>
        </>
      ) : null}
      {block.kind === "html" ? (
        <label>
          HTML
          <textarea value={block.html} onChange={(e) => onChange({ html: e.target.value })} spellCheck={false} />
        </label>
      ) : null}
    </div>
  );
}

function TextStyleControls({
  block,
  onChange,
}: {
  block: SignatureBlock;
  onChange: (partial: Partial<SignatureBlock>) => void;
}) {
  return (
    <>
      <label>
        Size {block.fontSize}px
        <input
          type="number"
          min={10}
          max={32}
          value={block.fontSize}
          onChange={(e) => onChange({ fontSize: Number(e.target.value) })}
        />
      </label>
      <label>
        Color
        <input
          value={block.colorHex}
          onChange={(e) => onChange({ colorHex: e.target.value })}
          spellCheck={false}
        />
      </label>
      <div className="sig-toggle-row">
        <div className="sig-switch-pair">
          <span>Bold</span>
          <PrefSwitch label="Bold" on={block.bold} onChange={(on) => onChange({ bold: on })} />
        </div>
        <div className="sig-switch-pair">
          <span>Italic</span>
          <PrefSwitch label="Italic" on={block.italic} onChange={(on) => onChange({ italic: on })} />
        </div>
        <div className="sig-switch-pair">
          <span>Underline</span>
          <PrefSwitch label="Underline" on={block.underline} onChange={(on) => onChange({ underline: on })} />
        </div>
      </div>
      <AlignPicker value={block.align} onChange={(align) => onChange({ align })} />
    </>
  );
}

function AlignPicker({
  value,
  onChange,
}: {
  value: SignatureAlign;
  onChange: (align: SignatureAlign) => void;
}) {
  return (
    <div className="sig-align">
      <span className="sig-align-label">Align</span>
      <div className="pref-segment" role="radiogroup" aria-label="Align">
        {(Object.keys(ALIGN_TITLES) as SignatureAlign[]).map((align) => (
          <button
            key={align}
            className={value === align ? "is-active" : undefined}
            type="button"
            role="radio"
            aria-checked={value === align}
            onClick={() => onChange(align)}
          >
            {ALIGN_TITLES[align]}
          </button>
        ))}
      </div>
    </div>
  );
}

function PrefSwitch({
  label,
  on,
  onChange,
  disabled,
}: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      className={on ? "pref-switch is-on" : "pref-switch"}
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
    />
  );
}
