import { PenLine } from "lucide-react";
import { useMemo, useState } from "react";
import {
  BLOCK_TITLES,
  FONT_TITLES,
  TEMPLATE_TITLES,
  applyingPerson,
  applyTemplate,
  canvasTitle,
  compiledHTML,
  emptyBlock,
  wrappedHTML,
  type MailSignature,
  type SignatureBlock,
  type SignatureBlockKind,
  type SignatureFont,
  type SignatureTemplate,
} from "../mailSignature";
import { setSignature, useSignature } from "../signatureStore";
import type { AppState } from "../store";
import type { Person } from "../types";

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

export function SettingsSignature({ state }: { state: AppState }) {
  const signature = useSignature();
  const [selectedID, setSelectedID] = useState(signature.blocks[0]?.id ?? "");
  const [note, setNote] = useState("");
  const person = accountPerson(state);
  const selected = signature.blocks.find((block) => block.id === selectedID) ?? null;
  const preview = useMemo(() => wrappedHTML(signature), [signature]);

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

  return (
    <>
      <header className="settings-header">
        <div>
          <h2>Signature</h2>
          <p>Visual blocks or raw HTML. Appended when you send a new message or reply.</p>
        </div>
      </header>
      <div className="settings-body signature-settings">
        <div className="signature-toolbar">
          <label className="sig-toggle">
            <input
              type="checkbox"
              checked={signature.enabled}
              onChange={(e) => patch({ ...signature, enabled: e.target.checked })}
            />
            Use signature
          </label>
          <label className="sig-toggle">
            <input
              type="checkbox"
              checked={signature.onNewMessages}
              disabled={!signature.enabled}
              onChange={(e) => patch({ ...signature, onNewMessages: e.target.checked })}
            />
            New messages
          </label>
          <label className="sig-toggle">
            <input
              type="checkbox"
              checked={signature.onReplies}
              disabled={!signature.enabled}
              onChange={(e) => patch({ ...signature, onReplies: e.target.checked })}
            />
            Replies
          </label>
          <div className="theme-picker sig-mode">
            <button
              className={signature.mode === "visual" ? "theme-option is-active" : "theme-option"}
              type="button"
              onClick={() => patch({ ...signature, mode: "visual" })}
            >
              Visual
            </button>
            <button
              className={signature.mode === "html" ? "theme-option is-active" : "theme-option"}
              type="button"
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

        <div className="signature-toolbar">
          <select
            value=""
            onChange={(e) => {
              const template = e.target.value as SignatureTemplate;
              if (!template) return;
              const next = applyTemplate(signature, template, person);
              patch(next);
              setSelectedID(next.blocks[0]?.id ?? "");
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

        {signature.mode === "html" ? (
          <textarea
            className="sig-html"
            value={signature.htmlSource}
            onChange={(e) => patch({ ...signature, htmlSource: e.target.value })}
            spellCheck={false}
            placeholder="Paste Gmail HTML or write your own…"
          />
        ) : (
          <div className="signature-visual">
            <div className="sig-palette">
              <div className="settings-nav-label">Blocks</div>
              {KINDS.map((kind) => (
                <button
                  key={kind}
                  className="sig-add"
                  type="button"
                  onClick={() => {
                    const block = emptyBlock(kind);
                    patch({ ...signature, blocks: [...signature.blocks, block] });
                    setSelectedID(block.id);
                  }}
                >
                  {BLOCK_TITLES[kind]}
                </button>
              ))}
            </div>
            <div className="sig-canvas">
              <div className="settings-nav-label">Layout</div>
              {signature.blocks.map((block, index) => (
                <div
                  key={block.id}
                  className={block.id === selectedID ? "sig-row is-active" : "sig-row"}
                >
                  <button type="button" className="sig-row-main" onClick={() => setSelectedID(block.id)}>
                    <PenLine size={14} strokeWidth={1.75} aria-hidden />
                    <span>{canvasTitle(block)}</span>
                  </button>
                  <button
                    type="button"
                    className="sig-tiny"
                    disabled={index === 0}
                    onClick={() => {
                      const next = [...signature.blocks];
                      [next[index - 1], next[index]] = [next[index]!, next[index - 1]!];
                      patch({ ...signature, blocks: next });
                    }}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="sig-tiny"
                    disabled={index === signature.blocks.length - 1}
                    onClick={() => {
                      const next = [...signature.blocks];
                      [next[index + 1], next[index]] = [next[index]!, next[index + 1]!];
                      patch({ ...signature, blocks: next });
                    }}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="sig-tiny"
                    onClick={() => {
                      const next = signature.blocks.filter((item) => item.id !== block.id);
                      patch({ ...signature, blocks: next });
                      if (selectedID === block.id) setSelectedID(next[0]?.id ?? "");
                    }}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
            <div className="sig-inspector">
              <div className="settings-nav-label">Inspector</div>
              {selected ? (
                <BlockInspector
                  signature={signature}
                  block={selected}
                  onChange={updateSelected}
                  onTheme={(partial) => patch({ ...signature, ...partial })}
                />
              ) : (
                <p className="sig-note">Select a block to edit it.</p>
              )}
            </div>
          </div>
        )}

        <div className="sig-preview">
          <div className="settings-nav-label">Preview</div>
          <iframe title="Signature preview" className="sig-frame" srcDoc={preview || "<p></p>"} />
        </div>
      </div>
    </>
  );
}

function BlockInspector({
  signature,
  block,
  onChange,
  onTheme,
}: {
  signature: MailSignature;
  block: SignatureBlock;
  onChange: (partial: Partial<SignatureBlock>) => void;
  onTheme: (partial: Partial<MailSignature>) => void;
}) {
  return (
    <div className="sig-fields">
      <label>
        Font
        <select
          value={signature.font}
          onChange={(e) => onTheme({ font: e.target.value as SignatureFont })}
        >
          {FONTS.map((font) => (
            <option key={font} value={font}>
              {FONT_TITLES[font]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Base size
        <input
          type="number"
          min={10}
          max={22}
          value={signature.fontSize}
          onChange={(e) => onTheme({ fontSize: Number(e.target.value) })}
        />
      </label>
      {block.kind === "text" || block.kind === "disclaimer" || block.kind === "html" ? (
        <label>
          {block.kind === "html" ? "HTML" : "Text"}
          <textarea
            value={block.kind === "html" ? block.html : block.text}
            onChange={(e) =>
              onChange(block.kind === "html" ? { html: e.target.value } : { text: e.target.value })
            }
          />
        </label>
      ) : null}
      {block.kind === "text" ? (
        <>
          <label className="sig-toggle">
            <input
              type="checkbox"
              checked={block.bold}
              onChange={(e) => onChange({ bold: e.target.checked })}
            />
            Bold
          </label>
          <label>
            Link
            <input value={block.link} onChange={(e) => onChange({ link: e.target.value })} />
          </label>
        </>
      ) : null}
      {block.kind === "image" ? (
        <>
          <label>
            Image
            <input
              type="file"
              accept="image/*"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const reader = new FileReader();
                reader.onload = () => onChange({ imageData: String(reader.result ?? "") });
                reader.readAsDataURL(file);
              }}
            />
          </label>
          <label>
            Width
            <input
              type="number"
              min={32}
              max={640}
              value={block.imageWidth}
              onChange={(e) => onChange({ imageWidth: Number(e.target.value) })}
            />
          </label>
        </>
      ) : null}
      {block.kind === "contact" ? (
        block.contactFields.map((item, index) => (
          <label key={item.id}>
            {item.kind}
            <input
              value={item.value}
              onChange={(e) => {
                const contactFields = block.contactFields.map((field, i) =>
                  i === index ? { ...field, value: e.target.value, enabled: Boolean(e.target.value) } : field,
                );
                onChange({ contactFields });
              }}
            />
          </label>
        ))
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
        </>
      ) : null}
      {block.kind === "social"
        ? block.socialLinks.map((link, index) => (
            <label key={link.id}>
              {link.network}
              <input
                value={link.url}
                onChange={(e) => {
                  const socialLinks = block.socialLinks.map((item, i) =>
                    i === index ? { ...item, url: e.target.value } : item,
                  );
                  onChange({ socialLinks });
                }}
              />
            </label>
          ))
        : null}
      {block.kind === "spacer" ? (
        <label>
          Height
          <input
            type="number"
            min={4}
            max={64}
            value={block.spacerHeight}
            onChange={(e) => onChange({ spacerHeight: Number(e.target.value) })}
          />
        </label>
      ) : null}
      {block.kind === "grid"
        ? block.cells.map((cell, index) => (
            <label key={cell.id}>
              Cell {index + 1}
              <input
                value={cell.title}
                placeholder="Title"
                onChange={(e) => {
                  const cells = block.cells.map((item, i) =>
                    i === index ? { ...item, title: e.target.value } : item,
                  );
                  onChange({ cells });
                }}
              />
            </label>
          ))
        : null}
    </div>
  );
}
