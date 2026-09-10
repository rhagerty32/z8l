import { PenLine } from "lucide-react";
import { useMemo, useState } from "react";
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
          <p>Blocks or HTML, appended when you send a new message or reply.</p>
        </div>
      </header>
      <div className="settings-body signature-settings">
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

        <div className="signature-toolbar is-actions">
          <select
            className="sig-template-select"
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
              <div className="sig-pane-label">Blocks</div>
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
              <div className="sig-pane-label">Layout</div>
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
                      const copy = { ...block, id: crypto.randomUUID() };
                      const next = [...signature.blocks];
                      next.splice(index + 1, 0, copy);
                      patch({ ...signature, blocks: next });
                      setSelectedID(copy.id);
                    }}
                    title="Duplicate"
                  >
                    ⧉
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
              <div className="sig-pane-label">Inspector</div>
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
                <p className="pref-empty">Select a block to edit it.</p>
              )}
            </div>
          </div>
        )}

        <div className="sig-preview">
          <div className="sig-preview-head">
            <strong>Inbox preview</strong>
            <span>Recipients see this. Your bubbles do not.</span>
          </div>
          <iframe title="Signature preview" className="sig-frame" srcDoc={preview || "<p></p>"} />
        </div>
      </div>
    </>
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
      <p className="sig-pane-label">{BLOCK_TITLES[block.kind]}</p>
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
