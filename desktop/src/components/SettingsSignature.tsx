import { Check, ChevronDown, ChevronUp, Copy, Plus, X } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { settingsFindId } from "../settingsKeyboard";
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
  isPlaceholder,
  setColumnCount,
  signaturePreviewDoc,
  signaturePreviewMarkup,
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
import { eventMatchesShortcut } from "../shortcuts";
import { setSignature, useSignature } from "../signatureStore";
import type { AppState } from "../store";
import type { Person } from "../types";
const BLOCK_GROUPS: { label: string; kinds: SignatureBlockKind[] }[] = [
  { label: "Content", kinds: ["text", "image", "contact", "social", "button"] },
  { label: "Layout", kinds: ["grid", "divider", "spacer"] },
  { label: "Other", kinds: ["disclaimer", "html"] },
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

function rowDetail(block: SignatureBlock): string {
  const title = canvasTitle(block);
  const kind = BLOCK_TITLES[block.kind];
  if (title === kind || title === "Custom HTML") return "";
  if (block.kind === "spacer") return `${block.spacerHeight}px`;
  if (block.kind === "grid") return `${block.columns} columns`;
  return title;
}

export function SettingsSignature({ state }: { state: AppState }) {
  const signature = useSignature();
  const [selectedID, setSelectedID] = useState(signature.blocks[0]?.id ?? "");
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [armed, setArmed] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [note, setNote] = useState("");
  const paneRef = useRef<HTMLDivElement>(null);
  const inspectorRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  const person = accountPerson(state);
  const selected = signature.blocks.find((block) => block.id === selectedID) ?? null;
  const preview = useMemo(() => signaturePreviewDoc(signature, selectedID), [signature, selectedID]);
  const previewMarkup = useMemo(
    () => signaturePreviewMarkup(signature, selectedID),
    [signature, selectedID],
  );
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
      if (addOpen) {
        event.preventDefault();
        event.stopPropagation();
        setAddOpen(false);
        paneRef.current?.querySelector<HTMLElement>(".sig-add-trigger")?.focus({ preventScroll: true });
        return;
      }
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
  }, [addOpen, armed, selectedID, focusedId, blockIds]);

  const onPaneKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (!target) return;
    const inRow = target.closest<HTMLElement>("[data-sig-block-id]");
    const inInspector = Boolean(target.closest("[data-sig-inspector]"));
    const inHtml = Boolean(target.closest("textarea.sig-html"));
    if (inInspector || inHtml || isTypingField(target)) return;

    if (eventMatchesShortcut(event, "duplicateRow")) {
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

    const moveKey = event.key;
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

  const pasteHtml = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) return;
      patch({ ...signature, mode: "html", htmlSource: text.trim() });
      setNote("Pasted HTML.");
    } catch {
      setNote("Couldn’t read the clipboard.");
    }
  };

  const copyHtml = async () => {
    try {
      await navigator.clipboard.writeText(wrappedHTML(signature));
      setNote("Copied HTML.");
    } catch {
      setNote("Couldn’t copy HTML.");
    }
  };

  return (
    <div
      ref={paneRef}
      className={
        armed || addOpen
          ? "settings-signature signature-settings is-armed"
          : "settings-signature signature-settings"
      }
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
          <p>
            {!signature.enabled
              ? "Off — messages go out without a signature."
              : isPlaceholder(signature)
                ? "Add your name and email first — the template text is never sent."
                : "Added at the end of messages you send."}
          </p>
        </div>
      </header>
      <div className="settings-body settings-signature-body" data-settings-find={settingsFindId("Signature")}>
        <div className="sig-bar">
          <div className="sig-switch-pair">
            <span>Use signature</span>
            <PrefSwitch
              label="Use signature"
              on={signature.enabled}
              onChange={(on) => patch({ ...signature, enabled: on })}
            />
          </div>
          <div className="sig-when">
            <span className="sig-when-label">Include on</span>
            <button
              type="button"
              className={signature.onNewMessages ? "sig-when-chip is-on" : "sig-when-chip"}
              aria-pressed={signature.onNewMessages}
              disabled={!signature.enabled}
              onClick={() => patch({ ...signature, onNewMessages: !signature.onNewMessages })}
            >
              {signature.onNewMessages ? <Check size={12} strokeWidth={2.25} aria-hidden /> : null}
              New messages
            </button>
            <button
              type="button"
              className={signature.onReplies ? "sig-when-chip is-on" : "sig-when-chip"}
              aria-pressed={signature.onReplies}
              disabled={!signature.enabled}
              onClick={() => patch({ ...signature, onReplies: !signature.onReplies })}
            >
              {signature.onReplies ? <Check size={12} strokeWidth={2.25} aria-hidden /> : null}
              Replies
            </button>
          </div>
          <div className="pref-segment sig-mode" role="radiogroup" aria-label="Editor">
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

        <section className="sig-preview" aria-label="Signature preview">
          <div className="sig-preview-head">
            <div>
              <h3 className="sig-kicker">Preview</h3>
              <p className="sig-preview-note">
                {signature.mode === "visual"
                  ? "Click a line to edit it. Recipients see this without the highlight."
                  : "Recipients see this."}
                {note ? (
                  <span className="sig-note" role="status">
                    {note}
                  </span>
                ) : null}
              </p>
            </div>
            <div className="sig-preview-actions">
              {signature.mode === "visual" ? (
                <button className="ghost-chip sig-text-btn" type="button" onClick={() => void pasteHtml()}>
                  Paste HTML
                </button>
              ) : null}
              <button className="ghost-chip sig-text-btn" type="button" onClick={() => void copyHtml()}>
                Copy HTML
              </button>
            </div>
          </div>
          <div className="sig-preview-paper">
            {signature.mode === "html" ? (
              <iframe
                ref={frameRef}
                title="Signature preview"
                className="sig-frame"
                tabIndex={0}
                sandbox="allow-same-origin"
                srcDoc={preview}
              />
            ) : (
              <div
                className="sig-preview-live"
                dangerouslySetInnerHTML={{ __html: previewMarkup }}
                onClick={(event) => {
                  const target = event.target instanceof Element ? event.target : null;
                  const row = target?.closest("[data-z8l-block]");
                  const id = row?.getAttribute("data-z8l-block");
                  if (!id) return;
                  event.preventDefault();
                  focusRow(id);
                }}
              />
            )}
          </div>
        </section>

        {signature.mode === "html" ? (
          <div className="sig-html-well">
            <div className="sig-col-head">
              <div>
                <h3 className="sig-kicker">HTML</h3>
                <p className="sig-preview-note">Paste from Gmail, or write your own. The preview updates as you type.</p>
              </div>
              <button className="ghost-chip sig-text-btn" type="button" onClick={() => void pasteHtml()}>
                Paste HTML
              </button>
            </div>
            <textarea
              className="sig-html"
              value={signature.htmlSource}
              onChange={(e) => patch({ ...signature, htmlSource: e.target.value })}
              spellCheck={false}
              placeholder="Paste Gmail HTML or write your own…"
              aria-label="Signature HTML"
            />
          </div>
        ) : (
          <div className="signature-visual">
            <div className="sig-canvas">
              <div className="sig-col-head">
                <h3 className="sig-kicker">Blocks</h3>
                <AddBlockMenu open={addOpen} onOpenChange={setAddOpen} onAdd={addBlock} />
              </div>
              <div className="sig-canvas-scroll">
                {empty ? (
                  <p className="sig-empty">No blocks yet. Add one, or start from a template.</p>
                ) : (
                  <div className="sig-row-list">
                    {signature.blocks.map((block, index) => {
                      const selectedRow = focusedId === block.id;
                      const active = selectedID === block.id;
                      const detail = rowDetail(block);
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
                            <span className="sig-kind">{BLOCK_TITLES[block.kind]}</span>
                            {detail ? <span className="sig-row-title">{detail}</span> : null}
                          </button>
                          <div className="sig-row-actions">
                            <button
                              type="button"
                              className="sig-tiny"
                              tabIndex={-1}
                              disabled={index === 0}
                              aria-label="Move up"
                              title="Move up"
                              onClick={() => moveBlock(index, -1)}
                            >
                              <ChevronUp size={14} strokeWidth={1.75} aria-hidden />
                            </button>
                            <button
                              type="button"
                              className="sig-tiny"
                              tabIndex={-1}
                              disabled={index === signature.blocks.length - 1}
                              aria-label="Move down"
                              title="Move down"
                              onClick={() => moveBlock(index, 1)}
                            >
                              <ChevronDown size={14} strokeWidth={1.75} aria-hidden />
                            </button>
                            <button
                              type="button"
                              className="sig-tiny"
                              tabIndex={-1}
                              aria-label="Duplicate"
                              title="Duplicate"
                              onClick={() => duplicateBlock(block, index)}
                            >
                              <Copy size={13} strokeWidth={1.75} aria-hidden />
                            </button>
                            <button
                              type="button"
                              className="sig-tiny"
                              tabIndex={-1}
                              aria-label="Remove"
                              title="Remove"
                              onClick={() => removeBlock(block, index)}
                            >
                              <X size={14} strokeWidth={1.75} aria-hidden />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="sig-stack-foot">
                <label className="sig-tool">
                  <span>Start from</span>
                  <select
                    className="sig-template-select"
                    value=""
                    aria-label="Replace the signature with a template"
                    onChange={(e) => {
                      const template = e.target.value as SignatureTemplate;
                      if (!template) return;
                      const next = applyTemplate(signature, template, person);
                      patch({ ...next, mode: "visual" });
                      setSelectedID(next.blocks[0]?.id ?? "");
                      setFocusedId(null);
                      setNote(`Replaced with ${TEMPLATE_TITLES[template].toLowerCase()}.`);
                    }}
                  >
                    <option value="">Template…</option>
                    {TEMPLATES.map((template) => (
                      <option key={template} value={template}>
                        {TEMPLATE_TITLES[template]}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="ghost-chip sig-text-btn"
                  type="button"
                  onClick={() => {
                    patch({ ...applyingPerson(signature, person), mode: "visual" });
                    setNote(person ? `Filled from ${person.email}.` : "Sign in to fill from your account.");
                  }}
                >
                  Fill from account
                </button>
              </div>
            </div>
            <div className="sig-inspector" data-sig-inspector="" ref={inspectorRef}>
              <div className="sig-col-head is-stack">
                <h3 className="sig-kicker">{selected ? BLOCK_TITLES[selected.kind] : "Block"}</h3>
                <p className="sig-preview-note">
                  {selected ? "This block only." : "Select a block to edit it."}
                </p>
              </div>
              <div className="sig-inspector-scroll">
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
                  <p className="sig-empty">Choose a block in the list or the preview.</p>
                )}
              </div>
              <div className="sig-look">
                <div className="sig-col-head is-stack">
                  <h3 className="sig-kicker">Appearance</h3>
                  <p className="sig-preview-note">Shared by every block.</p>
                </div>
                <div className="sig-fields sig-look-grid">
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
                    Size {signature.fontSize}px
                    <input
                      type="number"
                      min={10}
                      max={22}
                      value={signature.fontSize}
                      onChange={(e) => patch({ ...signature, fontSize: Number(e.target.value) })}
                    />
                  </label>
                  <ColorField
                    label="Text color"
                    value={signature.textColor}
                    onChange={(textColor) => patch({ ...signature, textColor })}
                  />
                  <ColorField
                    label="Accent"
                    value={signature.accentHex}
                    onChange={(accentHex) => patch({ ...signature, accentHex })}
                  />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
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
          <ColorField
            label="Color"
            value={block.dividerColor}
            onChange={(dividerColor) => onChange({ dividerColor })}
          />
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
          <ColorField label="Fill" value={block.buttonFill} onChange={(buttonFill) => onChange({ buttonFill })} />
          <ColorField
            label="Text"
            value={block.buttonTextColor}
            onChange={(buttonTextColor) => onChange({ buttonTextColor })}
          />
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
          <ColorField label="Color" value={block.colorHex} onChange={(colorHex) => onChange({ colorHex })} />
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
      <ColorField label="Color" value={block.colorHex} onChange={(colorHex) => onChange({ colorHex })} />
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

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const swatch = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value) ? value : "#222222";
  return (
    <label>
      {label}
      <span className="sig-color">
        <input
          type="color"
          value={swatch.length === 4 ? `#${swatch[1]}${swatch[1]}${swatch[2]}${swatch[2]}${swatch[3]}${swatch[3]}` : swatch}
          aria-label={`${label} swatch`}
          onChange={(e) => onChange(e.target.value)}
        />
        <input value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} />
      </span>
    </label>
  );
}

function AddBlockMenu({
  open,
  onOpenChange,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: (kind: SignatureBlockKind) => void;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const width = 220;
    const height = 360;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 12));
    const below = window.innerHeight - rect.bottom;
    const top = below < height && rect.top > height ? rect.top - height - 6 : rect.bottom + 6;
    setPos({ top, left });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (popRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      onOpenChange(false);
    };
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (!open) return;
    const first = popRef.current?.querySelector<HTMLElement>("[role='menuitem']");
    first?.focus();
  }, [open]);

  const onMenuKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(popRef.current?.querySelectorAll<HTMLElement>("[role='menuitem']") ?? []);
    const current = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      event.stopPropagation();
      const next =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? items.length - 1
            : event.key === "ArrowDown"
              ? (current + 1) % items.length
              : (current - 1 + items.length) % items.length;
      items[next]?.focus();
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={open ? "sig-add-trigger is-open" : "sig-add-trigger"}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => onOpenChange(!open)}
      >
        <Plus size={14} strokeWidth={1.75} aria-hidden />
        Add block
      </button>
      {open
        ? createPortal(
            <div
              ref={popRef}
              className="sig-add-pop"
              role="menu"
              aria-label="Add block"
              style={{ top: pos.top, left: pos.left }}
              onKeyDown={onMenuKey}
            >
              {BLOCK_GROUPS.map((group) => (
                <div key={group.label} className="sig-add-group" role="group" aria-label={group.label}>
                  <span className="sig-add-group-label">{group.label}</span>
                  {group.kinds.map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      role="menuitem"
                      className="sig-add-item"
                      onClick={() => {
                        onAdd(kind);
                        onOpenChange(false);
                      }}
                    >
                      {BLOCK_TITLES[kind]}
                    </button>
                  ))}
                </div>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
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
