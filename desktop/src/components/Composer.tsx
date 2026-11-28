import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  AlignLeft,
  Bold,
  Italic,
  Minus,
  Paperclip,
  Plus,
  Quote,
  Sparkles,
  Tag,
  User,
  Users,
} from "lucide-react";
import { ComposerAttachmentChip } from "./AttachmentViews";
import { ComposerColorMenus } from "./ComposerColorMenus";
import { ReplyModeMenu } from "./ReplyModeMenu";
import { presetPaint, type ComposeColorPresetId } from "../composeColors";
import {
  canCommitSlash,
  expandSnippet,
  getSlashSnippets,
  quoteAsHtml,
  rangeFromTextOffsets,
  slashMenuItems,
  slashQueryAtCaret,
  SNIPPET_INSERT_TOKENS,
  stripQuoteBlocks,
  subscribeSlashSnippets,
  type SlashLabel,
  type SlashMenuItem,
  type SnippetMergeContext,
} from "../slashCommands";
import type { Attachment, Person } from "../types";
import { LabelTagIcon } from "./LabelTag";
import {
  clipboardHasRichText,
  markdownCharFromBeforeInput,
  markdownCharFromKey,
  tryMarkdownTyping,
} from "../composerMarkdown";
import {
  looksLikeMarkdown,
  markdownToHtml,
  normalizeMarkdown,
} from "../composerPasteMarkdown";
import {
  COMPOSER_COMMAND_EVENT,
  composerIsActive,
  focusComposerOrigin,
  requestComposerCommand,
  type ComposerCommand,
} from "../composerCommands";
import {
  COMPOSER_TOOLBAR_TAB,
  focusAfterComposer,
  focusComposerField,
  focusComposerToolbar,
  focusReplyMode,
} from "../composerFields";
import { clearComposerSendFailure, composerSendFailed, subscribeComposerSendFailure } from "../composerNotice";
import { previewFromHTML } from "../replyDraft";
import {
  applyBackground,
  applyForeground,
  applyInlineCode,
  caretAnchor,
  emptyInlineFlags,
  emptyTypingPaint,
  flagsAtNode,
  flagsEqual,
  flagsForSelection,
  insertTextWithFlags,
  paintAtNode,
  sameCaretAnchor,
  toggleInlineFormat,
  type InlineFlags,
  type InlineFormatId,
  type TypingPaint,
} from "../composerInlineFormat";
import {
  editorPlainText,
  getEditorSettings,
  subscribeEditorSettings,
  type HeadingTag,
} from "../editorSettings";
import {
  eventMatchesShortcut,
  formatShortcutLabel,
  isRecordingShortcut,
  matchesAnyShortcut,
  useShortcutBindings,
  type ShortcutBinding,
} from "../shortcuts";
import { ShortcutKeys } from "./ShortcutHint";
import { hubspotAddressConfigured, refreshHubSpotApi, useHubSpot } from "../hubspotStore";
import { isUiPreviewEnv } from "../uiPreview";
import { SendLaterMenu } from "./SendLaterMenu";
import { ReviewBar } from "./ReviewBar";
import {
  composerReview,
  setComposerReview,
  toggleComposerReview,
  useReviewWindow,
} from "../reviewWindow";
import { ComposerHubSpotMenu } from "./ComposerHubSpotMenu";
import { ComposerSizeMenu, focusRing, focusSibling, primeRovingTab } from "./ComposerSizeMenu";
import { shouldWarnForgottenAttachment } from "../emailExtract";
import {
  RecipientHeader,
  uniquedEmails,
  type AddressBook,
  type ReplyMode,
} from "./RecipientEditor";

const maxComposerHeight = 160;

type FormatState = {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikethrough: boolean;
  block: HeadingTag;
  color: string | null;
  background: string | null;
};

const defaultFormatState: FormatState = {
  bold: false,
  italic: false,
  underline: false,
  strikethrough: false,
  block: "p",
  color: null,
  background: null,
};

function isBlockTag(tag: string): boolean {
  return tag === "p" || tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4" || tag === "h5" || tag === "h6";
}

function normalizeBlockTag(tag: string): HeadingTag {
  if (tag === "h5" || tag === "h6") return "h4";
  if (tag === "p" || tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4") return tag;
  return "p";
}

function blockTagAtSelection(root: HTMLElement): HeadingTag {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return "p";

  let node: Node | null = selection.getRangeAt(0).commonAncestorContainer;
  if (node.nodeType === Node.TEXT_NODE) node = node.parentElement;

  while (node && node !== root) {
    if (node instanceof HTMLElement) {
      const tag = node.tagName.toLowerCase();
      if (isBlockTag(tag)) return normalizeBlockTag(tag);
    }
    node = node.parentNode;
  }

  return "p";
}

function inlineFormatCommand(command: string): InlineFormatId | null {
  if (command === "bold") return "bold";
  if (command === "italic") return "italic";
  if (command === "underline") return "underline";
  if (command === "strikeThrough") return "strikethrough";
  return null;
}

function readFormatState(root: HTMLElement, typing: InlineFlags, paint: TypingPaint): FormatState {
  const selection = window.getSelection();
  if (!selection?.rangeCount) {
    return { ...defaultFormatState, ...typing, color: paint.color, background: paint.background };
  }

  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) {
    return { ...defaultFormatState, ...typing, color: paint.color, background: paint.background };
  }

  const inline = range.collapsed ? typing : flagsForSelection(root, range);
  const shown = range.collapsed ? paint : paintAtNode(range.startContainer, root);
  return {
    ...inline,
    block: blockTagAtSelection(root),
    color: shown.color,
    background: shown.background,
  };
}

function useEditorSettings() {
  return useSyncExternalStore(subscribeEditorSettings, getEditorSettings, getEditorSettings);
}

function useSlashSnippets() {
  return useSyncExternalStore(subscribeSlashSnippets, getSlashSnippets, getSlashSnippets);
}

const ESCAPE_BINDING: ShortcutBinding = { key: "escape" };
const ENTER_BINDING: ShortcutBinding = { key: "enter" };
const UP_BINDING: ShortcutBinding = { key: "arrowup" };
const DOWN_BINDING: ShortcutBinding = { key: "arrowdown" };
const TAB_BINDING: ShortcutBinding = { key: "tab" };

function slashKicker(query: string | null): string {
  const token = (query ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  if (token.startsWith("quote")) return "Quote";
  if (token.startsWith("solo")) return "Solo";
  if (token.startsWith("label")) return "Label";
  if (token.startsWith("unquote")) return "Unquote";
  if (token.startsWith("draft")) return "Draft";
  return "Commands";
}

function previewSlashSeed(): string | null {
  if (!isUiPreviewEnv() || typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  if (!params.has("slash")) return null;
  const raw = params.get("slash") ?? "";
  if (!raw || raw === "1") return "/";
  return raw.startsWith("/") ? raw : `/${raw}`;
}

function slashIcon(icon: SlashMenuItem["icon"]) {
  const props = { size: 14, strokeWidth: 1.75, "aria-hidden": true as const };
  switch (icon) {
    case "quote":
      return <Quote {...props} />;
    case "unquote":
      return <Minus {...props} />;
    case "solo":
      return <User {...props} />;
    case "all":
      return <Users {...props} />;
    case "label":
      return <Tag {...props} />;
    case "draft":
      return <Sparkles {...props} />;
    case "plus":
      return <Plus {...props} />;
    default:
      return <AlignLeft {...props} />;
  }
}

function insertHtmlAtRange(root: HTMLElement, range: Range, html: string) {
  range.deleteContents();
  if (!html) return;
  const temp = document.createElement("div");
  temp.innerHTML = html;
  const frag = document.createDocumentFragment();
  let last: Node | null = null;
  while (temp.firstChild) {
    last = temp.firstChild;
    frag.appendChild(temp.firstChild);
  }
  range.insertNode(frag);
  if (last) {
    const after = document.createRange();
    after.setStartAfter(last);
    after.collapse(true);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(after);
  }
  root.normalize();
}

function isEmptyHtml(html: string) {
  return editorPlainText(html).length === 0;
}

function normalizeHtml(html: string) {
  const trimmed = html.trim();
  if (!trimmed || trimmed === "<br>") return "";
  return html;
}

function isBlockElement(node: Node): node is HTMLElement {
  if (!(node instanceof HTMLElement)) return false;
  const tag = node.tagName.toLowerCase();
  return tag === "p" || tag === "div" || tag === "blockquote" || tag === "pre" || tag === "li" || /^h[1-6]$/.test(tag);
}

function lineContainer(root: HTMLElement): HTMLElement {
  const elements = [...root.children].filter((el) => el.tagName !== "BR");
  if (elements.length === 1 && root.firstElementChild && !hasDirectLineBreak(root)) {
    return root.firstElementChild as HTMLElement;
  }
  return root;
}

function hasDirectLineBreak(root: HTMLElement) {
  return [...root.childNodes].some((node) => node instanceof HTMLBRElement);
}

function linesOf(container: HTMLElement): Node[][] {
  const lines: Node[][] = [];
  let current: Node[] = [];
  const flush = () => {
    lines.push(current);
    current = [];
  };
  for (const node of [...container.childNodes]) {
    if (node instanceof HTMLBRElement) {
      current.push(node);
      flush();
    } else if (isBlockElement(node) && current.length === 0) {
      current.push(node);
      flush();
    } else {
      current.push(node);
    }
  }
  if (current.length) flush();
  return lines.filter((line) => line.length > 0);
}

function lineIndexFor(lines: Node[][], node: Node, container: HTMLElement): number {
  let current: Node | null = node;
  while (current && current !== container) {
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes(current) || lines[i].some((item) => item.contains?.(current as Node))) {
        return i;
      }
    }
    current = current.parentNode;
  }
  return 0;
}

function moveComposerLines(root: HTMLElement, offset: -1 | 1): boolean {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return false;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return false;
  const container = lineContainer(root);
  const lines = linesOf(container);
  if (lines.length < 2) return true;
  const start = lineIndexFor(lines, range.startContainer, container);
  const end = range.collapsed ? start : lineIndexFor(lines, range.endContainer, container);
  const lo = Math.min(start, end);
  const hi = Math.max(start, end);
  const group = lines.slice(lo, hi + 1).flat();
  const saved = range.cloneRange();
  if (offset < 0) {
    if (lo === 0) return true;
    const neighbor = lines[lo - 1][0];
    if (!neighbor) return true;
    for (const node of group) container.insertBefore(node, neighbor);
  } else {
    if (hi === lines.length - 1) return true;
    const neighborLine = lines[hi + 1];
    const last = neighborLine[neighborLine.length - 1];
    if (!last) return true;
    const after = last.nextSibling;
    for (const node of group) container.insertBefore(node, after);
  }
  selection.removeAllRanges();
  selection.addRange(saved);
  return true;
}

function placeCaretAtStart(root: HTMLElement) {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(root);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function placeCaretAtEnd(root: HTMLElement) {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(root);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}

export function scheduleHelpFor(state: { dataMode: string; scheduleConfigured: boolean }): string | null {
  if (state.dataMode !== "real") return "Sign in with Google to schedule a send.";
  if (!state.scheduleConfigured) {
    return "Add SCHEDULE_WORKER_URL and SCHEDULE_INGEST_KEY to desktop/.env, then restart.";
  }
  return null;
}

export function Composer({
  placeholder,
  value,
  onChange,
  onSend,
  onScheduleLater,
  scheduleHelp = null,
  onDraftReply,
  isDraftingReply = false,
  draftReplyEnabled = false,
  draftReplyHelp = "",
  suggestionHtml = null,
  suggestionPending = false,
  onAcceptSuggestion,
  slashEnabled = true,
  showsMergeTagBar = false,
  people = [],
  labels = [],
  quotedBody,
  mergeContext,
  pendingLabels = [],
  onPendingLabelsChange,
  pendingAttachments = [],
  onPendingAttachmentsChange,
  replyToEmails = [],
  onSolo,
  onReplyAll,
  addressing,
  onAddressingChange,
  replyMode,
  onReplyModeChange,
  hubspotDraftId = "compose",
  reviewKey,
  accountId,
  onSendReviewed,
  dock = "reply",
  canDiscard = false,
  onDiscard,
  onMinimize,
  sending = false,
  noticeKey,
}: {
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onScheduleLater?: (sendAt: string) => void;
  scheduleHelp?: string | null;
  onDraftReply?: () => void;
  isDraftingReply?: boolean;
  draftReplyEnabled?: boolean;
  draftReplyHelp?: string;
  suggestionHtml?: string | null;
  suggestionPending?: boolean;
  onAcceptSuggestion?: () => void;
  slashEnabled?: boolean;
  showsMergeTagBar?: boolean;
  people?: Person[];
  labels?: SlashLabel[];
  quotedBody?: (email: string | null) => string | null;
  mergeContext?: SnippetMergeContext;
  pendingLabels?: SlashLabel[];
  onPendingLabelsChange?: (labels: SlashLabel[]) => void;
  pendingAttachments?: Attachment[];
  onPendingAttachmentsChange?: (files: Attachment[]) => void;
  replyToEmails?: string[];
  onSolo?: (person: Person) => void;
  onReplyAll?: () => void;
  addressing?: AddressBook;
  onAddressingChange?: (next: AddressBook) => void;
  replyMode?: ReplyMode;
  onReplyModeChange?: (mode: ReplyMode) => void;
  hubspotDraftId?: string;
  reviewKey?: string;
  accountId?: string;
  onSendReviewed?: () => void;
  /** Reply parks in place. New message closes the surface and keeps the draft. */
  dock?: "reply" | "new";
  canDiscard?: boolean;
  onDiscard?: () => void;
  onMinimize?: () => void;
  sending?: boolean;
  noticeKey?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const discardRef = useRef<HTMLButtonElement>(null);
  const originRef = useRef<HTMLElement | null>(null);
  const slashMenuRef = useRef<HTMLDivElement>(null);
  const slashActiveRef = useRef<HTMLButtonElement>(null);
  const slashDismissedQuery = useRef<string | null>(null);
  const attachInputRef = useRef<HTMLInputElement>(null);
  const attachPrimaryRef = useRef<HTMLButtonElement>(null);
  const markdownPrimaryRef = useRef<HTMLButtonElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const savedSelection = useRef<Range | null>(null);
  const syncRaf = useRef<number | undefined>(undefined);
  const typingFormats = useRef<InlineFlags>({ ...emptyInlineFlags });
  const typingPaint = useRef<TypingPaint>({ ...emptyTypingPaint });
  const typingAnchor = useRef<{ node: Node; offset: number } | null>(null);
  const bindings = useShortcutBindings();
  const editorSettings = useEditorSettings();
  const snippets = useSlashSnippets();
  const hubspot = useHubSpot();
  const showHubSpot = hubspotAddressConfigured(hubspot.bccAddress) || hubspot.apiConfigured;
  const hubspotEmails = uniquedEmails([
    ...(addressing?.to ?? []),
    ...(addressing?.cc ?? []),
    ...(replyToEmails ?? []),
  ]);
  const lastValue = useRef<string | null>(null);
  const acceptedSuggestion = useRef(false);
  const [formatState, setFormatState] = useState<FormatState>(defaultFormatState);
  const [slashQueryText, setSlashQueryText] = useState<string | null>(null);
  const [slashHighlight, setSlashHighlight] = useState(0);
  const [addressingExpanded, setAddressingExpanded] = useState(false);
  const [parked, setParked] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const sendFailed = useSyncExternalStore(
    subscribeComposerSendFailure,
    () => (noticeKey ? composerSendFailed(noticeKey) : false),
    () => false,
  );
  const [markdownPasteOpen, setMarkdownPasteOpen] = useState(false);
  const pendingMarkdown = useRef<string | null>(null);
  const [attachWarn, setAttachWarn] = useState(false);
  const attachOverride = useRef(false);

  useEffect(() => {
    refreshHubSpotApi();
  }, []);

  useEffect(() => {
    const onSelection = () => {
      const root = ref.current;
      const selection = window.getSelection();
      if (!root || !selection?.rangeCount) return;
      const range = selection.getRangeAt(0);
      if (!root.contains(range.commonAncestorContainer)) return;
      savedSelection.current = range.cloneRange();
    };
    document.addEventListener("selectionchange", onSelection);
    return () => document.removeEventListener("selectionchange", onSelection);
  }, []);

  useLayoutEffect(() => {
    primeRovingTab(toolbarRef.current, COMPOSER_TOOLBAR_TAB);
  });

  useEffect(() => {
    if (!attachWarn && !markdownPasteOpen) return;
    const frame = window.requestAnimationFrame(() => {
      const button = (attachWarn ? attachPrimaryRef : markdownPrimaryRef).current;
      focusRing(button);
      primeRovingTab(button?.closest(".composer-prompt") ?? null, "button", button);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [attachWarn, markdownPasteOpen]);

  const readEditorFormatState = () => {
    const root = ref.current;
    if (!root) return defaultFormatState;
    return readFormatState(root, typingFormats.current, typingPaint.current);
  };

  const rememberPaint = (paint: TypingPaint) => {
    typingPaint.current = paint;
  };

  const rememberTyping = (flags: InlineFlags) => {
    typingFormats.current = flags;
    const selection = window.getSelection();
    if (selection?.rangeCount) {
      typingAnchor.current = caretAnchor(selection.getRangeAt(0));
    }
  };

  const syncTypingFromCaret = () => {
    const root = ref.current;
    const selection = window.getSelection();
    if (!root || !selection?.rangeCount) return;

    const range = selection.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return;

    if (sameCaretAnchor(range, typingAnchor.current)) return;

    typingFormats.current = range.collapsed
      ? flagsAtNode(range.startContainer, root)
      : flagsForSelection(root, range);
    typingPaint.current = range.collapsed
      ? { ...paintAtNode(range.startContainer, root), plain: false }
      : paintAtNode(range.startContainer, root);
    typingAnchor.current = range.collapsed ? caretAnchor(range) : null;
  };

  const commitMarkdownPaste = (parse: boolean) => {
    const root = ref.current;
    const pending = pendingMarkdown.current;
    pendingMarkdown.current = null;
    setMarkdownPasteOpen(false);
    if (!root || !pending) return;
    root.focus();
    restoreSelection();
    const selection = window.getSelection();
    if (!selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return;
    if (parse) insertHtmlAtRange(root, range, markdownToHtml(pending));
    else document.execCommand("insertText", false, pending);
    emitHtmlChange();
    syncFormatStateNow();
    refreshSlash();
  };

  const applyMarkdownTrigger = (root: HTMLElement, ch: string): boolean => {
    if (!tryMarkdownTyping(root, ch)) return false;
    const sel = window.getSelection();
    if (sel?.rangeCount) {
      rememberTyping(flagsAtNode(sel.getRangeAt(0).startContainer, root));
      rememberPaint({ ...paintAtNode(sel.getRangeAt(0).startContainer, root), plain: false });
    }
    emitHtmlChange();
    syncFormatStateNow();
    refreshSlash();
    return true;
  };

  const syncFormatState = () => {
    window.cancelAnimationFrame(syncRaf.current ?? 0);
    syncRaf.current = window.requestAnimationFrame(() => {
      setFormatState(readEditorFormatState());
    });
  };

  const syncFormatStateNow = () => {
    setFormatState(readEditorFormatState());
  };

  const emitHtmlChange = () => {
    const el = ref.current;
    if (!el) return;
    if (noticeKey) clearComposerSendFailure(noticeKey);
    const html = normalizeHtml(el.innerHTML);
    lastValue.current = html;
    onChange(html);
    resize();
  };

  const captureSelection = () => {
    const root = ref.current;
    const selection = window.getSelection();
    if (!root || !selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (root.contains(range.commonAncestorContainer)) {
      savedSelection.current = range.cloneRange();
    }
  };

  const restoreSelection = () => {
    const range = savedSelection.current;
    const selection = window.getSelection();
    if (!range || !selection) return;
    selection.removeAllRanges();
    selection.addRange(range);
  };

  const resize = () => {
    const el = ref.current;
    if (!el) return;
    if (el.closest(".compose-new")) {
      el.style.height = "";
      el.style.overflowY = "auto";
      return;
    }
    el.style.overflowY = "hidden";
    el.style.height = "0px";
    const next = Math.min(Math.max(el.scrollHeight, 36), maxComposerHeight);
    el.style.height = `${next}px`;
    if (el.scrollHeight > maxComposerHeight) el.style.overflowY = "auto";
  };

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (value !== lastValue.current && el.innerHTML !== value) {
      el.innerHTML = value || "";
      lastValue.current = value;
    }
    if (acceptedSuggestion.current) {
      acceptedSuggestion.current = false;
      el.focus();
      placeCaretAtEnd(el);
    }
    resize();
  }, [value]);

  useEffect(() => {
    const sync = () => {
      syncTypingFromCaret();
      syncFormatState();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Meta" || e.key === "Control") {
        syncTypingFromCaret();
        syncFormatState();
      }
    };
    document.addEventListener("selectionchange", sync);
    document.addEventListener("keyup", onKeyUp);
    return () => {
      document.removeEventListener("selectionchange", sync);
      document.removeEventListener("keyup", onKeyUp);
      window.cancelAnimationFrame(syncRaf.current ?? 0);
    };
  }, []);

  useEffect(() => {
    const onSel = () => {
      if (!slashEnabled) return;
      const root = ref.current;
      if (!root) return;
      const selection = window.getSelection();
      if (!selection?.rangeCount) return;
      if (!root.contains(selection.getRangeAt(0).commonAncestorContainer)) return;
      const found = slashQueryAtCaret(root);
      setSlashQueryText(found?.query ?? null);
    };
    document.addEventListener("selectionchange", onSel);
    return () => document.removeEventListener("selectionchange", onSel);
  }, [slashEnabled]);

  const emitChange = () => {
    emitHtmlChange();
    syncFormatState();
    refreshSlash();
  };

  const slashItems = slashEnabled && slashQueryText != null
    ? slashMenuItems({
        query: slashQueryText,
        people,
        labels,
        snippets,
        quoteAvailable: Boolean(quotedBody),
        draftReplyAvailable: Boolean(onDraftReply) && draftReplyEnabled,
      })
    : [];
  const slashOpen =
    slashItems.length > 0 && slashDismissedQuery.current !== slashQueryText;
  const slashActiveItem = slashItems[slashHighlight];
  const slashActiveId = slashActiveItem ? `slash-item-${slashActiveItem.id}` : undefined;

  const dismissSlash = () => {
    slashDismissedQuery.current = slashQueryText;
    setSlashQueryText(null);
    ref.current?.focus();
  };

  const cycleSlash = (dir: 1 | -1) => {
    if (!slashItems.length) return;
    setSlashHighlight((i) => (i + dir + slashItems.length) % slashItems.length);
  };

  useEffect(() => {
    setSlashHighlight(0);
    if (slashQueryText == null) return;
    if (slashDismissedQuery.current != null && slashDismissedQuery.current !== slashQueryText) {
      slashDismissedQuery.current = null;
    }
  }, [slashQueryText]);

  useLayoutEffect(() => {
    if (!slashOpen) return;
    slashActiveRef.current?.scrollIntoView({ block: "nearest" });
  }, [slashOpen, slashHighlight, slashItems.length]);

  const refreshSlash = () => {
    if (!slashEnabled) {
      setSlashQueryText(null);
      return;
    }
    const root = ref.current;
    if (!root) {
      setSlashQueryText(null);
      return;
    }
    const found = slashQueryAtCaret(root);
    setSlashQueryText(found?.query ?? null);
    setSlashHighlight(0);
  };

  const applySlashItem = (item: SlashMenuItem) => {
    const root = ref.current;
    if (!root || !canCommitSlash(item)) return;
    const found = slashQueryAtCaret(root);
    if (!found) return;
    const range = rangeFromTextOffsets(root, found.start, found.end);
    if (!range) return;

    let insert: string | null = null;
    if (item.payload.kind === "quoteLast") {
      insert = quoteAsHtml(quotedBody?.(null) ?? "");
    } else if (item.payload.kind === "quote") {
      insert = quoteAsHtml(quotedBody?.(item.payload.email) ?? "");
    } else if (item.payload.kind === "snippet") {
      insert = expandSnippet(item.payload.html, mergeContext ?? {});
    }

    insertHtmlAtRange(root, range, insert ?? "");

    if (item.payload.kind === "unquote") {
      root.innerHTML = stripQuoteBlocks(root.innerHTML);
    }

    setSlashQueryText(null);
    emitHtmlChange();
    syncFormatStateNow();

    if (item.payload.kind === "solo") {
      onSolo?.(item.payload.person);
      setAddressingExpanded(true);
    }
    if (item.payload.kind === "all") {
      onReplyAll?.();
      setAddressingExpanded(true);
    }
    if (item.payload.kind === "label") {
      const name = item.payload.label.name.trim();
      if (!name) return;
      const exists = pendingLabels.some((label) => label.name.toLowerCase() === name.toLowerCase());
      if (!exists) onPendingLabelsChange?.([...pendingLabels, item.payload.label]);
    }
    if (item.payload.kind === "draftReply") onDraftReply?.();
    slashDismissedQuery.current = null;
  };

  useEffect(() => {
    if (!slashEnabled) return;
    const seed = previewSlashSeed();
    if (!seed) return;
    const root = ref.current;
    if (!root || editorPlainText(root.innerHTML).length > 0) return;
    root.textContent = seed;
    placeCaretAtEnd(root);
    lastValue.current = root.innerHTML;
    emitHtmlChange();
    refreshSlash();
  }, [slashEnabled]);

  useEffect(() => {
    if (!slashOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (eventMatchesShortcut(e, "moveLineUp") || eventMatchesShortcut(e, "moveLineDown")) return;
      const editor = ref.current;
      const menu = slashMenuRef.current;
      const target = e.target;
      const inside =
        (target instanceof Node && (editor?.contains(target) || menu?.contains(target))) ||
        document.activeElement === editor;
      if (!inside && target instanceof Node && document.body.contains(target) && target !== document.body) {
        if (e.key !== "Tab" && e.key !== "Escape") return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        cycleSlash(1);
        editor?.focus();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        cycleSlash(-1);
        editor?.focus();
        return;
      }
      if (e.key === "Home") {
        e.preventDefault();
        setSlashHighlight(0);
        editor?.focus();
        return;
      }
      if (e.key === "End") {
        e.preventDefault();
        setSlashHighlight(slashItems.length === 0 ? 0 : slashItems.length - 1);
        editor?.focus();
        return;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        cycleSlash(e.shiftKey ? -1 : 1);
        editor?.focus();
        return;
      }
      if (e.key === "Enter") {
        const item = slashItems[slashHighlight];
        if (item && canCommitSlash(item)) {
          e.preventDefault();
          applySlashItem(item);
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        dismissSlash();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [slashOpen, slashItems, slashHighlight, slashQueryText]);

  const insertMergeTag = (token: string) => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    restoreSelection();
    document.execCommand("insertText", false, `{{${token}}}`);
    emitChange();
  };

  const applyInlineKind = (kind: InlineFormatId) => {
    const el = ref.current;
    if (!el) return;
    rememberTyping(toggleInlineFormat(el, kind, typingFormats.current));
    syncFormatStateNow();
    emitHtmlChange();
  };

  const setForeground = (hex: string | null) => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    restoreSelection();
    rememberPaint({ ...typingPaint.current, color: hex, plain: false });
    const selection = window.getSelection();
    if (selection?.rangeCount && !selection.getRangeAt(0).collapsed) {
      applyForeground(el, hex);
      emitHtmlChange();
    }
    syncFormatStateNow();
  };

  const setBackground = (hex: string | null) => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    restoreSelection();
    rememberPaint({ ...typingPaint.current, background: hex, plain: false });
    const selection = window.getSelection();
    if (selection?.rangeCount && !selection.getRangeAt(0).collapsed) {
      applyBackground(el, hex);
      emitHtmlChange();
    }
    syncFormatStateNow();
  };

  const applyColorPreset = (id: ComposeColorPresetId) => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    restoreSelection();
    const colors = presetPaint(id);
    if (id === "code") {
      rememberPaint({ ...emptyTypingPaint, code: true });
      applyInlineCode(el, true);
      emitHtmlChange();
      syncFormatStateNow();
      return;
    }
    rememberPaint({
      color: colors.color,
      background: colors.background,
      code: false,
      plain: false,
    });
    const selection = window.getSelection();
    const collapsed = !selection?.rangeCount || selection.getRangeAt(0).collapsed;
    if (id === "default") applyInlineCode(el, false);
    if (!collapsed) {
      applyForeground(el, colors.color);
      applyBackground(el, colors.background);
      emitHtmlChange();
    }
    syncFormatStateNow();
  };

  const runFormat = (command: string, value?: string) => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    restoreSelection();

    const inlineKind = inlineFormatCommand(command);
    if (inlineKind) {
      applyInlineKind(inlineKind);
      return;
    }

    document.execCommand(command, false, value);
    emitChange();
  };

  const applyHeading = (tag: HeadingTag) => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    restoreSelection();
    document.execCommand("formatBlock", false, tag === "p" ? "p" : tag);
    emitChange();
  };

  const applyDefaultBlock = () => {
    if (editorSettings.defaultSize === "p") return;
    const el = ref.current;
    if (!el || !isEmptyHtml(el.innerHTML)) return;
    document.execCommand("formatBlock", false, editorSettings.defaultSize);
  };

  const hasFormatButtons =
    Boolean(onPendingAttachmentsChange) ||
    Boolean(onDraftReply) ||
    Boolean(onScheduleLater) ||
    showHubSpot ||
    editorSettings.showBold ||
    editorSettings.showItalic ||
    editorSettings.showSize;

  const addFiles = async (fileList: FileList | null) => {
    if (!fileList || !onPendingAttachmentsChange) return;
    const added: Attachment[] = [];
    for (const file of Array.from(fileList)) {
      const dataURL = await readFileAsDataURL(file);
      added.push({
        id: crypto.randomUUID(),
        filename: file.name,
        byteCount: file.size,
        kind: file.type.startsWith("image/") ? "image" : "file",
        dataURL,
      });
    }
    onPendingAttachmentsChange([...pendingAttachments, ...added]);
    setAttachWarn(false);
    attachOverride.current = false;
  };

  const reviewData = useReviewWindow();
  const reviewOn = Boolean(
    reviewKey && accountId && (reviewData.composer[reviewKey]?.enabled || composerReview(reviewKey, accountId).enabled),
  );

  useEffect(() => {
    if (!reviewKey || !accountId || !onSendReviewed) return;
    const onKey = (event: KeyboardEvent) => {
      if (isRecordingShortcut()) return;
      if (document.querySelector(".settings-modal, .command-palette, .keyboard-help")) return;
      if (eventMatchesShortcut(event, "toggleReview")) {
        event.preventDefault();
        event.stopPropagation();
        toggleComposerReview(reviewKey, accountId);
        return;
      }
      if (eventMatchesShortcut(event, "sendWithReview")) {
        event.preventDefault();
        event.stopPropagation();
        if (!composerReview(reviewKey, accountId).enabled) {
          setComposerReview(reviewKey, accountId, { enabled: true });
        }
        onSendReviewed();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [reviewKey, accountId, onSendReviewed]);

  const deliver = () => {
    if (reviewOn) onSendReviewed?.();
    else onSend();
  };

  const trySend = () => {
    if (noticeKey) clearComposerSendFailure(noticeKey);
    if (isEmptyHtml(value)) return;
    if (
      pendingAttachments.length === 0 &&
      shouldWarnForgottenAttachment(editorPlainText(value)) &&
      !attachOverride.current
    ) {
      if (attachWarn) {
        sendAnyway();
        return;
      }
      setAttachWarn(true);
      return;
    }
    setAttachWarn(false);
    deliver();
  };

  const sendAnyway = () => {
    attachOverride.current = true;
    setAttachWarn(false);
    if (!isEmptyHtml(value)) deliver();
  };

  const canDiscardRef = useRef(canDiscard);
  canDiscardRef.current = canDiscard;
  const onDiscardRef = useRef(onDiscard);
  onDiscardRef.current = onDiscard;
  const onMinimizeRef = useRef(onMinimize);
  onMinimizeRef.current = onMinimize;
  const trySendRef = useRef(trySend);
  trySendRef.current = trySend;
  const formatRef = useRef(runFormat);
  formatRef.current = runFormat;
  const reviewKeyRef = useRef(reviewKey);
  reviewKeyRef.current = reviewKey;
  const accountIdRef = useRef(accountId);
  accountIdRef.current = accountId;
  const onSendReviewedRef = useRef(onSendReviewed);
  onSendReviewedRef.current = onSendReviewed;
  const onDraftReplyRef = useRef(onDraftReply);
  onDraftReplyRef.current = onDraftReply;
  const discardOpenRef = useRef(discardOpen);
  discardOpenRef.current = discardOpen;
  const parkedRef = useRef(parked);
  parkedRef.current = parked;

  const rememberOrigin = (event: { relatedTarget: EventTarget | null; currentTarget: Node }) => {
    const prev = event.relatedTarget;
    if (!(prev instanceof HTMLElement) || event.currentTarget.contains(prev)) return;
    const bubble = prev.closest<HTMLElement>(".bubble");
    const row = prev.closest<HTMLElement>(".conv-row, .pin-cell");
    originRef.current = bubble ?? row ?? prev;
  };

  const resumeParked = () => {
    setParked(false);
    window.requestAnimationFrame(() => ref.current?.focus());
  };

  useEffect(() => {
    const onCommand = (event: Event) => {
      const name = (event as CustomEvent<ComposerCommand>).detail;
      if (!wrapRef.current || !composerIsActive(wrapRef.current)) return;
      if (name === "open") {
        setParked(false);
        return;
      }
      if (name === "keep-draft") {
        setDiscardOpen(false);
        ref.current?.focus();
        return;
      }
      if (name === "discard") {
        setParked(false);
        if (!canDiscardRef.current) {
          if (dock === "new") onDiscardRef.current?.();
          else {
            setParked(true);
            const origin = originRef.current;
            window.requestAnimationFrame(() => focusComposerOrigin(origin));
          }
          return;
        }
        setDiscardOpen(true);
        return;
      }
      if (name === "minimize") {
        if (discardOpenRef.current) {
          setDiscardOpen(false);
          ref.current?.focus();
          return;
        }
        if (dock === "new") {
          onMinimizeRef.current?.();
          return;
        }
        if (parkedRef.current) {
          focusComposerOrigin(originRef.current);
          return;
        }
        setDiscardOpen(false);
        setParked(true);
        const origin = originRef.current;
        window.requestAnimationFrame(() => focusComposerOrigin(origin));
        return;
      }
      if (name === "send") {
        setParked(false);
        trySendRef.current();
        return;
      }
      if (name === "attach") {
        setParked(false);
        window.setTimeout(() => attachInputRef.current?.click(), 0);
        return;
      }
      if (name === "bold" || name === "italic" || name === "underline") {
        setParked(false);
        formatRef.current(name);
        return;
      }
      if (name === "toggle-review") {
        const key = reviewKeyRef.current;
        const account = accountIdRef.current;
        if (key && account) toggleComposerReview(key, account);
        return;
      }
      if (name === "send-reviewed") {
        const key = reviewKeyRef.current;
        const account = accountIdRef.current;
        const send = onSendReviewedRef.current;
        if (!key || !account || !send) return;
        if (!composerReview(key, account).enabled) setComposerReview(key, account, { enabled: true });
        send();
        return;
      }
      if (name === "draft-reply") {
        setParked(false);
        onDraftReplyRef.current?.();
      }
    };
    window.addEventListener(COMPOSER_COMMAND_EVENT, onCommand);
    return () => window.removeEventListener(COMPOSER_COMMAND_EVENT, onCommand);
  }, [dock]);

  useEffect(() => {
    if (!discardOpen) return;
    const frame = window.requestAnimationFrame(() => discardRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [discardOpen]);

  const suggestionReady = Boolean(suggestionHtml && isEmptyHtml(value));
  const suggestionPlaceholder =
    suggestionPending && isEmptyHtml(value) && !suggestionHtml
      ? "Writing a reply…"
      : suggestionReady && suggestionHtml
        ? previewFromHTML(suggestionHtml).replace(/\s+/g, " ")
        : null;
  const shownPlaceholder = suggestionPlaceholder ?? placeholder;
  const parkedPreview = editorPlainText(value).replace(/\s+/g, " ").trim();
  const parkedText = parkedPreview || pendingAttachments[0]?.filename || "Write a reply";

  return (
    <div className="composer-wrap" ref={wrapRef} onFocusCapture={rememberOrigin}>
      <input
        ref={attachInputRef}
        className="composer-attach-input"
        type="file"
        multiple
        hidden
        onChange={(e) => {
          void addFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <div className="composer-card">
        {parked ? (
          <button type="button" className="composer-parked" onClick={resumeParked}>
            <span className="composer-parked-kicker">Reply</span>
            <span className="composer-parked-text">{parkedText}</span>
            <span className="composer-parked-hint">
              <ShortcutKeys binding={bindings.focusReply} />
            </span>
          </button>
        ) : null}
        <div className="composer-card-body" hidden={parked}>
        {pendingLabels.length > 0 || pendingAttachments.length > 0 ? (
          <div className="composer-pending">
            {pendingLabels.length > 0 ? (
              <div className="composer-pending-labels">
                {pendingLabels.map((label) => (
                  <span key={`${label.id}-${label.name}`} className="composer-pending-label">
                    <LabelTagIcon label={label} size={9} />
                    {label.name}
                    <button
                      type="button"
                      aria-label={`Remove ${label.name}`}
                      onClick={() =>
                        onPendingLabelsChange?.(
                          pendingLabels.filter((item) => item.name.toLowerCase() !== label.name.toLowerCase()),
                        )
                      }
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
            {pendingAttachments.length > 0 ? (
              <div className="composer-pending-files">
                {pendingAttachments.map((file) => (
                  <ComposerAttachmentChip
                    key={file.id}
                    file={file}
                    onRemove={() =>
                      onPendingAttachmentsChange?.(pendingAttachments.filter((item) => item.id !== file.id))
                    }
                  />
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        {addressing && onAddressingChange ? (
          <div className="composer-addressing">
            <RecipientHeader
              to={addressing.to}
              cc={addressing.cc}
              bcc={addressing.bcc}
              people={people}
              expanded={addressingExpanded}
              onExpandedChange={setAddressingExpanded}
              onChange={onAddressingChange}
            />
            {onReplyModeChange ? (
              <ReplyModeMenu value={replyMode ?? "replyAll"} onChange={onReplyModeChange} />
            ) : null}
          </div>
        ) : null}
        {hasFormatButtons ? (
          <div className="composer-toolbar-frame">
            <div
              ref={toolbarRef}
              className="composer-toolbar"
              onFocus={(event) => {
                const tool =
                  event.target instanceof Element
                    ? event.target.closest<HTMLElement>("[data-composer-tool]")
                    : null;
                if (!tool || tool.hasAttribute("disabled")) return;
                primeRovingTab(event.currentTarget, "[data-composer-tool]", tool);
              }}
              onKeyDown={(event) => {
                const plainTab =
                  event.key === "Tab" && !event.altKey && !event.metaKey && !event.ctrlKey;
                const menuOpen = document.querySelector(
                  ".composer-color-popover, .composer-size-popover, .composer-hubspot-popover, .send-later-menu",
                );
                if (plainTab && !menuOpen) {
                  if (event.shiftKey) {
                    const trigger = wrapRef.current?.querySelector<HTMLElement>("[data-reply-opener]");
                    const editor = wrapRef.current?.querySelector<HTMLElement>("[data-composer-field='body']");
                    const back = trigger && !trigger.closest("[hidden]") ? trigger : editor;
                    if (back && !back.closest("[hidden]")) {
                      event.preventDefault();
                      back.focus({ preventScroll: true });
                      return;
                    }
                  } else if (focusAfterComposer(event.currentTarget)) {
                    event.preventDefault();
                    return;
                  }
                }
                focusSibling(event, COMPOSER_TOOLBAR_TAB);
              }}
            >
              <div className="composer-toolbar-groups">
                <div className="composer-toolbar-group">
                  {onPendingAttachmentsChange ? (
                    <button
                      className="composer-tool"
                      type="button"
                      data-composer-tool=""
                      title={`Attach file (${formatShortcutLabel(bindings.attachFile)})`}
                      aria-label={`Attach file (${formatShortcutLabel(bindings.attachFile)})`}
                      onClick={() => attachInputRef.current?.click()}
                    >
                      <Paperclip size={15} strokeWidth={1.75} aria-hidden />
                      <span className="composer-tool-hint">
                        <ShortcutKeys binding={bindings.attachFile} />
                      </span>
                    </button>
                  ) : null}
                  {onDraftReply ? (
                    <button
                      className="composer-tool"
                      type="button"
                      data-composer-tool=""
                      title={draftReplyHelp}
                      aria-label={draftReplyHelp || "Draft a reply"}
                      disabled={isDraftingReply || !draftReplyEnabled}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={onDraftReply}
                    >
                      <Sparkles size={15} strokeWidth={1.75} aria-hidden />
                    </button>
                  ) : null}
                  {showHubSpot ? (
                    <ComposerHubSpotMenu draftId={hubspotDraftId} recipientEmails={hubspotEmails} />
                  ) : null}
                  {onScheduleLater ? (
                    <SendLaterMenu
                      disabled={isEmptyHtml(value)}
                      unavailable={scheduleHelp}
                      onSchedule={onScheduleLater}
                    />
                  ) : null}
                </div>
                {editorSettings.showBold || editorSettings.showItalic ? (
                  <>
                    <span className="composer-toolbar-sep" aria-hidden />
                    <div className="composer-toolbar-group">
                      {editorSettings.showBold ? (
                        <button
                          className={formatState.bold ? "composer-tool is-active" : "composer-tool"}
                          type="button"
                          data-composer-tool=""
                          title={`Bold (${formatShortcutLabel(bindings.formatBold)})`}
                          aria-label={`Bold (${formatShortcutLabel(bindings.formatBold)})`}
                          aria-pressed={formatState.bold}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            captureSelection();
                          }}
                          onClick={() => runFormat("bold")}
                        >
                          <Bold size={15} strokeWidth={1.75} aria-hidden />
                          <span className="composer-tool-hint">
                            <ShortcutKeys binding={bindings.formatBold} />
                          </span>
                        </button>
                      ) : null}
                      {editorSettings.showItalic ? (
                        <button
                          className={formatState.italic ? "composer-tool is-active" : "composer-tool"}
                          type="button"
                          data-composer-tool=""
                          title={`Italic (${formatShortcutLabel(bindings.formatItalic)})`}
                          aria-label={`Italic (${formatShortcutLabel(bindings.formatItalic)})`}
                          aria-pressed={formatState.italic}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            captureSelection();
                          }}
                          onClick={() => runFormat("italic")}
                        >
                          <Italic size={15} strokeWidth={1.75} aria-hidden />
                          <span className="composer-tool-hint">
                            <ShortcutKeys binding={bindings.formatItalic} />
                          </span>
                        </button>
                      ) : null}
                    </div>
                  </>
                ) : null}
                {editorSettings.showSize ? (
                  <>
                    <span className="composer-toolbar-sep" aria-hidden />
                    <div className="composer-toolbar-group">
                      <ComposerSizeMenu
                        value={formatState.block}
                        onChange={applyHeading}
                        onMouseDown={captureSelection}
                      />
                    </div>
                  </>
                ) : null}
                <>
                  <span className="composer-toolbar-sep" aria-hidden />
                  <div className="composer-toolbar-group">
                    <ComposerColorMenus
                      color={formatState.color}
                      background={formatState.background}
                      onForeground={setForeground}
                      onBackground={setBackground}
                      onPreset={applyColorPreset}
                      onMouseDown={captureSelection}
                    />
                  </div>
                </>
              </div>
              {reviewKey && accountId ? (
                <div className="composer-review-actions">
                  <button
                    type="button"
                    className={reviewOn ? "composer-review-toggle is-on" : "composer-review-toggle"}
                    aria-pressed={reviewOn}
                    onClick={() => toggleComposerReview(reviewKey, accountId)}
                  >
                    Review Window
                    <ShortcutKeys binding={bindings.toggleReview} />
                  </button>
                  <button type="button" className="composer-send" onClick={() => trySend()}>
                    {reviewOn ? "Send with review" : "Send"}
                    <ShortcutKeys binding={reviewOn ? bindings.sendWithReview : bindings.send} />
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
        {reviewOn && reviewKey && accountId ? (
          <ReviewBar
            accountId={accountId}
            reviewKey={reviewKey}
            recipientEmails={uniquedEmails([
              ...(addressing?.to ?? []),
              ...(addressing?.cc ?? []),
              ...(addressing?.bcc ?? []),
            ])}
            people={people}
          />
        ) : null}

        {discardOpen ? (
          <div
            className="composer-confirm"
            role="alertdialog"
            aria-label="Discard this draft?"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setDiscardOpen(false);
                ref.current?.focus();
                return;
              }
              focusSibling(event, "button");
            }}
          >
            <p>Discard this draft?</p>
            <button
              type="button"
              className="composer-confirm-keep"
              onClick={() => {
                setDiscardOpen(false);
                ref.current?.focus();
              }}
            >
              Keep
            </button>
            <button
              ref={discardRef}
              type="button"
              className="composer-confirm-discard"
              onClick={() => {
                setDiscardOpen(false);
                onDiscard?.();
                if (dock === "reply") {
                  setParked(true);
                  const origin = originRef.current;
                  window.requestAnimationFrame(() => focusComposerOrigin(origin));
                }
              }}
            >
              Discard
              <ShortcutKeys binding={ENTER_BINDING} />
            </button>
          </div>
        ) : null}
        {sending ? <p className="composer-status">Sending…</p> : null}
        {sendFailed && !sending ? (
          <p className="composer-status is-failed">Couldn&apos;t send. The draft is still here.</p>
        ) : null}
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
          }}
        >
          <div className="composer-editor-stack">
          {attachWarn ? (
            <div
              className="composer-prompt composer-attach-warn"
              role="dialog"
              aria-label="No file attached"
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  setAttachWarn(false);
                  ref.current?.focus();
                  return;
                }
                focusSibling(event, "button");
              }}
            >
              <div className="composer-prompt-head">
                <span className="composer-prompt-kicker">Attachment</span>
                <strong>No file attached</strong>
              </div>
              <div className="composer-prompt-well">
                <p>This draft mentions an attachment, but nothing is attached.</p>
              </div>
              <div className="composer-prompt-actions">
                <button
                  type="button"
                  className="composer-prompt-secondary"
                  onClick={() => {
                    setAttachWarn(false);
                    attachInputRef.current?.click();
                  }}
                >
                  Attach a file
                </button>
                <button ref={attachPrimaryRef} type="button" className="composer-prompt-primary" onClick={sendAnyway}>
                  Send anyway
                  <ShortcutKeys binding={ENTER_BINDING} />
                </button>
              </div>
              <p className="composer-prompt-hints">
                <span>
                  <ShortcutKeys binding={ESCAPE_BINDING} />
                  dismiss
                </span>
                <span>
                  <ShortcutKeys binding={ENTER_BINDING} />
                  send anyway
                </span>
              </p>
            </div>
          ) : null}
          {markdownPasteOpen ? (
            <div
              className="composer-prompt markdown-paste-prompt"
              role="dialog"
              aria-label="Parse markdown?"
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  commitMarkdownPaste(false);
                  return;
                }
                if (event.key === "Enter" && event.target === event.currentTarget) {
                  event.preventDefault();
                  commitMarkdownPaste(true);
                  return;
                }
                focusSibling(event, "button");
              }}
            >
              <div className="composer-prompt-head">
                <span className="composer-prompt-kicker">Paste</span>
                <strong>Parse markdown?</strong>
              </div>
              <div className="composer-prompt-well">
                <p>The pasted text looks like markdown.</p>
              </div>
              <div className="composer-prompt-actions">
                <button type="button" className="composer-prompt-secondary" onClick={() => commitMarkdownPaste(false)}>
                  Paste as text
                </button>
                <button
                  ref={markdownPrimaryRef}
                  type="button"
                  className="composer-prompt-primary"
                  onClick={() => commitMarkdownPaste(true)}
                >
                  Parse
                  <ShortcutKeys binding={ENTER_BINDING} />
                </button>
              </div>
              <p className="composer-prompt-hints">
                <span>
                  <ShortcutKeys binding={ESCAPE_BINDING} />
                  paste as text
                </span>
                <span>
                  <ShortcutKeys binding={ENTER_BINDING} />
                  parse
                </span>
              </p>
            </div>
          ) : null}
          {slashOpen ? (
            <div
              ref={slashMenuRef}
              id="slash-menu"
              className="slash-menu"
              role="listbox"
              aria-label={`${slashKicker(slashQueryText)} slash commands`}
              aria-activedescendant={slashActiveId}
            >
              <div className="slash-menu-head">
                <span className="slash-menu-kicker">{slashKicker(slashQueryText)}</span>
              </div>
              <div className="slash-menu-well">
                <div className="slash-menu-list">
                {slashItems.map((item, index) => {
                  const active = index === slashHighlight;
                  const committable = canCommitSlash(item);
                  return (
                    <button
                      key={item.id}
                      id={`slash-item-${item.id}`}
                      ref={active ? slashActiveRef : undefined}
                      type="button"
                      role="option"
                      tabIndex={-1}
                      aria-selected={active}
                      aria-disabled={!committable}
                      className={[
                        "slash-menu-item",
                        active ? "is-active" : "",
                        committable ? "" : "is-pending",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => applySlashItem(item)}
                    >
                      <span className="slash-menu-icon">{slashIcon(item.icon)}</span>
                      <span className="slash-menu-copy">
                        <strong>{item.title}</strong>
                        <em>{item.subtitle}</em>
                      </span>
                    </button>
                  );
                })}
                </div>
              </div>
              <footer className="slash-menu-footer">
                <p className="slash-menu-hints">
                  <span>
                    <ShortcutKeys binding={UP_BINDING} />
                    <ShortcutKeys binding={DOWN_BINDING} />
                    move
                  </span>
                  <span>
                    <ShortcutKeys binding={TAB_BINDING} />
                    cycle
                  </span>
                  <span>
                    <ShortcutKeys binding={ENTER_BINDING} />
                    apply
                  </span>
                  <span>
                    <ShortcutKeys binding={ESCAPE_BINDING} />
                    close
                  </span>
                </p>
              </footer>
            </div>
          ) : null}
          {suggestionPlaceholder ? (
            <span className="composer-ai-ph" key={suggestionPlaceholder} aria-hidden>
              <span className="composer-ai-ph-blur">{suggestionPlaceholder}</span>
              <span className="composer-ai-ph-sharp">{suggestionPlaceholder}</span>
            </span>
          ) : null}
          <div
            ref={ref}
            className="composer-editor"
            data-composer-field="body"
            contentEditable
            spellCheck
            lang="en"
            role="textbox"
            aria-multiline="true"
            aria-expanded={slashOpen}
            aria-controls={slashOpen ? "slash-menu" : undefined}
            aria-activedescendant={slashOpen ? slashActiveId : undefined}
            data-placeholder={suggestionPlaceholder ? "" : shownPlaceholder}
            suppressContentEditableWarning
            onBeforeInput={(e) => {
              const root = ref.current;
              const selection = window.getSelection();
              if (!root || !selection?.rangeCount) return;
              if (!root.contains(selection.getRangeAt(0).commonAncestorContainer)) return;

              const native = e.nativeEvent;
              const inserted = native.data ?? e.data;
              const markdownChar = markdownCharFromBeforeInput(native);
              if (markdownChar && applyMarkdownTrigger(root, markdownChar)) {
                e.preventDefault();
                return;
              }

              if (native.inputType !== "insertText" || inserted == null) return;

              if (isEmptyHtml(root.innerHTML)) {
                root.innerHTML = "";
                placeCaretAtStart(root);
              }

              const range = selection.getRangeAt(0);
              const wanted = typingFormats.current;
              const wantedPaint = typingPaint.current;
              const actual = flagsAtNode(range.startContainer, root);
              const actualPaint = paintAtNode(range.startContainer, root);
              const paintDiffers =
                wantedPaint.plain ||
                wantedPaint.color !== actualPaint.color ||
                wantedPaint.background !== actualPaint.background ||
                wantedPaint.code !== actualPaint.code;
              if (flagsEqual(wanted, actual) && !paintDiffers) return;

              e.preventDefault();
              insertTextWithFlags(root, inserted, wanted, wantedPaint);
              rememberTyping(wanted);
              rememberPaint(wantedPaint);
              emitHtmlChange();
              syncFormatStateNow();
              refreshSlash();
            }}
            onPaste={(e) => {
              if (clipboardHasRichText(e.clipboardData)) return;
              const plain = normalizeMarkdown(e.clipboardData?.getData("text/plain") ?? "");
              if (!plain || !looksLikeMarkdown(plain)) return;
              e.preventDefault();
              captureSelection();
              pendingMarkdown.current = plain;
              setMarkdownPasteOpen(true);
            }}
            onInput={() => {
              const root = ref.current;
              if (root && isEmptyHtml(root.innerHTML)) {
                root.innerHTML = "";
                rememberTyping({ ...emptyInlineFlags });
                rememberPaint({ ...emptyTypingPaint });
                placeCaretAtStart(root);
                emitHtmlChange();
                syncFormatStateNow();
                refreshSlash();
                return;
              }
              emitChange();
            }}
            onFocus={() => {
              applyDefaultBlock();
              syncTypingFromCaret();
              syncFormatState();
            }}
            onKeyUp={(e) => {
              if (matchesAnyShortcut(e, "formatBold", "formatItalic", "formatUnderline")) return;
              syncFormatState();
            }}
            onMouseUp={() => {
              syncTypingFromCaret();
              syncFormatState();
            }}
            onKeyDown={(e) => {
              if (markdownPasteOpen) {
                if (e.key === "Enter" || e.key === "Tab") {
                  e.preventDefault();
                  commitMarkdownPaste(true);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  commitMarkdownPaste(false);
                  return;
                }
              }
              if (attachWarn && e.key === "Escape" && !e.metaKey && !e.ctrlKey && !e.altKey) {
                e.preventDefault();
                setAttachWarn(false);
                return;
              }
              if (eventMatchesShortcut(e, "moveLineUp") || eventMatchesShortcut(e, "moveLineDown")) {
                e.preventDefault();
                const root = ref.current;
                if (root && moveComposerLines(root, eventMatchesShortcut(e, "moveLineUp") ? -1 : 1)) emitChange();
                return;
              }
              if (
                e.key === "Escape" &&
                !e.metaKey &&
                !e.ctrlKey &&
                !e.altKey &&
                !e.shiftKey
              ) {
                if (
                  document.querySelector(
                    ".composer-color-popover, .composer-size-popover, .composer-hubspot-popover, .slash-menu, .recipient-typeahead, .send-later-menu, .reply-mode-popover, .composer-confirm",
                  )
                ) {
                  return;
                }
                e.preventDefault();
                requestComposerCommand("minimize");
                return;
              }
              const markdownKey = markdownCharFromKey(e.key, {
                meta: e.metaKey,
                ctrl: e.ctrlKey,
                alt: e.altKey,
              });
              if (markdownKey && !e.nativeEvent.isComposing) {
                const editor = ref.current;
                if (editor && applyMarkdownTrigger(editor, markdownKey)) {
                  e.preventDefault();
                  return;
                }
              }
              if (
                eventMatchesShortcut(e, "acceptSuggestion") &&
                !slashOpen &&
                !markdownPasteOpen &&
                !attachWarn &&
                suggestionReady &&
                onAcceptSuggestion
              ) {
                e.preventDefault();
                acceptedSuggestion.current = true;
                onAcceptSuggestion();
                return;
              }
              if (
                e.key === "Tab" &&
                !e.altKey &&
                !e.metaKey &&
                !e.ctrlKey &&
                !slashOpen &&
                !markdownPasteOpen &&
                !attachWarn
              ) {
                const moved = e.shiftKey
                  ? focusComposerField(e.currentTarget, -1)
                  : focusReplyMode(e.currentTarget) || focusComposerToolbar(e.currentTarget);
                if (moved) {
                  e.preventDefault();
                  return;
                }
              }
              if (
                eventMatchesShortcut(e, "formatBold") ||
                eventMatchesShortcut(e, "formatItalic") ||
                eventMatchesShortcut(e, "formatUnderline")
              ) {
                if (e.repeat) return;
                e.preventDefault();
                const kind = eventMatchesShortcut(e, "formatBold")
                  ? "bold"
                  : eventMatchesShortcut(e, "formatItalic")
                    ? "italic"
                    : "underline";
                applyInlineKind(kind);
                return;
              }
              if (eventMatchesShortcut(e, "scheduleSend")) {
                e.preventDefault();
                return;
              }
              if (eventMatchesShortcut(e, "send") || eventMatchesShortcut(e, "sendAlternate")) {
                e.preventDefault();
                trySend();
                return;
              }
              if (eventMatchesShortcut(e, "attachFile")) {
                e.preventDefault();
                attachInputRef.current?.click();
                return;
              }
              if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.altKey) {
                return;
              }
              if (eventMatchesShortcut(e, "newLine")) {
                e.preventDefault();
                ref.current?.focus();
                document.execCommand("insertLineBreak");
                emitChange();
              }
            }}
          />
          </div>
        </form>
        {showsMergeTagBar ? (
          <div className="slash-merge-bar">
            {SNIPPET_INSERT_TOKENS.map((item) => (
              <button
                key={item.token}
                className="slash-merge-chip"
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  captureSelection();
                }}
                onClick={() => insertMergeTag(item.token)}
              >
                {item.label}
              </button>
            ))}
          </div>
        ) : null}
        </div>
      </div>
    </div>
  );
}

function readFileAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
