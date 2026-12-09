import {
  Briefcase,
  Building2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  Code,
  Copy,
  Ellipsis,
  GripVertical,
  Image as ImageIcon,
  Info,
  LayoutTemplate,
  Link as LinkIcon,
  Mail,
  PenLine,
  Phone,
  Plus,
  SeparatorHorizontal,
  Trash2,
  Type,
  User,
  UserPen,
} from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { FONT_TITLES, type SignatureFont } from "../mailSignature";
import { settingsFindId } from "../settingsKeyboard";
import {
  addSignature,
  assignmentFor,
  BLOCK_KIND,
  BLOCK_LABEL,
  BLOCK_TYPES,
  blocksFromAccount,
  blocksFromHtml,
  compileSignature,
  duplicateSignature,
  FIELD_LABEL,
  FONTS,
  formatPhone,
  makeBlock,
  newSignature,
  prettyHtml,
  removeSignature,
  setAssignment,
  signatureSummary,
  SIZES,
  TEMPLATE_META,
  templateBlocks,
  uniqueName,
  usageLabel,
  usageOf,
  usageSentence,
  type SigBlock,
  type SigBlockType,
  type Signature,
  type SignatureLibrary,
  type SigPerson,
  type SigTemplate,
} from "../signatureLibrary";
import { setLibrary, useLibrary } from "../signatureStore";
import type { AppState } from "../store";
import type { Person, PersonColor } from "../types";
import { signaturePreviewAccounts } from "../uiPreview";
import { Avatar } from "./Avatar";
import { ContextMenu, MenuDivider, MenuItem } from "./ContextMenu";
import { PrefSwitch } from "./SettingsGeneral";

type SigAccount = { email: string; displayName: string; person: Person; details: SigPerson };

type MenuState = { kind: string; x: number; y: number; returnTo: HTMLElement | null } | null;

const ICON = { size: 14, strokeWidth: 1.75 } as const;

const BLOCK_ICON: Record<SigBlockType, ReactNode> = {
  name: <User {...ICON} />,
  title: <Briefcase {...ICON} />,
  company: <Building2 {...ICON} />,
  phone: <Phone {...ICON} />,
  email: <Mail {...ICON} />,
  link: <LinkIcon {...ICON} />,
  image: <ImageIcon {...ICON} />,
  divider: <SeparatorHorizontal {...ICON} />,
  text: <Type {...ICON} />,
  html: <Code {...ICON} />,
};

const TEXTISH: SigBlockType[] = ["name", "title", "company", "phone", "email", "link", "text"];

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "")).toUpperCase() || "?";
}

function signatureAccounts(state: AppState): SigAccount[] {
  const fixtures = signaturePreviewAccounts();
  if (fixtures) {
    return fixtures.map((f) => ({
      email: f.email,
      displayName: f.displayName,
      person: { name: f.name, email: f.email, initials: initials(f.displayName === "Shared studio inbox" ? "Ellis Design" : f.name), color: f.color },
      details: { name: f.name, email: f.email, title: f.title, company: f.company, phone: f.phone, website: f.website },
    }));
  }
  if (!state.account) return [];
  const saved = state.people[state.account.email.toLowerCase()] ?? state.people[state.account.email];
  const name = saved?.name || state.account.displayName || state.account.email;
  const person: Person = saved ?? {
    name,
    email: state.account.email,
    initials: initials(name),
    color: state.account.color as PersonColor,
  };
  return [
    {
      email: state.account.email,
      displayName: state.account.displayName,
      person,
      details: {
        name,
        email: state.account.email,
        title: saved?.title,
        company: saved?.company,
        phone: saved?.phone,
        website: saved?.website,
      },
    },
  ];
}

function menuAt(el: HTMLElement, width: number): { x: number; y: number } {
  const rect = el.getBoundingClientRect();
  return { x: Math.max(8, rect.right - width), y: rect.bottom + 4 };
}

// ---------------------------------------------------------------------------

export function SettingsSignature({ state }: { state: AppState }) {
  const lib = useLibrary();
  const accounts = useMemo(() => signatureAccounts(state), [state.account, state.people]);
  const primary = accounts[0] ?? null;
  const [editingId, setEditingId] = useState<string | null>(null);
  const [startHtml, setStartHtml] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuState>(null);
  const [blockOpen, setBlockOpen] = useState(false);
  const [note, setNote] = useState("");
  const editing = lib.signatures.find((s) => s.id === editingId) ?? null;

  useEffect(() => {
    if (editingId && !editing) setEditingId(null);
  }, [editingId, editing]);

  const create = (sig: Signature, html: string | null = null) => {
    setLibrary((prev) => addSignature(prev, sig, primary?.email ?? null));
    setStartHtml(html);
    setEditingId(sig.id);
  };

  const names = lib.signatures.map((s) => s.name);
  const person: SigPerson = primary?.details ?? {};

  const startFrom = (kind: "blank" | "fill" | SigTemplate | "paste") => {
    setMenu(null);
    if (kind === "blank") return create(newSignature(uniqueName(lib.signatures.length ? "Signature" : "Work", names), [makeBlock("name", { value: person.name ?? "" })]));
    if (kind === "fill") return create(newSignature(uniqueName(lib.signatures.length ? "Signature" : "Work", names), blocksFromAccount(person)));
    if (kind === "paste") {
      const sig = newSignature(uniqueName("Pasted", names));
      void readClipboard().then((text) => {
        create(sig, text.trim());
        if (!text.trim()) setNote("Paste your signature's HTML below.");
      });
      return;
    }
    create(newSignature(uniqueName(TEMPLATE_META[kind].name, names), templateBlocks(kind, person)));
  };

  const armed = Boolean(editing) || Boolean(menu) || blockOpen;

  return (
    <div className={armed ? "settings-signature sg-pane is-armed" : "settings-signature sg-pane"}>
      {editing ? (
        <SignatureEditor
          key={editing.id}
          sig={editing}
          lib={lib}
          accounts={accounts}
          startHtml={startHtml}
          onBack={() => {
            setEditingId(null);
            setStartHtml(null);
            setNote("");
          }}
          onBlockOpen={setBlockOpen}
          note={note}
          setNote={setNote}
        />
      ) : (
        <>
          <header className="settings-header sg-header">
            <div>
              <h2>Signature</h2>
              <p>Added to the end of messages you write.</p>
            </div>
          </header>
          <div className="settings-body sg-body" data-settings-find={settingsFindId("Signature")}>
            <div className="sg-column">
              {lib.signatures.length === 0 ? (
                <FirstRun person={person} onStart={startFrom} />
              ) : (
                <Overview
                  lib={lib}
                  accounts={accounts}
                  onOpen={(id) => {
                    setStartHtml(null);
                    setEditingId(id);
                  }}
                  onNewMenu={(el) => setMenu({ kind: "new", ...menuAt(el, 220), returnTo: el })}
                />
              )}
              {note ? (
                <p className="sr-only" role="status">
                  {note}
                </p>
              ) : null}
            </div>
          </div>
        </>
      )}
      {menu?.kind === "new" ? (
        <ContextMenu x={menu.x} y={menu.y} returnTo={menu.returnTo} onClose={() => setMenu(null)}>
          <NewSignatureItems onPick={startFrom} />
        </ContextMenu>
      ) : null}
    </div>
  );
}

async function readClipboard(): Promise<string> {
  try {
    return await navigator.clipboard.readText();
  } catch {
    return "";
  }
}

function NewSignatureItems({ onPick }: { onPick: (kind: "blank" | "fill" | SigTemplate | "paste") => void }) {
  return (
    <>
      <MenuItem icon={<Plus {...ICON} />} onClick={() => onPick("blank")}>
        Blank
      </MenuItem>
      <MenuItem icon={<UserPen {...ICON} />} onClick={() => onPick("fill")}>
        Fill from my account
      </MenuItem>
      <MenuDivider />
      <MenuItem icon={<LayoutTemplate {...ICON} />} onClick={() => onPick("simple")}>
        Simple template
      </MenuItem>
      <MenuItem icon={<LayoutTemplate {...ICON} />} onClick={() => onPick("logo")}>
        With logo template
      </MenuItem>
      <MenuItem icon={<LayoutTemplate {...ICON} />} onClick={() => onPick("oneLine")}>
        One line template
      </MenuItem>
      <MenuDivider />
      <MenuItem icon={<Clipboard {...ICON} />} onClick={() => onPick("paste")}>
        Paste HTML…
      </MenuItem>
    </>
  );
}

// ---------------------------------------------------------------------------
// Shared bits

function SgButton({
  variant = "neutral",
  icon,
  children,
  className,
  ...rest
}: {
  variant?: "primary" | "neutral" | "ghost";
  icon?: ReactNode;
  children: ReactNode;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={["sg-btn", `is-${variant}`, className].filter(Boolean).join(" ")} {...rest}>
      {icon ? <span className="sg-btn-icon">{icon}</span> : null}
      {children}
    </button>
  );
}

function IconButton({ label, children, ...rest }: { label: string; children: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className="sg-icon-btn" aria-label={label} title={label} {...rest}>
      {children}
    </button>
  );
}

function SectionHead({ title, aside, action }: { title: string; aside?: ReactNode; action?: ReactNode }) {
  return (
    <div className="sg-section-head">
      <h3>{title}</h3>
      {aside ? <span className="sg-section-aside">{aside}</span> : null}
      {action}
    </div>
  );
}

function SelectMenu<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  className?: string;
}) {
  const [menu, setMenu] = useState<MenuState>(null);
  const ref = useRef<HTMLButtonElement>(null);
  const current = options.find((o) => o.value === value);
  return (
    <>
      <button
        ref={ref}
        type="button"
        className={["sg-select", className].filter(Boolean).join(" ")}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={Boolean(menu)}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          setMenu({ kind: "select", x: rect.left, y: rect.bottom + 4, returnTo: event.currentTarget });
        }}
      >
        <span className="sg-select-value">{current?.label ?? ""}</span>
        <ChevronDown size={14} strokeWidth={1.75} aria-hidden />
      </button>
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} returnTo={menu.returnTo} onClose={() => setMenu(null)} initialItemLabel={current?.label}>
          {options.map((option) => (
            <MenuItem
              key={option.value}
              checked={option.value === value}
              onClick={() => {
                setMenu(null);
                onChange(option.value);
                ref.current?.focus({ preventScroll: true });
              }}
            >
              {option.label}
            </MenuItem>
          ))}
        </ContextMenu>
      ) : null}
    </>
  );
}

/** Scaled render of the real signature, in a sandbox (no scripts) so pasted HTML stays inert. */
function Thumb({ sig }: { sig: Signature }) {
  const html = useMemo(() => compileSignature(sig), [sig]);
  const doc = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#fff;overflow:hidden}body{padding:10px 12px;transform:scale(.3);transform-origin:0 0;width:333%}</style></head><body>${html}</body></html>`;
  return (
    <span className="sg-thumb" aria-hidden>
      {html ? <iframe title="" tabIndex={-1} sandbox="" srcDoc={doc} /> : <span className="sg-thumb-empty" />}
    </span>
  );
}

// ---------------------------------------------------------------------------
// First run

function TemplatePreview({ template, person }: { template: SigTemplate; person: SigPerson }) {
  const sample: SigPerson = {
    name: person.name || "Your name",
    email: person.email || "you@company.com",
    title: person.title || "Title",
    company: person.company || "Company",
    phone: person.phone || "",
    website: "",
  };
  // Escaped template output with no user HTML blocks, so it is safe to inline.
  const html = compileSignature({ ...newSignature("x"), blocks: templateBlocks(template, sample).filter((b) => b.type !== "link") });
  return <div className="sg-template-paper" dangerouslySetInnerHTML={{ __html: html }} />;
}

function FirstRun({ person, onStart }: { person: SigPerson; onStart: (kind: "blank" | "fill" | SigTemplate | "paste") => void }) {
  const who = [person.name, person.email].filter(Boolean);
  return (
    <>
      <section className="sg-card sg-first">
        <span className="sg-first-mark" aria-hidden>
          <PenLine size={16} strokeWidth={1.75} />
        </span>
        <h3>Add your first signature</h3>
        <p className="sg-first-copy">
          z8l puts it at the end of new messages and replies. You can keep several and choose one per account later.
        </p>
        <div className="sg-first-actions">
          <SgButton variant="primary" icon={<UserPen {...ICON} />} onClick={() => onStart("fill")}>
            Fill from my account
          </SgButton>
          <SgButton icon={<Plus {...ICON} />} onClick={() => onStart("blank")}>
            Start blank
          </SgButton>
        </div>
        <p className="sg-first-note">
          {who.length
            ? `Uses ${who.join(" and ")} from your Google account. Change anything after.`
            : "Sign in to fill it from your Google account, or start blank."}
        </p>
      </section>
      <SectionHead title="Or start from a template" />
      <div className="sg-templates">
        {(Object.keys(TEMPLATE_META) as SigTemplate[]).map((template) => (
          <button key={template} type="button" className="sg-template" onClick={() => onStart(template)}>
            <TemplatePreview template={template} person={person} />
            <span className="sg-template-meta">
              <strong>{TEMPLATE_META[template].title}</strong>
              <span>{TEMPLATE_META[template].detail}</span>
            </span>
          </button>
        ))}
      </div>
      <SgButton variant="ghost" className="sg-paste-link" icon={<Clipboard {...ICON} />} onClick={() => onStart("paste")}>
        Paste HTML from another app
      </SgButton>
    </>
  );
}

// ---------------------------------------------------------------------------
// Overview

function Overview({
  lib,
  accounts,
  onOpen,
  onNewMenu,
}: {
  lib: SignatureLibrary;
  accounts: SigAccount[];
  onOpen: (id: string) => void;
  onNewMenu: (el: HTMLElement) => void;
}) {
  const emails = accounts.map((a) => a.email);
  const simple = accounts.length <= 1 && lib.signatures.length <= 1;
  const only = lib.signatures[0]!;
  const account = accounts[0]?.email ?? null;
  const pick = assignmentFor(lib, account);
  const options = [
    ...lib.signatures.map((s) => ({ value: s.id, label: s.name })),
    { value: "", label: "None" },
  ];
  const rows: { key: string; email: string | null; title: string; detail: string; person: Person | null }[] = accounts.length
    ? accounts.map((a) => ({ key: a.email, email: a.email, title: a.email, detail: a.displayName, person: a.person }))
    : [{ key: "any", email: null, title: "Any account", detail: "Used once you sign in", person: null }];

  return (
    <>
      <SectionHead
        title="Signatures"
        action={
          <SgButton icon={<Plus {...ICON} />} className="sg-head-btn" aria-haspopup="menu" onClick={(event) => onNewMenu(event.currentTarget)}>
            New signature
          </SgButton>
        }
      />
      <div className="sg-card sg-list" role="list">
        {lib.signatures.map((sig) => (
          <button key={sig.id} type="button" role="listitem" className="sg-list-row" onClick={() => onOpen(sig.id)}>
            <Thumb sig={sig} />
            <span className="sg-list-copy">
              <strong>{sig.name}</strong>
              <span>{signatureSummary(sig) || "Empty"}</span>
            </span>
            <span className="sg-list-usage">{usageLabel(usageOf(lib, sig.id, emails), accounts.length)}</span>
            <ChevronRight size={14} strokeWidth={1.75} className="sg-list-chevron" aria-hidden />
          </button>
        ))}
      </div>

      {simple ? (
        <>
          <SectionHead title="Add it to" aside={account ?? undefined} />
          <div className="sg-card sg-switches">
            <label className="sg-switch-row">
              <span>New messages</span>
              <PrefSwitch
                label="New messages"
                on={pick.newMessages === only.id}
                onChange={(on) => setLibrary((prev) => setAssignment(prev, account, { newMessages: on ? only.id : null }))}
              />
            </label>
            <label className="sg-switch-row">
              <span>Replies and forwards</span>
              <PrefSwitch
                label="Replies and forwards"
                on={pick.replies === only.id}
                onChange={(on) => setLibrary((prev) => setAssignment(prev, account, { replies: on ? only.id : null }))}
              />
            </label>
          </div>
        </>
      ) : (
        <>
          <SectionHead title="Use by account" aside="Pick None to send without one" />
          <div className="sg-card sg-table" role="table">
            <div className="sg-table-head" role="row">
              <span role="columnheader">Account</span>
              <span role="columnheader">New messages</span>
              <span role="columnheader">Replies</span>
            </div>
            {rows.map((row) => {
              const a = assignmentFor(lib, row.email);
              return (
                <div key={row.key} className="sg-table-row" role="row">
                  <span className="sg-account" role="cell">
                    {row.person ? <Avatar person={row.person} size={20} /> : <span className="sg-account-any" aria-hidden />}
                    <span className="sg-account-copy">
                      <strong>{row.title}</strong>
                      <span>{row.detail}</span>
                    </span>
                  </span>
                  <span role="cell">
                    <SelectMenu
                      label={`New messages for ${row.title}`}
                      value={a.newMessages ?? ""}
                      options={options}
                      onChange={(id) => setLibrary((prev) => setAssignment(prev, row.email, { newMessages: id || null }))}
                    />
                  </span>
                  <span role="cell">
                    <SelectMenu
                      label={`Replies for ${row.title}`}
                      value={a.replies ?? ""}
                      options={options}
                      onChange={(id) => setLibrary((prev) => setAssignment(prev, row.email, { replies: id || null }))}
                    />
                  </span>
                </div>
              );
            })}
          </div>
        </>
      )}

      <SectionHead title="Options" />
      <div className="sg-card sg-switches">
        <label className="sg-switch-row is-tall">
          <span className="sg-switch-copy">
            <span>Put the signature above quoted text</span>
            <span className="sg-switch-detail">In replies and forwards, the signature sits right under what you wrote.</span>
          </span>
          <PrefSwitch
            label="Put the signature above quoted text"
            on={lib.aboveQuote}
            onChange={(on) => setLibrary((prev) => ({ ...prev, aboveQuote: on }))}
          />
        </label>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Editor

function SignatureEditor({
  sig,
  lib,
  accounts,
  startHtml,
  onBack,
  onBlockOpen,
  note,
  setNote,
}: {
  sig: Signature;
  lib: SignatureLibrary;
  accounts: SigAccount[];
  startHtml: string | null;
  onBack: () => void;
  onBlockOpen: (open: boolean) => void;
  note: string;
  setNote: (note: string) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [htmlDraft, setHtmlDraft] = useState<string | null>(startHtml);
  const [reply, setReply] = useState(false);
  const [menu, setMenu] = useState<MenuState>(null);
  const [renaming, setRenaming] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [stuck, setStuck] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const draftRef = useRef(htmlDraft);
  draftRef.current = htmlDraft;
  const sigRef = useRef(sig);
  sigRef.current = sig;
  const htmlMode = htmlDraft !== null;
  const usage = usageOf(lib, sig.id, accounts.map((a) => a.email));

  const update = (fn: (s: Signature) => Signature) => {
    setLibrary((prev) => ({ ...prev, signatures: prev.signatures.map((s) => (s.id === sig.id ? fn(s) : s)) }));
  };

  const commitHtml = (draft: string) => {
    const current = sigRef.current;
    const parsed = blocksFromHtml(draft, current);
    setLibrary((prev) => ({
      ...prev,
      signatures: prev.signatures.map((s) => (s.id === current.id ? { ...s, ...parsed.style, blocks: parsed.blocks } : s)),
    }));
  };

  // Leaving the editor mid-HTML still keeps what was typed.
  useEffect(() => {
    return () => {
      if (draftRef.current !== null) commitHtml(draftRef.current);
    };
  }, []);

  useEffect(() => {
    onBlockOpen(Boolean(openId) || renaming);
  }, [openId, renaming, onBlockOpen]);

  useEffect(() => () => onBlockOpen(false), [onBlockOpen]);

  // Esc closes the open block first, then goes back to the list.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
      if (menu || document.querySelector(".menu")) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target && !target.closest(".settings-modal")) return;
      event.preventDefault();
      event.stopPropagation();
      if (renaming) {
        setRenaming(false);
        return;
      }
      if (openId) {
        const id = openId;
        setOpenId(null);
        queueMicrotask(() => bodyRef.current?.querySelector<HTMLElement>(`[data-sg-row="${id}"] .sg-block-main`)?.focus({ preventScroll: true }));
        return;
      }
      leave();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const leave = () => {
    if (draftRef.current !== null) {
      commitHtml(draftRef.current);
      draftRef.current = null;
      setHtmlDraft(null);
    }
    onBack();
  };

  const openBlock = (id: string | null) => {
    setOpenId(id);
    if (!id) return;
    requestAnimationFrame(() => {
      const row = bodyRef.current?.querySelector<HTMLElement>(`[data-sg-row="${id}"]`);
      const body = bodyRef.current;
      const pinned = body?.querySelector<HTMLElement>(".sg-preview-section");
      if (!row || !body) return;
      const top = row.offsetTop - (pinned?.offsetHeight ?? 0) - 8;
      const rowBottom = row.offsetTop + row.offsetHeight;
      if (row.offsetTop - body.scrollTop < (pinned?.offsetHeight ?? 0) || rowBottom > body.scrollTop + body.clientHeight) {
        body.scrollTo({ top: Math.max(0, Math.min(top, rowBottom - body.clientHeight + 16)), behavior: "smooth" });
      }
      row.querySelector<HTMLElement>(".sg-inline input, .sg-inline textarea")?.focus({ preventScroll: true });
    });
  };

  const enterHtml = () => {
    setOpenId(null);
    setHtmlDraft(prettyHtml(compileSignature(sig)));
  };

  const backToVisual = () => {
    if (htmlDraft !== null) commitHtml(htmlDraft);
    draftRef.current = null;
    setHtmlDraft(null);
    setNote("Rebuilt the blocks from your HTML.");
  };

  const copyHtml = async (html: string) => {
    try {
      await navigator.clipboard.writeText(html);
      setNote("Copied the HTML.");
    } catch {
      setNote("Couldn’t reach the clipboard.");
    }
  };

  const previewSig: Signature = htmlMode ? { ...sig, blocks: [makeBlock("html", { value: htmlDraft })] } : sig;

  return (
    <>
      <header className="settings-header sg-header is-editor">
        <div className="sg-editor-titles">
          <button type="button" className="sg-back" onClick={leave}>
            <ChevronLeft size={14} strokeWidth={1.75} aria-hidden />
            Signatures
          </button>
          {renaming ? (
            <input
              className="sg-rename"
              aria-label="Signature name"
              autoFocus
              defaultValue={sig.name}
              onFocus={(event) => event.currentTarget.select()}
              onBlur={(event) => {
                const name = event.currentTarget.value.trim();
                if (name) update((s) => ({ ...s, name }));
                setRenaming(false);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
            />
          ) : (
            <h2>
              <button type="button" className="sg-title-btn" title="Rename" onClick={() => setRenaming(true)}>
                {sig.name}
              </button>
            </h2>
          )}
          <p>{usageSentence(usage)}</p>
        </div>
        <div className="sg-editor-actions">
          {htmlMode ? (
            <SgButton variant="primary" icon={<ChevronLeft {...ICON} />} onClick={backToVisual}>
              Back to visual
            </SgButton>
          ) : (
            <SgButton icon={<Code {...ICON} />} onClick={enterHtml}>
              Edit HTML
            </SgButton>
          )}
          <IconButton
            label="More"
            aria-haspopup="menu"
            onClick={(event) => {
              setConfirmDelete(false);
              setMenu({ kind: "more", ...menuAt(event.currentTarget, 220), returnTo: event.currentTarget });
            }}
          >
            <Ellipsis size={16} strokeWidth={1.75} />
          </IconButton>
        </div>
      </header>
      <div
        ref={bodyRef}
        className="settings-body sg-body"
        data-settings-find={settingsFindId("Signature")}
        onScroll={(event) => setStuck(event.currentTarget.scrollTop > 8)}
      >
        <div className="sg-column">
          <section className={["sg-preview-section", openId || htmlMode ? "is-pinned" : "", stuck ? "is-stuck" : ""].filter(Boolean).join(" ")}>
            <SectionHead
              title="Preview"
              action={
                <div className="sg-toggle" role="radiogroup" aria-label="Preview as">
                  <button type="button" role="radio" aria-checked={!reply} className={!reply ? "is-on" : ""} onClick={() => setReply(false)}>
                    New message
                  </button>
                  <button type="button" role="radio" aria-checked={reply} className={reply ? "is-on" : ""} onClick={() => setReply(true)}>
                    Reply
                  </button>
                </div>
              }
            />
            <ComposePreview
              sig={previewSig}
              reply={reply}
              aboveQuote={lib.aboveQuote}
              selectedId={htmlMode ? null : openId}
              onPick={htmlMode ? undefined : (id) => openBlock(id === openId ? null : id)}
            />
          </section>
          {!openId ? (
            <p className="sg-preview-note">
              {htmlMode ? "Updates as you type." : "Click a line to edit it. Highlights only show here, never in the sent email."}
            </p>
          ) : null}

          {htmlMode ? (
            <HtmlEditor
              value={htmlDraft ?? ""}
              onChange={setHtmlDraft}
              onPaste={async () => {
                const text = await readClipboard();
                if (text.trim()) {
                  setHtmlDraft(text.trim());
                  setNote("Pasted HTML.");
                } else setNote("The clipboard has no text.");
              }}
              onCopy={() => void copyHtml(htmlDraft ?? "")}
            />
          ) : (
            <>
              <BlockList sig={sig} openId={openId} onOpen={openBlock} update={update} setNote={setNote} />
              <StyleGroup sig={sig} update={update} />
            </>
          )}
          {note ? (
            <p className="sr-only" role="status">
              {note}
            </p>
          ) : null}
        </div>
      </div>
      {menu?.kind === "more" ? (
        <ContextMenu x={menu.x} y={menu.y} returnTo={menu.returnTo} onClose={() => setMenu(null)}>
          <MenuItem
            icon={<Copy {...ICON} />}
            onClick={() => {
              setMenu(null);
              const copy = duplicateSignature(sig, lib.signatures.map((s) => s.name));
              setLibrary((prev) => ({ ...prev, signatures: [...prev.signatures, copy] }));
              setNote(`Duplicated as ${copy.name}.`);
            }}
          >
            Duplicate
          </MenuItem>
          <MenuItem
            icon={<Code {...ICON} />}
            onClick={() => {
              setMenu(null);
              void copyHtml(htmlMode ? (htmlDraft ?? "") : compileSignature(sig));
            }}
          >
            Copy HTML
          </MenuItem>
          <MenuDivider />
          <MenuItem
            icon={<Trash2 {...ICON} />}
            danger
            onClick={() => {
              if (!confirmDelete) {
                setConfirmDelete(true);
                return;
              }
              setMenu(null);
              draftRef.current = null;
              setLibrary((prev) => removeSignature(prev, sig.id));
              onBack();
            }}
          >
            {confirmDelete ? `Delete “${sig.name}”? Click again` : "Delete"}
          </MenuItem>
        </ContextMenu>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// Preview

const PREVIEW_CSS = `html,body{margin:0;background:#fff}body{padding:0 8px;color:#222;overflow:hidden}
[data-sg-block]{cursor:pointer}
.sg-hl{display:inline-block;padding:1px 6px;margin:0 -6px;border-radius:4px;transition:background .08s ease}
.sg-hl-rule,.sg-hl-img{display:block;width:max-content}
.sg-hl-rule{padding:4px 6px;margin:-4px -6px}
.sg-hl:hover,tr[data-sg-block]:hover>td,.sg-raw:hover{background:rgba(31,33,36,.05)}
.sg-hl.is-selected,tr.is-selected>td,.sg-raw.is-selected{background:rgba(61,122,89,.12);box-shadow:inset 2px 0 0 #3D7A59}
.sg-empty{margin:0;color:#8a8e86;font:13px Arial,sans-serif}`;

function SignatureFrame({
  html,
  selectedId,
  onPick,
}: {
  html: string;
  selectedId: string | null;
  onPick?: (id: string) => void;
}) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const shell = useMemo(
    () => `<!doctype html><html><head><meta charset="utf-8"><style>${PREVIEW_CSS}</style></head><body></body></html>`,
    [],
  );

  useLayoutEffect(() => {
    const frame = ref.current;
    const doc = frame?.contentDocument;
    if (!ready || !frame || !doc?.body) return;
    doc.body.innerHTML = html || `<p class="sg-empty">Add a block to start your signature.</p>`;
    doc.querySelectorAll(".is-selected").forEach((el) => el.classList.remove("is-selected"));
    if (selectedId) {
      const el = doc.querySelector<HTMLElement>(`[data-sg-block="${CSS.escape(selectedId)}"]`);
      const target = el?.closest<HTMLElement>(".sg-hl, tr[data-sg-block], .sg-raw") ?? el;
      target?.classList.add("is-selected");
    }
    const fit = () => {
      frame.style.height = `${Math.max(20, doc.documentElement.scrollHeight)}px`;
    };
    fit();
    doc.querySelectorAll("img").forEach((img) => img.addEventListener("load", fit, { once: true }));
  }, [html, selectedId, ready]);

  return (
    <iframe
      ref={ref}
      className="sg-frame"
      title="Signature preview"
      sandbox="allow-same-origin"
      srcDoc={shell}
      onLoad={() => {
        const doc = ref.current?.contentDocument;
        doc?.addEventListener("click", (event) => {
          // The frame has its own realm, so `instanceof Element` is false here.
          const raw = event.target as { closest?: unknown } | null;
          const target = raw && typeof raw.closest === "function" ? (raw as Element) : null;
          if (target?.closest("a")) event.preventDefault();
          const id = target?.closest<HTMLElement>("[data-sg-block]")?.dataset.sgBlock;
          if (id) pickRef.current?.(id);
        });
        setReady(true);
      }}
    />
  );
}

function ComposePreview({
  sig,
  reply,
  aboveQuote,
  selectedId,
  onPick,
}: {
  sig: Signature;
  reply: boolean;
  aboveQuote: boolean;
  selectedId: string | null;
  onPick?: (id: string) => void;
}) {
  const html = useMemo(() => compileSignature(sig, true), [sig]);
  const quote = reply ? (
    <div className="sg-quote">
      <p>On Mon, Dec 7, 2026 at 4:12 PM Dev Patel &lt;dev@northline.co&gt; wrote:</p>
      <blockquote>Could you send the updated SOW with the new timeline before Friday?</blockquote>
    </div>
  ) : null;
  return (
    <div className="sg-compose">
      <div className="sg-compose-field">
        <span>To</span>
        <span>Dev Patel</span>
      </div>
      <div className="sg-compose-field">
        <span>Subject</span>
        <span>{reply ? "Re: Northline SOW v3" : "Northline SOW v3"}</span>
      </div>
      <div className="sg-compose-body">
        <p>
          Hi Dev,
          <br />
          {reply ? "Here it is, with the timeline changes. Signed copy to follow." : "Here is v3 with the timeline changes. Signed copy to follow."}
        </p>
        {reply && !aboveQuote ? quote : null}
        <SignatureFrame html={html} selectedId={selectedId} onPick={onPick} />
        {reply && aboveQuote ? quote : null}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Blocks

function blockValue(block: SigBlock): string {
  switch (block.type) {
    case "divider":
      return "Short line in accent";
    case "image":
      return block.imageData ? block.label || "Image" : "Initials in accent";
    case "link":
      return block.label.trim() || block.value.trim();
    case "html":
      return block.value.replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim() || "Markup";
    default:
      return block.value.trim();
  }
}

function BlockList({
  sig,
  openId,
  onOpen,
  update,
  setNote,
}: {
  sig: Signature;
  openId: string | null;
  onOpen: (id: string | null) => void;
  update: (fn: (s: Signature) => Signature) => void;
  setNote: (note: string) => void;
}) {
  const [menu, setMenu] = useState<MenuState>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const setBlocks = (fn: (blocks: SigBlock[]) => SigBlock[]) => update((s) => ({ ...s, blocks: fn(s.blocks) }));

  const add = (type: SigBlockType) => {
    setMenu(null);
    const block = makeBlock(type);
    setBlocks((blocks) => [...blocks, block]);
    setNote(`Added ${BLOCK_LABEL[type].toLowerCase()}.`);
    onOpen(block.id);
  };

  const move = (id: string, to: number) => {
    setBlocks((blocks) => {
      const from = blocks.findIndex((b) => b.id === id);
      if (from < 0 || to < 0 || to >= blocks.length || from === to) return blocks;
      const next = [...blocks];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item!);
      return next;
    });
  };

  const duplicate = (block: SigBlock) => {
    const copy = { ...block, id: crypto.randomUUID() };
    setBlocks((blocks) => {
      const i = blocks.findIndex((b) => b.id === block.id);
      const next = [...blocks];
      next.splice(i + 1, 0, copy);
      return next;
    });
    setNote(`Duplicated ${BLOCK_LABEL[block.type].toLowerCase()}.`);
  };

  const remove = (block: SigBlock) => {
    setBlocks((blocks) => blocks.filter((b) => b.id !== block.id));
    if (openId === block.id) onOpen(null);
    setNote(`Removed ${BLOCK_LABEL[block.type].toLowerCase()}.`);
  };

  const onGripDown = (event: ReactPointerEvent<HTMLButtonElement>, id: string) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const grip = event.currentTarget;
    grip.setPointerCapture(event.pointerId);
    setDragId(id);
    const onMove = (e: PointerEvent) => {
      const rows = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-sg-row]") ?? []);
      let to = rows.length - 1;
      for (const [i, row] of rows.entries()) {
        const rect = row.getBoundingClientRect();
        if (e.clientY < rect.top + rect.height / 2) {
          to = i;
          break;
        }
      }
      const from = rows.findIndex((row) => row.dataset.sgRow === id);
      if (from >= 0 && to !== from) move(id, to);
    };
    const onUp = () => {
      grip.removeEventListener("pointermove", onMove);
      grip.removeEventListener("pointerup", onUp);
      grip.removeEventListener("pointercancel", onUp);
      setDragId(null);
    };
    grip.addEventListener("pointermove", onMove);
    grip.addEventListener("pointerup", onUp);
    grip.addEventListener("pointercancel", onUp);
  };

  const onGripKey = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number, id: string) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    event.stopPropagation();
    move(id, index + (event.key === "ArrowUp" ? -1 : 1));
    requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-sg-row="${id}"] .sg-grip`)?.focus());
  };

  return (
    <section className="sg-blocks">
      <SectionHead
        title="Blocks"
        action={
          <SgButton
            variant="ghost"
            icon={<Plus {...ICON} />}
            className="sg-head-btn"
            aria-haspopup="menu"
            onClick={(event) => setMenu({ kind: "add", ...menuAt(event.currentTarget, 220), returnTo: event.currentTarget })}
          >
            Add block
          </SgButton>
        }
      />
      <div ref={listRef} className="sg-card sg-block-list">
        {sig.blocks.length === 0 ? <p className="sg-block-empty">No blocks yet. Add one to start.</p> : null}
        {sig.blocks.map((block, index) => {
          const open = block.id === openId;
          const prev = sig.blocks[index - 1];
          return (
            <div
              key={block.id}
              data-sg-row={block.id}
              className={["sg-block", open ? "is-open" : "", dragId === block.id ? "is-dragging" : ""].filter(Boolean).join(" ")}
            >
              <div className="sg-block-line">
                <button
                  type="button"
                  className="sg-grip"
                  aria-label={`Move ${BLOCK_LABEL[block.type]}. Use the arrow keys.`}
                  title="Drag to reorder"
                  onPointerDown={(event) => onGripDown(event, block.id)}
                  onKeyDown={(event) => onGripKey(event, index, block.id)}
                >
                  <GripVertical size={14} strokeWidth={1.75} aria-hidden />
                </button>
                <button type="button" className="sg-block-main" aria-expanded={open} onClick={() => onOpen(open ? null : block.id)}>
                  <span className="sg-block-icon" aria-hidden>
                    {BLOCK_ICON[block.type]}
                  </span>
                  <span className="sg-block-kind">{BLOCK_KIND[block.type]}</span>
                  <span className={blockValue(block) ? "sg-block-value" : "sg-block-value is-empty"}>
                    {blockValue(block) || `Add ${BLOCK_LABEL[block.type].toLowerCase()}`}
                  </span>
                  {block.sameLine && index > 0 && TEXTISH.includes(block.type) ? <span className="sg-same-tag">↳ same line</span> : null}
                </button>
                <span className="sg-block-actions">
                  <IconButton label="Duplicate" onClick={() => duplicate(block)}>
                    <Copy size={14} strokeWidth={1.75} />
                  </IconButton>
                  <IconButton label="Remove" onClick={() => remove(block)}>
                    <Trash2 size={14} strokeWidth={1.75} />
                  </IconButton>
                </span>
              </div>
              {open ? (
                <InlineBlockEditor
                  block={block}
                  prev={prev ?? null}
                  first={index === 0}
                  patch={(p) => setBlocks((blocks) => blocks.map((b) => (b.id === block.id ? { ...b, ...p } : b)))}
                  onRemove={() => remove(block)}
                  onDone={() => {
                    onOpen(null);
                    requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-sg-row="${block.id}"] .sg-block-main`)?.focus({ preventScroll: true }));
                  }}
                />
              ) : null}
            </div>
          );
        })}
      </div>
      {menu?.kind === "add" ? (
        <ContextMenu x={menu.x} y={menu.y} returnTo={menu.returnTo} onClose={() => setMenu(null)}>
          {BLOCK_TYPES.map((type) => (
            <span key={type} style={{ display: "contents" }}>
              {type === "text" ? <MenuDivider /> : null}
              <MenuItem icon={BLOCK_ICON[type]} onClick={() => add(type)}>
                {BLOCK_LABEL[type]}
              </MenuItem>
            </span>
          ))}
        </ContextMenu>
      ) : null}
    </section>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="sg-field">
      <span className="sg-field-label">{label}</span>
      {children}
    </label>
  );
}

function ToggleLine({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="sg-toggle-line">
      <PrefSwitch label={label} on={on} onChange={onChange} />
      <span>{label}</span>
    </label>
  );
}

async function imageToDataUrl(file: File, width: number): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    // Up to 2x the display size: sharp on retina, small in the message.
    const target = Math.min(img.naturalWidth, width * 2);
    const scale = target / img.naturalWidth;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function InlineBlockEditor({
  block,
  prev,
  first,
  patch,
  onRemove,
  onDone,
}: {
  block: SigBlock;
  prev: SigBlock | null;
  first: boolean;
  patch: (p: Partial<SigBlock>) => void;
  onRemove: () => void;
  onDone: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const canJoin = Boolean(prev) && TEXTISH.includes(block.type) && TEXTISH.includes(prev!.type);
  const onEnter = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      onDone();
    }
  };
  let fields: ReactNode = null;
  switch (block.type) {
    case "name":
    case "title":
    case "company":
    case "email":
      fields = (
        <Field label={FIELD_LABEL[block.type]}>
          <input className="sg-input" value={block.value} spellCheck={false} onChange={(e) => patch({ value: e.target.value })} onKeyDown={onEnter} />
        </Field>
      );
      break;
    case "phone":
      fields = (
        <Field label={FIELD_LABEL.phone}>
          <input
            className="sg-input"
            value={block.value}
            inputMode="tel"
            onChange={(e) => patch({ value: e.target.value })}
            onBlur={(e) => patch({ value: formatPhone(e.target.value) })}
            onKeyDown={onEnter}
          />
        </Field>
      );
      break;
    case "link":
      fields = (
        <div className="sg-field-pair">
          <Field label="Label">
            <input className="sg-input" value={block.label} placeholder="ellisdesign.co" onChange={(e) => patch({ label: e.target.value })} onKeyDown={onEnter} />
          </Field>
          <Field label="URL">
            <input className="sg-input" value={block.value} placeholder="https://" spellCheck={false} onChange={(e) => patch({ value: e.target.value })} onKeyDown={onEnter} />
          </Field>
        </div>
      );
      break;
    case "text":
      fields = (
        <Field label="Text">
          <textarea className="sg-input sg-textarea" rows={2} value={block.value} onChange={(e) => patch({ value: e.target.value })} />
        </Field>
      );
      break;
    case "html":
      fields = (
        <Field label="HTML">
          <textarea className="sg-input sg-textarea is-code" rows={4} spellCheck={false} value={block.value} onChange={(e) => patch({ value: e.target.value })} />
        </Field>
      );
      break;
    case "divider":
      fields = <p className="sg-inline-hint">A short line in your accent color. Change the accent under Style.</p>;
      break;
    case "image":
      fields = (
        <>
          <div className="sg-image-row">
            <SgButton icon={<ImageIcon {...ICON} />} onClick={() => fileRef.current?.click()}>
              {block.imageData ? "Replace image" : "Choose image…"}
            </SgButton>
            {block.imageData ? (
              <SgButton variant="ghost" onClick={() => patch({ imageData: "" })}>
                Use initials instead
              </SgButton>
            ) : (
              <span className="sg-inline-hint">Until you pick one, it shows your initials in the accent color.</span>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp"
              hidden
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                try {
                  patch({ imageData: await imageToDataUrl(file, block.imageWidth), label: block.label || file.name.replace(/\.[^.]+$/, "") });
                } catch {
                  // Unreadable image: keep the current one.
                }
              }}
            />
          </div>
          <div className="sg-field-pair">
            <Field label="Width">
              <SelectMenu
                label="Image width"
                className="is-boxed"
                value={String(block.imageWidth)}
                options={[32, 40, 48, 64, 80, 120, 160, 240].map((w) => ({ value: String(w), label: `${w} px` }))}
                onChange={(v) => patch({ imageWidth: Number(v) })}
              />
            </Field>
            <Field label="Alt text">
              <input className="sg-input" value={block.label} placeholder="Ellis Design logo" onChange={(e) => patch({ label: e.target.value })} onKeyDown={onEnter} />
            </Field>
          </div>
          {first ? <ToggleLine label="Put it beside the text" on={block.beside} onChange={(on) => patch({ beside: on })} /> : null}
        </>
      );
      break;
  }
  return (
    <div className="sg-inline">
      {fields}
      {canJoin ? (
        <ToggleLine label={`Same line as ${BLOCK_LABEL[prev!.type]}`} on={block.sameLine} onChange={(on) => patch({ sameLine: on })} />
      ) : null}
      {block.type === "email" ? <ToggleLine label="Make it a link (mailto:)" on={block.linked} onChange={(on) => patch({ linked: on })} /> : null}
      {block.type === "phone" ? <ToggleLine label="Make it a link (tel:)" on={block.linked} onChange={(on) => patch({ linked: on })} /> : null}
      <div className="sg-inline-foot">
        <SgButton variant="ghost" icon={<Trash2 {...ICON} />} onClick={onRemove}>
          Remove block
        </SgButton>
        <SgButton onClick={onDone}>Done</SgButton>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Style

function Swatch({ label, value, onChange }: { label: string; value: string; onChange: (hex: string) => void }) {
  const [draft, setDraft] = useState(value.toUpperCase());
  useEffect(() => setDraft(value.toUpperCase()), [value]);
  const commit = (raw: string) => {
    const hex = raw.trim().startsWith("#") ? raw.trim() : `#${raw.trim()}`;
    if (/^#[0-9a-f]{6}$/i.test(hex)) onChange(hex.toUpperCase());
    else setDraft(value.toUpperCase());
  };
  return (
    <span className="sg-swatch">
      <span className="sg-swatch-chip" style={{ background: value }}>
        <input type="color" aria-label={`${label} picker`} value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#222222"} onChange={(e) => onChange(e.target.value.toUpperCase())} />
      </span>
      <input
        className="sg-swatch-hex"
        aria-label={label}
        value={draft}
        spellCheck={false}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit(e.currentTarget.value);
        }}
      />
    </span>
  );
}

function StyleGroup({ sig, update }: { sig: Signature; update: (fn: (s: Signature) => Signature) => void }) {
  return (
    <section className="sg-style">
      <SectionHead title="Style" aside="Applies to the whole signature" />
      <div className="sg-card sg-style-grid">
        <Field label="Font">
          <SelectMenu<SignatureFont>
            label="Font"
            value={sig.font}
            options={FONTS.map((f) => ({ value: f, label: FONT_TITLES[f] }))}
            onChange={(font) => update((s) => ({ ...s, font }))}
          />
        </Field>
        <Field label="Size">
          <SelectMenu
            label="Size"
            value={String(sig.fontSize)}
            options={SIZES.map((n) => ({ value: String(n), label: `${n} px` }))}
            onChange={(v) => update((s) => ({ ...s, fontSize: Number(v) }))}
          />
        </Field>
        <Field label="Text color">
          <Swatch label="Text color" value={sig.textColor} onChange={(textColor) => update((s) => ({ ...s, textColor }))} />
        </Field>
        <Field label="Accent">
          <Swatch label="Accent" value={sig.accentHex} onChange={(accentHex) => update((s) => ({ ...s, accentHex }))} />
        </Field>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Edit HTML

function highlight(code: string): ReactNode[] {
  // Tags dimmed, text at full strength. Pure spans, no HTML injection.
  const out: ReactNode[] = [];
  const re = /(<[^>]*>?)/g;
  let last = 0;
  let key = 0;
  for (let m = re.exec(code); m; m = re.exec(code)) {
    if (m.index > last) out.push(code.slice(last, m.index));
    out.push(
      <span key={key++} className="sg-code-tag">
        {m[0]}
      </span>,
    );
    last = m.index + m[0].length;
  }
  if (last < code.length) out.push(code.slice(last));
  return out;
}

function HtmlEditor({
  value,
  onChange,
  onPaste,
  onCopy,
}: {
  value: string;
  onChange: (value: string) => void;
  onPaste: () => void;
  onCopy: () => void;
}) {
  const lines = Math.max(1, value.split("\n").length);
  return (
    <section className="sg-html">
      <SectionHead
        title="HTML"
        action={
          <span className="sg-html-actions">
            <SgButton icon={<Clipboard {...ICON} />} onClick={onPaste}>
              Paste
            </SgButton>
            <SgButton icon={<Copy {...ICON} />} onClick={onCopy}>
              Copy
            </SgButton>
          </span>
        }
      />
      <div className="sg-card sg-code">
        <div className="sg-code-gutter" aria-hidden>
          {Array.from({ length: lines }, (_, i) => (
            <span key={i}>{i + 1}</span>
          ))}
        </div>
        <div className="sg-code-area" style={{ height: `${lines * 19.5 + 2}px` }}>
          <pre className="sg-code-hl" aria-hidden>
            {highlight(value)}
            {"\n"}
          </pre>
          <textarea
            className="sg-code-input"
            aria-label="Signature HTML"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            wrap="off"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Tab" && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
                e.preventDefault();
                const el = e.currentTarget;
                const { selectionStart: a, selectionEnd: b } = el;
                const next = `${value.slice(0, a)}  ${value.slice(b)}`;
                onChange(next);
                requestAnimationFrame(() => el.setSelectionRange(a + 2, a + 2));
              }
            }}
          />
        </div>
      </div>
      <p className="sg-notice">
        <Info size={14} strokeWidth={1.75} aria-hidden />
        <span>
          Blocks are paused while you edit HTML. Back to visual rebuilds them from this code. Anything z8l can’t map stays as one “Custom HTML” block you can
          still move or delete.
        </span>
      </p>
    </section>
  );
}

