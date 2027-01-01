import { memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createCoalescedCall, type CoalescedCall } from "../coalesce";
import { registerComposerFlush } from "../composerFlush";
import { createPortal } from "react-dom";
import {
  AlignLeft,
  Bold,
  Italic,
  Strikethrough,
  Underline,
  Minus,
  Maximize2,
  Minimize2,
  Mic,
  Paperclip,
  Plus,
  Quote,
  ArrowUp,
  Tag,
  User,
  Users,
} from "lucide-react";
import { AppleIntelligenceIcon } from "./AppleIntelligenceIcon";
import { AiSetupPrompt } from "./AiSetupPrompt";
import { aiSetupPreviewStep } from "../aiSetupPreview";
import { useComposerDictation } from "../composerDictation";
import { track } from "../analytics";
import { dictationEnterShouldSend } from "../dictationAudio";
import { stripDictationHtml, unwrapDictationSpans } from "../dictationInline";
import { DictationOverlay } from "./DictationWave";
import { Avatar } from "./Avatar";
import { ComposerAttachmentChip } from "./AttachmentViews";
import { ComposerColorMenus } from "./ComposerColorMenus";
import { ComposerLinkMenu } from "./ComposerLinkMenu";
import { ContextMenu, MenuItem } from "./ContextMenu";
import { ReplyModeMenu } from "./ReplyModeMenu";
import { FromPicker, useSendAsIdentities } from "./FromPicker";
import { composerHasToRecipient, composerSendBlockReason, attachmentsExceedGmailLimit } from "../sendFixes";
import { commitPendingRecipients } from "../recipientCommit";
import { draftSavePhase, subscribeDraftSave } from "../draftSaveStatus";
import { SEND_HANDOFF_MS, SEND_QUEUE_SPIN_MS } from "../sendMotion";
import { applyComposerLink, selectionLinkDraft } from "../composerLink";
import { driveFileIdFromUrl, driveReaders } from "../driveDrop";
import { givenNameFrom } from "../person";
import { DriveLinkAccess } from "./DriveLinkAccess";
import { DriveMark } from "./DriveMark";
import { driveSharesForSend, pickedDriveFileIds, pickedDriveLinkHtml } from "../drivePicker";
import type { DriveReader, DriveShareRole } from "../driveFolderAsk";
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
import { moveFocusedComposerLine } from "../editorKeys";
import { adjustComposerLists, continueComposerList } from "../composerLists";
import { applySelectionWrap, selectionWrapFromBeforeInput, selectionWrapFromKey } from "../composerSurround";
import { createComposerHistory } from "../composerHistory";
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
  type ComposerCommand,
} from "../composerCommands";
import { getAppPrefs, useAppPrefs } from "../appPrefs";
import { appleIntelligenceFeatureEnabled } from "../appleIntelligencePrefs";
import type { ModifiedSendFollowUp } from "../modifiedSend";
import {
  COMPOSER_TOOLBAR_TAB,
  focusAfterComposer,
  focusComposerField,
  focusComposerTo,
  focusComposerToolbar,
  focusReplyMode,
} from "../composerFields";
import { clearComposerSendFailure, composerSendFailed, subscribeComposerSendFailure } from "../composerNotice";
import { previewFromHTML } from "../replyDraft";
import { replyPlaceholderText } from "../replyPlaceholder";
import {
  applyBackground,
  applyBlockTag,
  clearActivePaint,
  clearTypingFormatting,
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
  editorCanSend,
  editorHasContent,
  editorPlainText,
  replySuggestionFits,
  getEditorSettings,
  subscribeEditorSettings,
  type HeadingTag,
} from "../editorSettings";
import { clipboardOffersFile, filesFromClipboard, isPlainPaste, pastedImageTag, plainToHtml, sanitizePastedHtml } from "../composerPaste";
import {
  composerEditorCap,
  containComposerImage,
  editorImageLimit,
  rangeKeepsComposerImage,
  watchComposerImageFit,
} from "../composerImageResize";
import { ComposerImageFrame } from "./ComposerImageFrame";
import { pushActionToast } from "../actionToast";
import { attachmentsFromLocalFiles, GMAIL_ATTACHMENT_LIMIT, readFileAsDataURL } from "../localFileDrop";
import { CHATGPT_USAGE_URL, desktopAPI } from "../desktopApi";
import {
  eventMatchesShortcut,
  getBindings,
  isRecordingShortcut,
  matchesAnyShortcut,
  type ShortcutId,
} from "../shortcuts";
import {
  addressBookWithMention,
  ccAfterMentionEdit,
  mentionChipHtml,
  mentionChoices,
  mentionQueryAtCaret,
  removeMentionBesideCaret,
} from "../mentions";
import { allowReplyFieldFocus, replyFocusShouldStick, shouldFocusReplyOnButtonClick } from "../replyFocus";
import { beginOverlayGesture, overlayPointerHeld } from "../recipientGesture";
import { hubspotAddressConfigured, refreshHubSpotApi, useHubSpot } from "../hubspotStore";
import { refreshGoHighLevelStatus, setGoHighLevelLogOnSend, useGoHighLevel } from "../gohighlevelStore";
import gohighlevelIcon from "../assets/gohighlevel.svg";
import { isUiPreviewEnv } from "../uiPreview";
import { SendLaterMenu } from "./SendLaterMenu";
import { ReviewMenu } from "./ReviewBar";
import {
  composerReview,
  reviewReady,
  setComposerReview,
  toggleComposerReview,
  useReviewWindow,
} from "../reviewWindow";
import { ComposerHubSpotMenu, DrivePickerModal } from "./lazyViews";
import { ComposerSizeMenu, focusRing, focusSibling, primeRovingTab } from "./ComposerSizeMenu";
import { shouldWarnForgottenAttachment } from "../emailExtract";
import {
  RecipientHeader,
  uniquedEmails,
  type AddressBook,
  type ReplyMode,
} from "./RecipientEditor";

const maxComposerHeight = 160;
const expandedComposerMin = 280;
const composerRestHeight = 52;

type FormatState = {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikethrough: boolean;
  block: HeadingTag;
  color: string | null;
  background: string | null;
  code: boolean;
};

const defaultFormatState: FormatState = {
  bold: false,
  italic: false,
  underline: false,
  strikethrough: false,
  block: "p",
  color: null,
  background: null,
  code: false,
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

function readFormatState(root: HTMLElement, typing: InlineFlags, paint: TypingPaint, pinned: boolean): FormatState {
  const selection = window.getSelection();
  const fromTyping = (): FormatState => ({
    ...defaultFormatState,
    ...typing,
    color: paint.color,
    background: paint.background,
    code: paint.code,
  });
  if (!selection?.rangeCount) return fromTyping();

  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return fromTyping();

  const inline = range.collapsed ? (pinned ? typing : flagsAtNode(range.startContainer, root)) : flagsForSelection(root, range);
  const shown = range.collapsed || pinned ? paint : paintAtNode(range.startContainer, root);
  return {
    ...inline,
    block: blockTagAtSelection(root),
    color: shown.color,
    background: shown.background,
    code: shown.code,
  };
}

function useEditorSettings() {
  return useSyncExternalStore(subscribeEditorSettings, getEditorSettings, getEditorSettings);
}

function useSlashSnippets() {
  return useSyncExternalStore(subscribeSlashSnippets, getSlashSnippets, getSlashSnippets);
}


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
      return <AppleIntelligenceIcon size={props.size} />;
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
  return !editorHasContent(html);
}

function hasRecipient(addressing: AddressBook | undefined, pendingTo = "") {
  return composerHasToRecipient(addressing, pendingTo);
}

function insertHtmlInEditor(root: HTMLElement, html: string) {
  root.focus();
  const selection = window.getSelection();
  let range: Range | null = null;
  if (selection?.rangeCount && root.contains(selection.getRangeAt(0).commonAncestorContainer)) {
    range = selection.getRangeAt(0);
  } else {
    range = document.createRange();
    range.selectNodeContents(root);
    range.collapse(false);
    selection?.removeAllRanges();
    selection?.addRange(range);
  }
  if (!document.execCommand("insertHTML", false, html)) insertHtmlAtRange(root, range, html);
}

function normalizeHtml(html: string) {
  // Live dictation renders as decorated spans in the editor; drafts and
  // sent mail carry the plain text only.
  const stripped = stripDictationHtml(html);
  const trimmed = stripped.trim();
  if (trimmed === "<br>") return "";
  // Whitespace the user typed (leading blank lines/spaces before any text)
  // is content: what was typed is what arrives. Only a truly empty editor
  // normalizes to "".
  if (!trimmed && !hasOnlyTypedWhitespace(stripped)) return "";
  return stripped;
}

/** Editor HTML that is nothing but typed whitespace: breaks/spaces, no markup. */
function hasOnlyTypedWhitespace(html: string): boolean {
  return html.length > 0 && /^(\s|&nbsp;)+$/.test(html);
}

/** Headings, quotes, and code keep the browser's Enter so a new block can start. Lists are handled first. */
function caretKeepsBrowserBreak(root: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return false;
  let node: Node | null = selection.getRangeAt(0).startContainer;
  while (node && node !== root) {
    if (node instanceof HTMLElement) {
      const tag = node.tagName;
      if (tag === "PRE" || tag === "BLOCKQUOTE" || /^H[1-6]$/.test(tag)) return true;
    }
    node = node.parentNode;
  }
  return false;
}

/** Scroll the draft so the caret stays inside the editor. A collapsed line has no caret rect, so a probe measures it. */
function revealCaretInEditor(root: HTMLElement) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer)) return;

  const marker = document.createElement("span");
  marker.setAttribute("data-z8l-caret", "");
  marker.textContent = "\u200b";
  marker.style.cssText = "display:inline-block;width:0;height:1em;overflow:hidden;line-height:1;padding:0;margin:0;border:0;";
  const probe = range.cloneRange();
  probe.collapse(true);
  probe.insertNode(marker);
  const rect = marker.getBoundingClientRect();
  const box = root.getBoundingClientRect();
  const pad = 8;
  let next = root.scrollTop;
  if (rect.height > 0 || rect.width > 0) {
    if (rect.bottom > box.bottom - pad) next += rect.bottom - (box.bottom - pad);
    else if (rect.top < box.top + pad) next -= box.top + pad - rect.top;
  }
  const after = document.createRange();
  after.setStartAfter(marker);
  after.collapse(true);
  marker.remove();
  selection.removeAllRanges();
  selection.addRange(after);
  if (next < 0) next = 0;
  if (Math.abs(next - root.scrollTop) > 0.5) root.scrollTop = next;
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

export function scheduleHelpFor(state: { google: unknown; scheduleConfigured: boolean }): string | null {
  if (!state.google) return "Sign in with Google to schedule a send.";
  if (!state.scheduleConfigured) {
    return import.meta.env.DEV
      ? "Add the Supabase URL and anon key to desktop/.env, then restart."
      : "Send later is unavailable in this build.";
  }
  return null;
}

export const Composer = memo(ComposerView);
function ComposerView({
  placeholder,
  value,
  onChange,
  onSend,
  sendWithoutBody = false,
  onScheduleLater,
  scheduleHelp = null,
  onDraftReply,
  isDraftingReply = false,
  draftReplyEnabled = false,
  aiNeedsSetup = false,
  aiNeedsSignIn = false,
  usingChatGptPlan = false,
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
  onForward,
  focusRecipients = false,
  focusBody = false,
  sessionKey,
  addressMotion = null,
  hubspotDraftId = "compose",
  reviewKey,
  accountId,
  onSendReviewed,
  dock = "reply",
  canDiscard = false,
  onDiscard,
  onMinimize,
  noticeKey,
  pendingTo: pendingToProp = "",
  scheduling = false,
  queueing = false,
  draftSaveKey,
  liveTypingControl,
}: {
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  onSend: (followUp?: ModifiedSendFollowUp) => void;
  /** A forward can go out with only the original messages and no new note. */
  sendWithoutBody?: boolean;
  onScheduleLater?: (sendAt: string) => void;
  scheduleHelp?: string | null;
  onDraftReply?: () => void;
  isDraftingReply?: boolean;
  draftReplyEnabled?: boolean;
  draftReplyHelp?: string;
  aiNeedsSetup?: boolean;
  aiNeedsSignIn?: boolean;
  usingChatGptPlan?: boolean;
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
  onForward?: (scope: "latest" | "thread") => void;
  /** Open the To field and put the caret there. Used when a forward starts. */
  focusRecipients?: boolean;
  /** Put the caret in the message field. Used when a forward thread is reopened. */
  focusBody?: boolean;
  /** Changing this clears menus and the undo stack without remounting the editor. */
  sessionKey?: string;
  /** Plays the recipient line in or out with the forward thread. */
  addressMotion?: "forward" | "back" | null;
  hubspotDraftId?: string;
  reviewKey?: string;
  accountId?: string;
  onSendReviewed?: () => void;
  /** Reply parks in place. New message closes the surface and keeps the draft. */
  dock?: "reply" | "new";
  canDiscard?: boolean;
  onDiscard?: () => void;
  onMinimize?: () => void;
  noticeKey?: string;
  pendingTo?: string;
  scheduling?: boolean;
  /** True while the send is being written to the durable queue. */
  queueing?: boolean;
  /** Draft-sync key for the screen-reader-only save-failure announcement. */
  draftSaveKey?: string;
  /** Live-typing state for this thread; click pauses/resumes this thread. */
  liveTypingControl?: {
    state: "waiting" | "ready" | "streaming" | "paused";
    /** Tooltip with ready counts, built by the thread. */
    label: string;
    onToggle: () => void;
  } | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const pointerFocus = useRef(false);
  const listKeyHandled = useRef(false);
  const tabFocus = useRef(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.key === "Tab") tabFocus.current = true;
    };
    const up = (event: KeyboardEvent) => {
      if (event.key === "Tab") tabFocus.current = false;
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
    };
  }, []);
  const discardRef = useRef<HTMLButtonElement>(null);
  const originRef = useRef<HTMLElement | null>(null);
  const slashMenuRef = useRef<HTMLDivElement>(null);
  const slashActiveRef = useRef<HTMLButtonElement>(null);
  const slashDismissedQuery = useRef<string | null>(null);
  const mentionMenuRef = useRef<HTMLDivElement>(null);
  const mentionActiveRef = useRef<HTMLButtonElement>(null);
  const mentionDismissedQuery = useRef<string | null>(null);
  const mentionAnchor = useRef<{ start: number; end: number } | null>(null);
  const mentionPicked = useRef(false);
  const attachInputRef = useRef<HTMLInputElement>(null);
  const attachPrimaryRef = useRef<HTMLButtonElement>(null);
  const markdownPrimaryRef = useRef<HTMLButtonElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const savedSelection = useRef<Range | null>(null);
  const linkRange = useRef<Range | null>(null);
  const [linkMenu, setLinkMenu] = useState<{ x: number; y: number; fileId: string | null } | null>(null);
  const [drivePickerOpen, setDrivePickerOpen] = useState(false);
  /** Null while checking. False hides the Drive tool (web preview, no Google config). */
  const [drivePickerAvailable, setDrivePickerAvailable] = useState<boolean | null>(null);
  const [driveSharing, setDriveSharing] = useState(false);
  const driveShareInFlight = useRef(false);
  /** Roles chosen in the picker, by file then email. New To/Cc default to Can view. */
  const driveRolesRef = useRef<Record<string, Record<string, DriveShareRole>>>({});
  const addressingRef = useRef(addressing);
  addressingRef.current = addressing;
  const pendingAttachmentsRef = useRef(pendingAttachments);
  pendingAttachmentsRef.current = pendingAttachments;
  const [accessMenu, setAccessMenu] = useState<{ x: number; y: number; fileId: string } | null>(null);
  const [linkEditToken, setLinkEditToken] = useState(0);
  const syncRaf = useRef<number | undefined>(undefined);
  const typingFormats = useRef<InlineFlags>({ ...emptyInlineFlags });
  const typingPaint = useRef<TypingPaint>({ ...emptyTypingPaint });
  const typingAnchor = useRef<{ node: Node; offset: number } | null>(null);
  const stylePinned = useRef(false);
  /** Color and highlight stay on new characters until Default, a none swatch, or ⌘\. */
  const paintLocked = useRef(false);
  const editorSettings = useEditorSettings();
  const prefs = useAppPrefs();
  const mentionDropCc = prefs.mentionDropCc;
  const replySuggestionsEnabled = appleIntelligenceFeatureEnabled(
    prefs.appleIntelligence,
    "replySuggestions",
  );
  const snippets = useSlashSnippets();
  const hubspot = useHubSpot();
  const gohighlevel = useGoHighLevel();
  const showGoHighLevel = gohighlevel.configured;
  const showHubSpot = hubspotAddressConfigured(hubspot.bccAddress) || hubspot.apiConfigured;
  const hubspotEmails = uniquedEmails([
    ...(addressing?.to ?? []),
    ...(addressing?.cc ?? []),
    ...(replyToEmails ?? []),
  ]);
  const lastValue = useRef<string | null>(null);
  const pendingEmitRef = useRef<CoalescedCall | null>(null);
  const history = useRef(createComposerHistory());
  const acceptedSuggestion = useRef(false);
  const lineScroll = useRef<number | null>(null);
  const lineScrollFrame = useRef(0);
  const [formatState, setFormatState] = useState<FormatState>(defaultFormatState);
  // iOS-style Aa toggle: formatting fades in only when asked for (default off,
  // like the iOS composer). Keyboard format shortcuts work either way.
  const [formatOn, setFormatOn] = useState(false);
  const [slashQueryText, setSlashQueryText] = useState<string | null>(null);
  const [slashHighlight, setSlashHighlight] = useState(0);
  const [mentionQueryText, setMentionQueryText] = useState<string | null>(null);
  const [mentionHighlight, setMentionHighlight] = useState(0);
  const [mentionTip, setMentionTip] = useState<{ email: string; x: number; y: number } | null>(null);
  const [addressingExpanded, setAddressingExpanded] = useState(focusRecipients);
  useLayoutEffect(() => {
    if (!focusRecipients) return;
    const focusTo = () => {
      const input = wrapRef.current?.querySelector<HTMLInputElement>("[data-recipient-key='to']");
      if (!input || document.activeElement === input) return;
      input.focus({ preventScroll: true });
    };
    focusTo();
    const frame = window.requestAnimationFrame(focusTo);
    const again = window.setTimeout(focusTo, 50);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(again);
    };
  }, [focusRecipients]);
  useLayoutEffect(() => {
    if (!focusBody || focusRecipients) return;
    const focusEditor = () => {
      const editor = ref.current;
      if (!editor || document.activeElement === editor) return;
      allowReplyFieldFocus();
      editor.focus({ preventScroll: true });
    };
    focusEditor();
    const frame = window.requestAnimationFrame(focusEditor);
    const again = window.setTimeout(focusEditor, 50);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(again);
    };
  }, [focusBody, focusRecipients]);
  const [parked, setParked] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const expandAnim = useRef(false);
  const sendFailed = useSyncExternalStore(
    subscribeComposerSendFailure,
    () => (noticeKey ? composerSendFailed(noticeKey) : false),
    () => false,
  );
  const draftPhase = useSyncExternalStore(
    subscribeDraftSave,
    () => (draftSaveKey ? draftSavePhase(draftSaveKey) : "idle"),
    () => "idle" as const,
  );
  const [queueSpin, setQueueSpin] = useState(false);
  const [handoffHtml, setHandoffHtml] = useState<string | null>(null);
  const [draftLanded, setDraftLanded] = useState(false);
  const handoffSource = useRef<string | null>(null);
  const wasDrafting = useRef(isDraftingReply);
  const wasQueueing = useRef(queueing);
  const [markdownPasteOpen, setMarkdownPasteOpen] = useState(false);
  const [sizedImage, setSizedImage] = useState<HTMLImageElement | null>(null);
  const imageResize = useRef(false);
  const imagePick = useRef(0);
  const sizingComposer = useRef(false);
  const pendingMarkdown = useRef<string | null>(null);
  const [attachWarn, setAttachWarn] = useState(false);
  const attachOverride = useRef(false);
  const [session, setSession] = useState(sessionKey);
  if (sessionKey !== undefined && session !== sessionKey) {
    setSession(sessionKey);
    setFormatState(defaultFormatState);
    setSlashQueryText(null);
    setSlashHighlight(0);
    setMentionQueryText(null);
    setMentionHighlight(0);
    setMentionTip(null);
    setAddressingExpanded(focusRecipients);
    setParked(false);
    setDiscardOpen(false);
    setExpanded(false);
    setMarkdownPasteOpen(false);
    setSizedImage(null);
    setAttachWarn(false);
    setDrivePickerOpen(false);
    driveRolesRef.current = {};
    // Selection and typing-format state belong to the previous thread's
    // editor session; carrying them over paints the new draft with the old
    // caret range and formats.
    savedSelection.current = null;
    linkRange.current = null;
    mentionAnchor.current = null;
    typingFormats.current = { ...emptyInlineFlags };
    typingPaint.current = { ...emptyTypingPaint };
    typingAnchor.current = null;
    stylePinned.current = false;
    paintLocked.current = false;
    const selection = window.getSelection();
    if (selection?.rangeCount && ref.current?.contains(selection.getRangeAt(0).commonAncestorContainer)) {
      selection.removeAllRanges();
    }
    history.current = createComposerHistory();
    // A pending coalesced edit belonged to the previous session's draft.
    pendingEmitRef.current?.cancel();
    lastValue.current = null;
    acceptedSuggestion.current = false;
  }

  const attachmentCount = pendingAttachments.length;
  const seenAttachmentCount = useRef(attachmentCount);
  useEffect(() => {
    if (attachmentCount > seenAttachmentCount.current) setParked(false);
    seenAttachmentCount.current = attachmentCount;
  }, [attachmentCount]);

  useEffect(() => {
    refreshHubSpotApi();
    void refreshGoHighLevelStatus();
  }, []);

  const canAttachFiles = Boolean(onPendingAttachmentsChange);
  useEffect(() => {
    if (!canAttachFiles) {
      setDrivePickerAvailable(false);
      return;
    }
    const api = desktopAPI();
    if (!api?.drivePickerStatus || !api.driveListItems) {
      setDrivePickerAvailable(false);
      return;
    }
    let cancel = false;
    void api.drivePickerStatus().then(
      (status) => {
        if (!cancel) setDrivePickerAvailable(status.configured);
      },
      () => {
        if (!cancel) setDrivePickerAvailable(false);
      },
    );
    return () => {
      cancel = true;
    };
  }, [canAttachFiles, accountId]);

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
    return readFormatState(root, typingFormats.current, typingPaint.current, stylePinned.current);
  };

  const rememberPaint = (paint: TypingPaint, lock = false) => {
    typingPaint.current = paint;
    if (lock) paintLocked.current = true;
    stylePinned.current = true;
    const selection = window.getSelection();
    if (selection?.rangeCount) typingAnchor.current = caretAnchor(selection.getRangeAt(0));
  };

  const rememberTyping = (flags: InlineFlags) => {
    typingFormats.current = flags;
    stylePinned.current = true;
    const selection = window.getSelection();
    if (selection?.rangeCount) {
      typingAnchor.current = caretAnchor(selection.getRangeAt(0));
    }
  };

  const releasePinnedStyle = () => {
    if (!stylePinned.current) return false;
    const root = ref.current;
    const selection = window.getSelection();
    if (!root || !selection?.rangeCount) {
      stylePinned.current = false;
      return true;
    }
    const range = selection.getRangeAt(0);
    if (root.contains(range.commonAncestorContainer) && sameCaretAnchor(range, typingAnchor.current)) return false;
    stylePinned.current = false;
    return true;
  };

  const syncTypingFromCaret = () => {
    if (stylePinned.current) return;
    const root = ref.current;
    const selection = window.getSelection();
    if (!root || !selection?.rangeCount) return;

    const range = selection.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return;

    if (sameCaretAnchor(range, typingAnchor.current)) return;

    typingFormats.current = range.collapsed
      ? flagsAtNode(range.startContainer, root)
      : flagsForSelection(root, range);
    if (!paintLocked.current) {
      typingPaint.current = range.collapsed
        ? { ...paintAtNode(range.startContainer, root), plain: false }
        : paintAtNode(range.startContainer, root);
    }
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
    refreshMention();
  };

  const applyMarkdownTrigger = (root: HTMLElement, ch: string): boolean => {
    if (!tryMarkdownTyping(root, ch)) return false;
    const sel = window.getSelection();
    if (sel?.rangeCount) {
      rememberTyping(flagsAtNode(sel.getRangeAt(0).startContainer, root));
      if (!paintLocked.current) {
        rememberPaint({ ...paintAtNode(sel.getRangeAt(0).startContainer, root), plain: false });
      }
    }
    emitHtmlChange();
    syncFormatStateNow();
    refreshSlash();
    refreshMention();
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

  // Typing serializes the editor and writes the local draft on every keystroke,
  // so a crash keeps the latest text. Resize still waits for the next frame.
  // send/schedule/blur/discard/minimize/pagehide still flush any pending emit.
  const lastEmittedHasContent = useRef(editorHasContent(value));
  const emitHtmlChangeRef = useRef<() => void>(() => {});
  if (!pendingEmitRef.current) {
    pendingEmitRef.current = createCoalescedCall(() => emitHtmlChangeRef.current(), {
      delayMs: 100,
      maxWaitMs: 500,
    });
  }
  const flushPendingEmit = (): string => {
    pendingEmitRef.current?.flush();
    // Flush reads the DOM, not the last emitted value: structured edits,
    // dictation, and paste can leave the editor ahead of the coalesced
    // emit, and send/schedule must ship what is on screen.
    const el = ref.current;
    if (el) {
      const html = normalizeHtml(el.innerHTML);
      if (html !== (lastValue.current ?? value)) {
        lastValue.current = html;
        lastEmittedHasContent.current = editorHasContent(html);
        onChange(html);
      }
      return html;
    }
    return lastValue.current ?? value;
  };
  const flushPendingEmitRef = useRef(flushPendingEmit);
  flushPendingEmitRef.current = flushPendingEmit;
  useEffect(() => {
    const entry = {
      flush: () => flushPendingEmitRef.current(),
      cancel: () => pendingEmitRef.current?.cancel(),
    };
    const unregister = registerComposerFlush(entry);
    const onPageHide = () => entry.flush();
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      unregister();
      entry.flush();
    };
  }, []);

  const emitHtmlChange = () => {
    pendingEmitRef.current?.cancel();
    const el = ref.current;
    if (!el) return;
    if (noticeKey) clearComposerSendFailure(noticeKey);
    const html = normalizeHtml(el.innerHTML);
    const previous = lastValue.current;
    lastValue.current = html;
    lastEmittedHasContent.current = editorHasContent(html);
    onChange(html);
    if (mentionDropCc && addressing && onAddressingChange && previous != null) {
      const next = ccAfterMentionEdit(addressing, previous, html);
      if (next !== addressing) onAddressingChange(next);
    }
    resize();
  };
  emitHtmlChangeRef.current = emitHtmlChange;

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

  const clearTypingStyle = () => {
    const root = ref.current;
    if (!root) return;
    const selection = window.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    const inEditor = Boolean(range && root.contains(range.commonAncestorContainer));
    if (inEditor && range && !range.collapsed) clearActivePaint(root);
    else if (inEditor) clearTypingFormatting(root);
    typingFormats.current = { ...emptyInlineFlags };
    rememberPaint({ ...emptyTypingPaint }, true);
    emitHtmlChange();
    syncFormatStateNow();
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const clearsTyping = eventMatchesShortcut(event, "focusSidebar");
      if (event.repeat || !clearsTyping) return;
      const root = ref.current;
      const target = event.target;
      if (!root || !(target instanceof Node) || !root.contains(target)) return;
      event.preventDefault();
      event.stopPropagation();
      clearTypingStyle();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const resize = (animate = false, instant = false) => {
    const el = ref.current;
    if (!el || sizingComposer.current) return;
    if (instant) el.style.transition = "none";
    let contained = false;
    for (const node of el.querySelectorAll("img")) {
      if (!(node instanceof HTMLImageElement)) continue;
      const limit = editorImageLimit(el, node, {
        expanded,
        collapsed: maxComposerHeight,
        expandedMin: expandedComposerMin,
        expandedMax: 640,
      });
      if (containComposerImage(node, limit.maxWidth, limit.maxHeight)) contained = true;
    }
    const publishContained = () => {
      if (!contained) return;
      sizingComposer.current = true;
      emitHtmlChange();
      sizingComposer.current = false;
    };
    if (el.closest(".compose-new")) {
      const scrollTop = el.scrollTop;
      el.style.height = "";
      el.style.maxHeight = "";
      el.style.overflowY = "auto";
      if (el.scrollTop !== scrollTop) el.scrollTop = scrollTop;
      publishContained();
      return;
    }
    const from = el.getBoundingClientRect().height;
    const threadHeight = el.closest(".thread-pane, .thread-workspace")?.clientHeight ?? window.innerHeight;
    const cap = composerEditorCap({
      expanded,
      hasImage: Boolean(el.querySelector("img")),
      threadHeight,
      collapsed: maxComposerHeight,
      expandedMin: expandedComposerMin,
      expandedMax: 640,
    });
    const scrollTop = el.scrollTop;
    // A capped draft already reports its full height through scrollHeight.
    // Setting height to auto here resets scrollTop to 0.
    const scrolling = el.scrollHeight > el.clientHeight + 1;
    let natural: number;
    if (scrolling) {
      natural = Math.max(el.scrollHeight, composerRestHeight);
    } else {
      el.style.transition = "none";
      el.style.maxHeight = "none";
      el.style.overflowY = "hidden";
      el.style.height = "auto";
      natural = Math.max(el.scrollHeight, composerRestHeight);
    }
    const next = expanded ? cap : Math.min(natural, cap);
    const overflowY = natural > next + 1 ? "overlay" : "hidden";
    if (!contained && scrolling && Math.abs(from - next) <= 0.5 && el.style.overflowY === overflowY) {
      if (Math.abs(el.scrollTop - scrollTop) > 1) el.scrollTop = scrollTop;
      if (!instant) el.style.transition = "";
      return;
    }
    if (scrolling) {
      el.style.transition = "none";
      el.style.maxHeight = "none";
    } else {
      el.style.height = `${from}px`;
    }
    if (animate && Math.abs(from - next) > 0.5) {
      void el.offsetHeight;
      el.style.transition = "";
    }
    el.style.height = `${next}px`;
    el.style.overflowY = overflowY;
    if (Math.abs(el.scrollTop - scrollTop) > 1) el.scrollTop = scrollTop;
    if (!animate && !instant) {
      void el.offsetHeight;
      el.style.transition = "";
    }
    publishContained();
  };

  const restoreLineScroll = () => {
    const el = ref.current;
    if (!el || lineScroll.current == null) return;
    revealCaretInEditor(el);
  };

  const finishLineScroll = () => {
    restoreLineScroll();
    window.cancelAnimationFrame(lineScrollFrame.current);
    lineScrollFrame.current = window.requestAnimationFrame(() => {
      restoreLineScroll();
      lineScroll.current = null;
    });
  };

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Re-attach on session switch: the switch replaces the history object,
    // and a history that was never attached to the editor records nothing,
    // so undo silently died after switching threads.
    history.current.attach(el);
    history.current.reset(el);
    return () => {
      history.current.detach();
      window.cancelAnimationFrame(lineScrollFrame.current);
    };
  }, [session]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (value !== lastValue.current && el.innerHTML !== value) {
      pendingEmitRef.current?.cancel();
      el.innerHTML = value || "";
      lastValue.current = value;
      lastEmittedHasContent.current = editorHasContent(value);
      history.current.reset(el);
    }
    if (acceptedSuggestion.current) {
      acceptedSuggestion.current = false;
      allowReplyFieldFocus();
      el.focus();
      placeCaretAtEnd(el);
    }
    resize(expandAnim.current);
    expandAnim.current = false;
  }, [value, expanded]);

  useEffect(() => {
    const sync = () => {
      const root = ref.current;
      const selection = window.getSelection();
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
      if (root && range && root.contains(range.commonAncestorContainer) && !range.collapsed) {
        stylePinned.current = false;
      }
      if (stylePinned.current) {
        syncFormatState();
        return;
      }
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
      if (overlayPointerHeld()) return;
      const root = ref.current;
      if (!root) return;
      const selection = window.getSelection();
      if (!selection?.rangeCount) return;
      if (!root.contains(selection.getRangeAt(0).commonAncestorContainer)) return;
      if (slashEnabled) {
        const found = slashQueryAtCaret(root);
        setSlashQueryText(found?.query ?? null);
      }
      const mention = mentionQueryAtCaret(root);
      mentionAnchor.current = mention ? { start: mention.start, end: mention.end } : null;
      setMentionQueryText(mention?.query ?? null);
    };
    document.addEventListener("selectionchange", onSel);
    return () => document.removeEventListener("selectionchange", onSel);
  }, [slashEnabled]);

  const emitChange = () => {
    emitHtmlChange();
    syncFormatState();
    refreshSlash();
    refreshMention();
  };

  // Resize reads layout (scrollHeight / bounding rect). Coalesce it to one
  // pre-paint pass per frame instead of forcing reflow in the input handler.
  const resizeFrame = useRef(0);
  const scheduleResize = () => {
    if (resizeFrame.current) return;
    resizeFrame.current = window.requestAnimationFrame(() => {
      resizeFrame.current = 0;
      resize();
    });
  };

  /** Typing path: write the draft on every keystroke, and keep caret-adjacent UI live. */
  const emitTypingChange = () => {
    emitChange();
    scheduleResize();
    syncFormatState();
    refreshSlash();
    refreshMention();
  };

  const dictation = useComposerDictation({
    editor: () => ref.current,
    emit: emitChange,
    history: history.current,
    suspended: parked,
    sessionKey,
  });

  const fitInsertedImages = (root: HTMLElement) => {
    watchComposerImageFit(
      root,
      () => {
        const sample = root.querySelector("img");
        if (!(sample instanceof HTMLImageElement)) return { maxWidth: 0, maxHeight: 0 };
        return editorImageLimit(root, sample, {
          expanded,
          collapsed: maxComposerHeight,
          expandedMin: expandedComposerMin,
          expandedMax: 640,
        });
      },
      () => emitChange(),
    );
  };

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (imageResize.current) return;
      const root = ref.current;
      const target = event.target;
      if (!(target instanceof Element)) {
        imagePick.current += 1;
        setSizedImage(null);
        return;
      }
      if (target.closest(".composer-img-frame")) return;
      const img = target.closest("img");
      if (root && img instanceof HTMLImageElement && root.contains(img)) {
        event.preventDefault();
        pointerFocus.current = true;
        root.focus({ preventScroll: true });
        const pick = ++imagePick.current;
        const selectImage = () => {
          if (imagePick.current !== pick || !img.isConnected) return;
          const range = document.createRange();
          range.selectNode(img);
          const selection = window.getSelection();
          selection?.removeAllRanges();
          selection?.addRange(range);
        };
        selectImage();
        setSizedImage(img);
        window.requestAnimationFrame(selectImage);
        return;
      }
      imagePick.current += 1;
      setSizedImage(null);
    };
    const onDragStart = (event: DragEvent) => {
      const root = ref.current;
      if (root && event.target instanceof HTMLImageElement && root.contains(event.target)) event.preventDefault();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("dragstart", onDragStart, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("dragstart", onDragStart, true);
    };
  }, []);

  useEffect(() => {
    if (!sizedImage) return;
    const onSelect = () => {
      if (imageResize.current) return;
      if (!sizedImage.isConnected) {
        setSizedImage(null);
        return;
      }
      const selection = window.getSelection();
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
      if (!range || !rangeKeepsComposerImage(range, sizedImage)) setSizedImage(null);
    };
    document.addEventListener("selectionchange", onSelect);
    return () => document.removeEventListener("selectionchange", onSelect);
  }, [sizedImage]);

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
  const mentionPeople =
    mentionQueryText != null && !slashOpen && (people.length > 0 || Boolean(addressing))
      ? mentionChoices(mentionQueryText, people, new Set(accountId ? [accountId] : []))
      : [];
  const mentionOpen = mentionPeople.length > 0 && mentionDismissedQuery.current !== mentionQueryText;
  const mentionIndex = mentionPeople.length ? Math.min(mentionHighlight, mentionPeople.length - 1) : 0;
  const mentionActive = mentionPeople[mentionIndex];
  const mentionActiveId = mentionActive ? `mention-item-${mentionActive.email}` : undefined;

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

  useEffect(() => {
    setMentionHighlight(0);
    if (mentionQueryText == null) return;
    if (mentionDismissedQuery.current != null && mentionDismissedQuery.current !== mentionQueryText) {
      mentionDismissedQuery.current = null;
    }
  }, [mentionQueryText]);

  useLayoutEffect(() => {
    if (!slashOpen) return;
    slashActiveRef.current?.scrollIntoView({ block: "nearest" });
  }, [slashOpen, slashHighlight, slashItems.length]);

  useLayoutEffect(() => {
    if (!mentionOpen) return;
    mentionActiveRef.current?.scrollIntoView({ block: "nearest" });
  }, [mentionOpen, mentionIndex, mentionPeople.length]);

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

  const refreshMention = () => {
    const root = ref.current;
    if (!root) {
      setMentionQueryText(null);
      return;
    }
    const found = mentionQueryAtCaret(root);
    setMentionQueryText(found?.query ?? null);
  };

  const insertedOnKey = useRef(false);
  const formatCommandAt = useRef(0);

  /** Put the next character in ourselves. The browser otherwise drops a styled insert and types plain text. */
  const insertPendingText = (text: string): boolean => {
    const root = ref.current;
    const selection = window.getSelection();
    if (!root || !text || !selection?.rangeCount) return false;
    if (!root.contains(selection.getRangeAt(0).commonAncestorContainer)) return false;
    const wanted = typingFormats.current;
    const wantedPaint = typingPaint.current;
    const range = selection.getRangeAt(0);
    const actual = flagsAtNode(range.startContainer, root);
    const actualPaint = paintAtNode(range.startContainer, root);
    const paintDiffers =
      wantedPaint.plain ||
      wantedPaint.color !== actualPaint.color ||
      wantedPaint.background !== actualPaint.background ||
      wantedPaint.code !== actualPaint.code;
    const sticky =
      paintLocked.current && Boolean(wantedPaint.color || wantedPaint.background || wantedPaint.code);
    const plainLocked =
      paintLocked.current && !wantedPaint.color && !wantedPaint.background && !wantedPaint.code;
    if (flagsEqual(wanted, actual) && !paintDiffers && !sticky && !plainLocked) return false;
    if (isEmptyHtml(root.innerHTML) && !hasOnlyTypedWhitespace(root.innerHTML)) {
      root.innerHTML = "";
      placeCaretAtStart(root);
    }
    insertTextWithFlags(root, text, wanted, wantedPaint);
    rememberTyping(wanted);
    rememberPaint(wantedPaint, paintLocked.current);
    emitHtmlChange();
    syncFormatStateNow();
    refreshSlash();
    refreshMention();
    return true;
  };

  const applySlashItem = (item: SlashMenuItem) => {
    const root = ref.current;
    if (!root || !canCommitSlash(item)) return;
    const found = slashQueryAtCaret(root);
    if (!found) return;
    const range = rangeFromTextOffsets(root, found.start, found.end);
    if (!range) return;
    // Command kind only (snippet/quote/label/…); never the snippet,
    // label name, or person it points at.
    track("feature_used", { feature: "slash_command", result: item.payload.kind });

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

  const dismissMention = () => {
    mentionDismissedQuery.current = mentionQueryText;
    setMentionQueryText(null);
    setMentionTip(null);
    ref.current?.focus();
  };

  const closeMentionMenu = () => {
    mentionDismissedQuery.current = null;
    mentionAnchor.current = null;
    setMentionQueryText(null);
    setMentionTip(null);
  };

  const applyMention = (person: Person, mode: "key" | "pointer" = "key") => {
    const root = ref.current;
    const found = root ? (mentionQueryAtCaret(root) ?? mentionAnchor.current) : null;
    const range = root && found ? rangeFromTextOffsets(root, found.start, found.end) : null;
    if (!root || !person.email.includes("@") || !found || !range) {
      if (mode === "pointer") mentionPicked.current = false;
      return;
    }
    const email = person.email.trim().toLowerCase();
    const self = accountId?.trim().toLowerCase();
    const nextBook =
      addressing && onAddressingChange ? addressBookWithMention(addressing, email) : addressing;
    const addedCc = Boolean(nextBook && nextBook !== addressing && email !== self);
    if (mode === "pointer") {
      beginOverlayGesture(() => {
        closeMentionMenu();
        root.focus();
        window.setTimeout(() => {
          mentionPicked.current = false;
        }, 0);
      });
    }
    insertHtmlAtRange(root, range, mentionChipHtml(person, addedCc));
    if (mode === "key") closeMentionMenu();
    emitHtmlChange();
    syncFormatStateNow();
    if (addedCc && nextBook && onAddressingChange) onAddressingChange(nextBook);
  };

  useEffect(() => {
    if (!slashEnabled) return;
    const seed = previewSlashSeed();
    if (!seed) return;
    const root = ref.current;
    if (!root || editorHasContent(root.innerHTML)) return;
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

  useEffect(() => {
    if (!mentionOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (eventMatchesShortcut(e, "moveLineUp") || eventMatchesShortcut(e, "moveLineDown")) return;
      const editor = ref.current;
      const menu = mentionMenuRef.current;
      const target = e.target;
      const inside =
        (target instanceof Node && (editor?.contains(target) || menu?.contains(target))) ||
        document.activeElement === editor;
      if (!inside && target instanceof Node && document.body.contains(target) && target !== document.body) {
        if (e.key !== "Tab" && e.key !== "Escape") return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMentionHighlight((i) => (i + 1) % mentionPeople.length);
        editor?.focus();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMentionHighlight((i) => (i - 1 + mentionPeople.length) % mentionPeople.length);
        editor?.focus();
        return;
      }
      if (e.key === "Home") {
        e.preventDefault();
        setMentionHighlight(0);
        editor?.focus();
        return;
      }
      if (e.key === "End") {
        e.preventDefault();
        setMentionHighlight(mentionPeople.length === 0 ? 0 : mentionPeople.length - 1);
        editor?.focus();
        return;
      }
      if (e.key === "Tab" && e.shiftKey) {
        e.preventDefault();
        setMentionHighlight((i) => (i - 1 + mentionPeople.length) % mentionPeople.length);
        editor?.focus();
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        const person = mentionPeople[mentionIndex];
        if (!person) return;
        e.preventDefault();
        e.stopPropagation();
        applyMention(person);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        dismissMention();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [mentionOpen, mentionPeople, mentionIndex, mentionQueryText, addressing, accountId]);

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
    stylePinned.current = true;
    rememberTyping(toggleInlineFormat(el, kind, typingFormats.current));
    allowReplyFieldFocus();
    el.focus();
    syncFormatStateNow();
    emitHtmlChange();
  };

  const setForeground = (hex: string | null) => {
    const el = ref.current;
    if (!el) return;
    stylePinned.current = true;
    allowReplyFieldFocus();
    el.focus();
    restoreSelection();
    const selection = window.getSelection();
    if (selection?.rangeCount && !selection.getRangeAt(0).collapsed) {
      applyForeground(el, hex);
      emitHtmlChange();
    }
    rememberPaint({ ...typingPaint.current, color: hex, plain: false }, true);
    syncFormatStateNow();
  };

  const setBackground = (hex: string | null) => {
    const el = ref.current;
    if (!el) return;
    stylePinned.current = true;
    allowReplyFieldFocus();
    el.focus();
    restoreSelection();
    const selection = window.getSelection();
    if (selection?.rangeCount && !selection.getRangeAt(0).collapsed) {
      applyBackground(el, hex);
      emitHtmlChange();
    }
    rememberPaint({ ...typingPaint.current, background: hex, plain: false }, true);
    syncFormatStateNow();
  };

  const applyColorPreset = (id: ComposeColorPresetId) => {
    const el = ref.current;
    if (!el) return;
    stylePinned.current = true;
    allowReplyFieldFocus();
    el.focus();
    restoreSelection();
    const colors = presetPaint(id);
    if (id === "code") {
      applyInlineCode(el, true);
      rememberPaint({ ...emptyTypingPaint, code: true }, true);
      emitHtmlChange();
      syncFormatStateNow();
      return;
    }
    const selection = window.getSelection();
    let range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    if (range && el.contains(range.commonAncestorContainer) && id === "default") {
      applyInlineCode(el, false);
      range = window.getSelection()?.rangeCount ? window.getSelection()!.getRangeAt(0) : null;
    }
    const inEditor = Boolean(range && el.contains(range.commonAncestorContainer));
    const paints = Boolean(colors.color || colors.background);
    if (range && inEditor && !range.collapsed && (paints || id === "default")) {
      applyForeground(el, colors.color);
      applyBackground(el, colors.background);
      emitHtmlChange();
    } else if (inEditor && id === "default") {
      clearActivePaint(el);
    }
    rememberPaint(
      {
        color: colors.color,
        background: colors.background,
        code: false,
        plain: false,
      },
      true,
    );
    syncFormatStateNow();
  };

  const runFormat = (command: string, value?: string) => {
    const el = ref.current;
    if (!el) return;
    allowReplyFieldFocus();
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
    allowReplyFieldFocus();
    el.focus();
    restoreSelection();
    applyBlockTag(el, tag === "p" ? "p" : tag);
    emitChange();
  };

  const applyDefaultBlock = () => {
    if (editorSettings.defaultSize === "p") return;
    const el = ref.current;
    if (!el || !isEmptyHtml(el.innerHTML)) return;
    applyBlockTag(el, editorSettings.defaultSize);
  };

  const hasFormatButtons =
    dictation.visible ||
    (canAttachFiles && drivePickerAvailable !== false) ||
    Boolean(onPendingAttachmentsChange) ||
    Boolean(onDraftReply) ||
    Boolean(onScheduleLater) ||
    showHubSpot ||
    editorSettings.showBold ||
    editorSettings.showItalic ||
    editorSettings.showSize;

  const addFiles = async (fileList: FileList | File[] | null) => {
    if (!fileList || !onPendingAttachmentsChange) return;
    const { added, tooLarge } = await attachmentsFromLocalFiles(Array.from(fileList));
    if (!added.length) {
      if (tooLarge) pushActionToast({ verb: "That file is too large to attach", undoable: false, tone: "error" });
      return;
    }
    onPendingAttachmentsChange([...pendingAttachments, ...added]);
    setAttachWarn(false);
    attachOverride.current = false;
  };

  const placePastedFiles = (
    root: HTMLElement,
    range: Range | null,
    ready: Array<{ name: string; mimeType: string; dataURL: string }>,
  ) => {
    const images = ready.filter((file) => file.mimeType.startsWith("image/"));
    const others = ready.filter((file) => !file.mimeType.startsWith("image/"));
    if (images.length) {
      root.focus();
      const sel = window.getSelection();
      if (range && root.contains(range.commonAncestorContainer)) {
        sel?.removeAllRanges();
        sel?.addRange(range);
      }
      insertHtmlInEditor(root, images.map((file) => pastedImageTag(file.dataURL, file.name)).join(""));
      fitInsertedImages(root);
      emitChange();
    }
    if (!others.length || !onPendingAttachmentsChange) return;
    onPendingAttachmentsChange([
      ...pendingAttachments,
      ...others.map((file) => ({
        id: crypto.randomUUID(),
        filename: file.name || "Pasted file",
        byteCount: dataUrlByteCount(file.dataURL),
        kind: "file" as const,
        dataURL: file.dataURL,
      })),
    ]);
    setAttachWarn(false);
    attachOverride.current = false;
  };

  const runModifiedSendRef = useRef<() => void>(() => {});
  // Send / Schedule send / Review share one predicate (recipient + content);
  // the ref lets the shortcut handlers above the predicate read it.
  const sendReadyRef = useRef(false);
  const reviewData = useReviewWindow();
  const reviewDraft =
    reviewKey && accountId ? (reviewData.composer[reviewKey] ?? composerReview(reviewKey, accountId)) : null;
  const reviewOn = Boolean(reviewDraft && accountId && reviewDraft.enabled && reviewReady(accountId, reviewDraft));

  useEffect(() => {
    if (!reviewKey || !accountId || !reviewDraft?.enabled) return;
    if (reviewReady(accountId, reviewDraft)) return;
    setComposerReview(reviewKey, accountId, { enabled: false });
  }, [reviewKey, accountId, reviewDraft]);

  useEffect(() => {
    if (!reviewKey || !accountId) return;
    const onKey = (event: KeyboardEvent) => {
      if (isRecordingShortcut()) return;
      if (document.querySelector(".settings-modal, .command-palette, .keyboard-help")) return;
      if (eventMatchesShortcut(event, "toggleReview")) {
        event.preventDefault();
        event.stopPropagation();
        if (sendReadyRef.current) toggleComposerReview(reviewKey, accountId);
        return;
      }
      if (eventMatchesShortcut(event, "sendWithReview")) {
        event.preventDefault();
        event.stopPropagation();
        runModifiedSendRef.current();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [reviewKey, accountId]);

  const sendAs = useSendAsIdentities();
  const [pendingToLocal, setPendingToLocal] = useState(pendingToProp);
  const pendingTo = pendingToProp || pendingToLocal;
  const hasBody =
    sendWithoutBody || editorCanSend(value, pendingAttachments.length);
  const oversized = attachmentsExceedGmailLimit(pendingAttachments);
  const sendBlock = composerSendBlockReason({
    hasTo: hasRecipient(addressing, pendingTo),
    hasBody,
    oversized,
  });
  const sendReady = !sendBlock && !scheduling && !queueing && !driveSharing;
  sendReadyRef.current = sendReady;
  const sendTitle = driveSharing
    ? "Sharing Drive link…"
    : queueing
      ? "Queueing…"
      : scheduling
        ? "Scheduling…"
        : (sendBlock ?? (reviewOn ? "Send with review" : "Send"));

  useEffect(() => {
    if (!queueing && !scheduling) {
      setQueueSpin(false);
      return;
    }
    const timer = window.setTimeout(() => setQueueSpin(true), SEND_QUEUE_SPIN_MS);
    return () => window.clearTimeout(timer);
  }, [queueing, scheduling]);

  useEffect(() => {
    const started = queueing && !wasQueueing.current;
    wasQueueing.current = queueing;
    if (started) return;
    if (queueing) return;
    const source = handoffSource.current;
    if (!source) return;
    const emptied = !value || value === "<br>" || value === "<div><br></div>";
    if (!emptied) {
      handoffSource.current = null;
      return;
    }
    handoffSource.current = null;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    setHandoffHtml(source);
    const timer = window.setTimeout(() => setHandoffHtml(null), SEND_HANDOFF_MS);
    return () => window.clearTimeout(timer);
  }, [queueing, value]);

  useEffect(() => {
    const finished = wasDrafting.current && !isDraftingReply;
    wasDrafting.current = isDraftingReply;
    if (!finished) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    setDraftLanded(true);
    const timer = window.setTimeout(() => setDraftLanded(false), SEND_HANDOFF_MS);
    return () => window.clearTimeout(timer);
  }, [isDraftingReply]);

  const followUpRef = useRef<ModifiedSendFollowUp | undefined>(undefined);

  const collapseExpanded = () => {
    if (!expanded) return;
    expandAnim.current = true;
    setExpanded(false);
  };

  /** To/Cc people for Drive sharing. Bcc is never on the list. */
  const drivePeople = (): DriveReader[] =>
    driveReaders(addressingRef.current?.to ?? [], addressingRef.current?.cc ?? []).map((email) => {
      const known = people?.find((person) => person.email.toLowerCase() === email);
      const name = givenNameFrom(known?.name || email);
      return {
        email,
        name: name || email,
        pictureURL: known?.pictureURL,
        initials: known?.initials,
        color: known?.color,
      };
    });

  /**
   * Share picked Drive links with the current To/Cc before the message
   * goes out. Best effort like the uploaded-file sync: a share Drive
   * refuses is named in a toast and the send still happens, since the
   * file may already be open to them another way.
   */
  const sharePickedDriveLinks = async (html: string): Promise<void> => {
    const links = driveSharesForSend(
      html,
      addressingRef.current?.to ?? [],
      addressingRef.current?.cc ?? [],
      driveRolesRef.current,
    );
    if (!links.length) return;
    const api = desktopAPI();
    if (!api?.driveShareLinks) return;
    try {
      const result = await api.driveShareLinks({ links });
      if (!result.ok) {
        pushActionToast({
          verb:
            result.reason === "needs-scope"
              ? "Drive link sent without sharing — grant Drive access to share it"
              : result.error || "Couldn't share the Drive link",
          undoable: false,
          tone: "error",
        });
        return;
      }
      const refused = [...new Set(result.rejected.map((item) => item.email))];
      if (refused.length) {
        pushActionToast({
          verb: `Drive didn't share with ${refused.join(", ")}`,
          undoable: false,
          tone: "error",
        });
      } else if (result.failed.length) {
        pushActionToast({
          verb: result.failed[0]?.error || "Couldn't share the Drive link",
          undoable: false,
          tone: "error",
        });
      }
    } catch {
      pushActionToast({ verb: "Couldn't share the Drive link", undoable: false, tone: "error" });
    }
  };

  /**
   * Run `go` after sharing picked links. A tick first lets a just-committed
   * typed recipient land in addressing before the share list is read.
   * Without a picked link, `go` runs synchronously as before.
   */
  const afterDriveShare = (html: string, go: () => void) => {
    if (!pickedDriveFileIds(html).length) {
      go();
      return;
    }
    if (driveShareInFlight.current) return;
    driveShareInFlight.current = true;
    setDriveSharing(true);
    void (async () => {
      try {
        await new Promise((resolve) => window.setTimeout(resolve, 0));
        await sharePickedDriveLinks(html);
      } finally {
        driveShareInFlight.current = false;
        setDriveSharing(false);
      }
      go();
    })();
  };

  const insertDriveLink = (
    item: { id: string; name: string; webViewLink: string },
    roles: Record<string, DriveShareRole>,
  ) => {
    driveRolesRef.current = { ...driveRolesRef.current, [item.id]: roles };
    setDrivePickerOpen(false);
    const root = ref.current;
    if (!root) return;
    allowReplyFieldFocus();
    root.focus({ preventScroll: true });
    restoreSelection();
    insertHtmlInEditor(root, pickedDriveLinkHtml(item.name, item.webViewLink));
    emitChange();
  };

  const attachDriveFile = (file: {
    filename: string;
    mimeType: string;
    byteCount: number;
    dataURL: string;
  }) => {
    setDrivePickerOpen(false);
    onPendingAttachmentsChange?.([
      ...pendingAttachmentsRef.current,
      {
        id: crypto.randomUUID(),
        filename: file.filename,
        byteCount: file.byteCount,
        kind: file.mimeType.startsWith("image/") ? ("image" as const) : ("file" as const),
        mimeType: file.mimeType,
        dataURL: file.dataURL,
      },
    ]);
    setAttachWarn(false);
    attachOverride.current = false;
    const root = ref.current;
    if (root) {
      allowReplyFieldFocus();
      root.focus({ preventScroll: true });
      restoreSelection();
    }
  };

  const deliver = () => {
    // The draft the send reads must include the last coalesced keystrokes.
    const flushed = flushPendingEmit();
    if (!sendReady || driveShareInFlight.current) return;
    dictation.stop();
    collapseExpanded();
    handoffSource.current = flushed;
    const followUp = followUpRef.current;
    followUpRef.current = undefined;
    afterDriveShare(flushed, () => {
      if (followUp) onSend(followUp);
      else if (reviewOn) onSendReviewed?.();
      else onSend();
    });
  };

  const trySend = (followUp?: ModifiedSendFollowUp) => {
    followUpRef.current = followUp;
    if (noticeKey) clearComposerSendFailure(noticeKey);
    commitPendingRecipients();
    setPendingToLocal("");
    const flushed = flushPendingEmit();
    const hasBodyNow = sendWithoutBody || editorCanSend(flushed, pendingAttachments.length);
    const readyNow =
      !scheduling &&
      !queueing &&
      !driveSharing &&
      !composerSendBlockReason({
        hasTo: hasRecipient(addressing, pendingTo),
        hasBody: hasBodyNow,
        oversized,
      });
    if (!readyNow) {
      followUpRef.current = undefined;
      if (!hasRecipient(addressing, pendingTo)) {
        wrapRef.current?.querySelector<HTMLElement>("[data-recipient-key='to']")?.focus();
        document.querySelector<HTMLElement>(".compose-new [data-recipient-key='to']")?.focus();
      } else if (!hasBodyNow) {
        ref.current?.focus();
      }
      return;
    }
    if (
      pendingAttachments.length === 0 &&
      shouldWarnForgottenAttachment(editorPlainText(flushed).trim()) &&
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
    flushPendingEmit();
    if (sendReady) deliver();
  };

  const canDiscardRef = useRef(canDiscard);
  canDiscardRef.current = canDiscard;
  const onDiscardRef = useRef(onDiscard);
  onDiscardRef.current = onDiscard;
  const onMinimizeRef = useRef(onMinimize);
  onMinimizeRef.current = onMinimize;
  const trySendRef = useRef(trySend);
  trySendRef.current = trySend;

  useEffect(() => {
    if (!dictation.listening) return;
    const onKey = (event: KeyboardEvent) => {
      if (
        !dictationEnterShouldSend(
          {
            key: event.key,
            shiftKey: event.shiftKey,
            metaKey: event.metaKey,
            ctrlKey: event.ctrlKey,
            altKey: event.altKey,
            isComposing: event.isComposing,
          },
          true,
        )
      ) {
        return;
      }
      if (slashOpen || mentionOpen || markdownPasteOpen || attachWarn) return;
      if (document.querySelector(".settings-modal, .command-palette, .keyboard-help")) return;
      if (!wrapRef.current || !composerIsActive(wrapRef.current)) return;
      if (!sendReady) return;
      event.preventDefault();
      event.stopPropagation();
      trySendRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [dictation.listening, slashOpen, mentionOpen, markdownPasteOpen, attachWarn, sendReady]);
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
  runModifiedSendRef.current = () => {
    const action = getAppPrefs().modifiedSend;
    if (action !== "review") {
      setParked(false);
      trySendRef.current(action);
      return;
    }
    const key = reviewKeyRef.current;
    const account = accountIdRef.current;
    const send = onSendReviewedRef.current;
    if (!key || !account || !send) return;
    commitPendingRecipients();
    const flushed = flushPendingEmitRef.current();
    const bodyReady = sendWithoutBody || editorCanSend(flushed, pendingAttachments.length);
    if (!bodyReady || !hasRecipient(addressing, pendingTo) || oversized || scheduling) return;
    const current = composerReview(key, account);
    if (!reviewReady(account, current)) return;
    if (!current.enabled) setComposerReview(key, account, { enabled: true });
    afterDriveShare(flushed, send);
  };

  const rememberOrigin = (event: { relatedTarget: EventTarget | null; currentTarget: Node }) => {
    const prev = event.relatedTarget;
    if (!(prev instanceof HTMLElement) || event.currentTarget.contains(prev)) return;
    const bubble = prev.closest<HTMLElement>(".bubble");
    const row = prev.closest<HTMLElement>(".conv-row, .pin-cell");
    originRef.current = bubble ?? row ?? prev;
  };

  const resumeParked = () => {
    setParked(false);
    allowReplyFieldFocus();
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
          pendingEmitRef.current?.cancel();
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
        flushPendingEmitRef.current();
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
        if (key && account && sendReadyRef.current) toggleComposerReview(key, account);
        return;
      }
      if (name === "send-reviewed") {
        setParked(false);
        runModifiedSendRef.current();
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

  const suggestionFits = replySuggestionsEnabled && replySuggestionFits(value);
  const suggestionReady = Boolean(suggestionHtml && suggestionFits);
  const pendingPlaceholder = replyPlaceholderText(
    uniquedEmails([...(addressing?.to ?? []), ...(addressing?.cc ?? []), ...(addressing ? [] : replyToEmails)]).map(
      (email) => ({ email, name: people.find((person) => person.email.toLowerCase() === email.toLowerCase())?.name }),
    ),
  );
  const suggestionPlaceholder =
    suggestionPending && suggestionFits && !suggestionHtml
      ? pendingPlaceholder
      : suggestionReady && suggestionHtml
        ? previewFromHTML(suggestionHtml).replace(/\s+/g, " ")
        : null;
  // Outgoing "Reply to …" layer: blur-fades left-to-right as the draft wipes in.
  const [outgoingPlaceholder, setOutgoingPlaceholder] = useState<string | null>(null);
  const wasSuggestionPending = useRef(false);
  useEffect(() => {
    const arrived = wasSuggestionPending.current && Boolean(suggestionHtml) && suggestionFits;
    wasSuggestionPending.current = suggestionPending && !suggestionHtml;
    if (!arrived) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    setOutgoingPlaceholder(pendingPlaceholder);
    const timer = window.setTimeout(() => setOutgoingPlaceholder(null), 600);
    return () => window.clearTimeout(timer);
    // pendingPlaceholder is captured at arrival; recipients changing mid-fade should not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestionHtml, suggestionPending, suggestionFits]);
  const shownPlaceholder = suggestionPlaceholder ?? placeholder;
  const parkedPreview = editorPlainText(value).replace(/\s+/g, " ").trim();
  const parkedText = parkedPreview || pendingAttachments[0]?.filename || "Write a reply";

  return (
    <div
      className={[
        "composer-wrap",
        expanded && dock === "reply" ? "is-expanded" : "",
        addressMotion === "forward" ? "is-address-forward" : "",
        addressMotion === "back" ? "is-address-back" : "",
        queueing || scheduling ? "is-queueing" : "",
        handoffHtml ? "is-handoff" : "",
        draftLanded ? "is-draft-landed" : "",
        isDraftingReply ? "is-drafting" : "",
        suggestionPending ? "is-suggesting" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      ref={wrapRef}
      onFocusCapture={rememberOrigin}
      onClickCapture={(event) => {
        if (dock !== "reply" || event.button !== 0) return;
        const button = event.target instanceof Element ? event.target.closest("button") : null;
        if (!button) return;
        const ignored = Boolean(
          button.closest(".composer-editor, .composer-confirm, .composer-prompt, .composer-pending, .slash-menu, [data-z8l-menu]"),
        );
        const focus = shouldFocusReplyOnButtonClick(
          {
            disabled: button.disabled,
            shortcutId: button.dataset.shortcut ?? null,
            popup: button.getAttribute("aria-haspopup"),
            ignored,
          },
          (id) => Object.hasOwn(getBindings(), id) && Boolean(getBindings()[id as ShortcutId].key),
        );
        if (!focus) return;
        const el = ref.current;
        if (!el) return;
        allowReplyFieldFocus();
        el.focus();
        const selection = window.getSelection();
        const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
        if (!range || !el.contains(range.commonAncestorContainer)) placeCaretAtEnd(el);
      }}
    >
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
      {dictation.listening || dictation.download ? (
        <DictationOverlay
          levelsRef={dictation.levelsRef}
          download={dictation.download}
          listening={dictation.listening}
          onRetry={
            dictation.download?.background ? dictation.retryDownload : dictation.toggle
          }
        />
      ) : null}
      <div className="composer-card">
        {parked ? (
          <button type="button" className="composer-parked" onClick={resumeParked}>
            <span className="composer-parked-kicker">Reply</span>
            <span className="composer-parked-text">{parkedText}</span>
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
                {pendingAttachments.map((file, index) => (
                  <div key={file.id} className="composer-file-slot" style={{ animationDelay: `${index * 40}ms` }}>
                    <ComposerAttachmentChip
                      file={file}
                      onRemove={() =>
                        onPendingAttachmentsChange?.(pendingAttachments.filter((item) => item.id !== file.id))
                      }
                    />
                    {file.byteCount > GMAIL_ATTACHMENT_LIMIT ? (
                      <p className="composer-file-warn">Too large for Gmail. Share as a Drive link.</p>
                    ) : null}
                  </div>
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
              onPendingTo={setPendingToLocal}
            />
            {onReplyModeChange || dock === "reply" || (dock === "new" && sendAs.length >= 2) ? (
              <div className="composer-address-actions">
                <FromPicker />
                {onReplyModeChange ? (
                  <ReplyModeMenu value={replyMode ?? "replyAll"} onChange={onReplyModeChange} onForward={onForward} />
                ) : null}
                {dock === "reply" ? (
                  <button
                    type="button"
                    className={expanded ? "composer-expand is-on" : "composer-expand"}
                    aria-label={expanded ? "Shrink composer" : "Expand composer"}
                    aria-pressed={expanded}
                    title={expanded ? "Shrink composer" : "Expand composer"}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      expandAnim.current = true;
                      setExpanded((on) => !on);
                    }}
                  >
                    {expanded ? (
                      <Minimize2 size={14} strokeWidth={1.75} aria-hidden />
                    ) : (
                      <Maximize2 size={14} strokeWidth={1.75} aria-hidden />
                    )}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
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
                pendingEmitRef.current?.cancel();
                onDiscard?.();
                if (dock === "reply") {
                  setParked(true);
                  const origin = originRef.current;
                  window.requestAnimationFrame(() => focusComposerOrigin(origin));
                }
              }}
            >
              Discard
            </button>
          </div>
        ) : null}
        {sendFailed ? (
          <p className="composer-status is-failed">Couldn&apos;t send. The draft is still here.</p>
        ) : null}
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
          }}
        >
          <div className="composer-editor-stack">
          <AiSetupPrompt needsSetup={aiNeedsSetup} needsSignIn={aiNeedsSignIn} />
          {aiSetupPreviewStep() === "using-plan" || (usingChatGptPlan && !aiNeedsSetup && !aiNeedsSignIn) ? (
            <div className="ai-using-plan" data-ai-step="using-plan">
              <span>Using ChatGPT plan</span>
              <button
                className="settings-cross-link"
                type="button"
                onClick={() => void desktopAPI()?.aiOpenUrl?.(CHATGPT_USAGE_URL)}
              >
                Manage usage
              </button>
            </div>
          ) : null}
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
                </button>
              </div>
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
                </button>
              </div>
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
            </div>
          ) : null}
          {mentionOpen ? (
            <div
              ref={mentionMenuRef}
              id="mention-menu"
              className="slash-menu mention-menu"
              role="listbox"
              aria-label="Mention a person"
              aria-activedescendant={mentionActiveId}
              onPointerDownCapture={(event) => {
                if (event.button !== 0) return;
                event.preventDefault();
                const target = event.target;
                if (!(target instanceof Element)) return;
                const raw = target.closest("[data-mention-option]")?.getAttribute("data-mention-option");
                if (!raw) {
                  beginOverlayGesture(() => ref.current?.focus());
                  return;
                }
                if (mentionPicked.current) return;
                const person = mentionPeople.find((item) => item.email.toLowerCase() === raw.toLowerCase());
                if (!person) return;
                mentionPicked.current = true;
                applyMention(person, "pointer");
              }}
            >
              <div className="slash-menu-head">
                <span className="slash-menu-kicker">People</span>
                <span className="mention-menu-note">Adds to Cc</span>
              </div>
              <div className="slash-menu-well">
                <div className="slash-menu-list">
                  {mentionPeople.map((person, index) => {
                    const active = index === mentionIndex;
                    const optionId = `mention-item-${person.email}`;
                    return (
                      <button
                        key={person.email}
                        id={optionId}
                        ref={active ? mentionActiveRef : undefined}
                        type="button"
                        role="option"
                        tabIndex={-1}
                        data-mention-option={person.email}
                        aria-selected={active}
                        className={active ? "slash-menu-item is-active" : "slash-menu-item"}
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => setMentionHighlight(index)}
                        onClick={() => {
                          if (mentionPicked.current) return;
                          applyMention(person);
                        }}
                      >
                        <span className="slash-menu-icon">
                          <Avatar person={person} size={16} title="" />
                        </span>
                        <span className="slash-menu-copy">
                          <strong>{person.name}</strong>
                          <em>{person.email}</em>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}
          {mentionTip
            ? createPortal(
                <div className="mention-tip" style={{ left: mentionTip.x, top: mentionTip.y }} role="tooltip">
                  {mentionTip.email}
                </div>,
                document.body,
              )
            : null}
          {outgoingPlaceholder && suggestionPlaceholder ? (
            <span className="composer-ai-ph is-outgoing" aria-hidden>
              <span className="composer-ai-ph-out">{outgoingPlaceholder}</span>
            </span>
          ) : null}
          {suggestionPlaceholder ? (
            <span
              className={suggestionPending && !suggestionHtml ? "composer-ai-ph is-pending" : "composer-ai-ph"}
              key={suggestionPlaceholder}
              aria-hidden
            >
              <span className="composer-ai-ph-blur">{suggestionPlaceholder}</span>
              <span className="composer-ai-ph-sharp">{suggestionPlaceholder}</span>
            </span>
          ) : null}
          {handoffHtml ? (
            <div
              className="composer-send-handoff"
              aria-hidden
              dangerouslySetInnerHTML={{ __html: handoffHtml }}
            />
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
            aria-expanded={slashOpen || mentionOpen}
            aria-controls={slashOpen ? "slash-menu" : mentionOpen ? "mention-menu" : undefined}
            aria-activedescendant={slashOpen ? slashActiveId : mentionOpen ? mentionActiveId : undefined}
            onClick={(e) => {
              const link = e.target instanceof Element ? e.target.closest("a.z8l-mention") : null;
              if (link && e.currentTarget.contains(link)) e.preventDefault();
            }}
            onContextMenu={(e) => {
              const link = e.target instanceof Element ? e.target.closest("a") : null;
              if (!link || !e.currentTarget.contains(link) || link.classList.contains("z8l-mention")) return;
              e.preventDefault();
              const range = document.createRange();
              range.selectNodeContents(link);
              const selection = window.getSelection();
              selection?.removeAllRanges();
              selection?.addRange(range);
              const saved = range.cloneRange();
              savedSelection.current = saved;
              linkRange.current = saved;
              setLinkMenu({ x: e.clientX, y: e.clientY, fileId: driveFileIdFromUrl(link.getAttribute("href") ?? "") });
            }}
            onMouseOver={(e) => {
              const link = e.target instanceof Element ? e.target.closest("a.z8l-mention") : null;
              if (!link || !e.currentTarget.contains(link)) {
                setMentionTip(null);
                return;
              }
              const email = link.getAttribute("data-mention") ?? "";
              if (!email) {
                setMentionTip(null);
                return;
              }
              const box = link.getBoundingClientRect();
              const x = box.left + box.width / 2;
              const y = box.top;
              setMentionTip((prev) => (prev && prev.email === email && prev.x === x && prev.y === y ? prev : { email, x, y }));
            }}
            onMouseLeave={() => setMentionTip(null)}
            data-placeholder={suggestionPlaceholder ? "" : shownPlaceholder}
            suppressContentEditableWarning
            onPointerDown={() => {
              pointerFocus.current = true;
            }}
            onKeyDownCapture={(e) => {
              const editor = ref.current;
              if (editor && (eventMatchesShortcut(e, "undo") || eventMatchesShortcut(e, "redo"))) {
                // Undo while dictating first ends the session (keeping the
                // text), then steps back over finalized sections.
                if (dictation.listening) dictation.stop();
                const restored = eventMatchesShortcut(e, "undo")
                  ? history.current.undo(editor)
                  : history.current.redo(editor);
                if (!restored) return;
                e.preventDefault();
                e.stopPropagation();
                unwrapDictationSpans(editor);
                emitChange();
                history.current.reselect(editor);
                syncTypingFromCaret();
                window.requestAnimationFrame(() => {
                  history.current.reselect(editor);
                  syncTypingFromCaret();
                });
                return;
              }
              if (markdownPasteOpen || attachWarn || slashOpen || mentionOpen) return;
              if (!editor) return;
              const tab = e.key === "Tab" && !e.altKey && !e.metaKey && !e.ctrlKey;
              const indenting = eventMatchesShortcut(e, "indent");
              const outdenting = eventMatchesShortcut(e, "outdent");
              if (!tab && !indenting && !outdenting) return;
              const restore = adjustComposerLists(editor, tab ? (e.shiftKey ? -1 : 1) : indenting ? 1 : -1);
              if (!restore) return;
              e.preventDefault();
              e.stopPropagation();
              listKeyHandled.current = true;
              emitChange();
              restore();
              window.requestAnimationFrame(() => {
                restore();
                listKeyHandled.current = false;
              });
            }}
            onBeforeInput={(e) => {
              const root = ref.current;
              const native = e.nativeEvent;
              const formatKind =
                native.inputType === "formatBold"
                  ? "bold"
                  : native.inputType === "formatItalic"
                    ? "italic"
                    : native.inputType === "formatUnderline"
                      ? "underline"
                      : native.inputType === "formatStrikeThrough"
                        ? "strikethrough"
                        : null;
              if (formatKind) {
                e.preventDefault();
                if (performance.now() - formatCommandAt.current > 40) applyInlineKind(formatKind);
                return;
              }
              if (
                (native.inputType === "insertLineBreak" || native.inputType === "insertParagraph") &&
                root &&
                lineScroll.current == null
              ) {
                lineScroll.current = root.scrollTop;
              }
              if (
                mentionOpen &&
                (native.inputType === "insertParagraph" || native.inputType === "insertLineBreak")
              ) {
                e.preventDefault();
                return;
              }
              if (native.inputType === "historyUndo" || native.inputType === "historyRedo") {
                e.preventDefault();
                return;
              }
              history.current.expect(
                native.inputType.startsWith("insert") || native.inputType.startsWith("delete") ? "type" : "edit",
              );
              if (native.inputType === "formatIndent" || native.inputType === "formatOutdent") {
                e.preventDefault();
                if (root && !listKeyHandled.current) {
                  const restore = adjustComposerLists(root, native.inputType === "formatIndent" ? 1 : -1);
                  if (restore) {
                    emitChange();
                    restore();
                  }
                }
                listKeyHandled.current = false;
                return;
              }
              const selection = window.getSelection();
              if (!root || !selection?.rangeCount) return;
              if (!root.contains(selection.getRangeAt(0).commonAncestorContainer)) return;

              const inserted = native.data ?? e.data;
              if (native.inputType === "insertText" && inserted != null && insertedOnKey.current) {
                insertedOnKey.current = false;
                e.preventDefault();
                return;
              }
              const wrap = selectionWrapFromBeforeInput(native);
              if (wrap && applySelectionWrap(root, wrap)) {
                e.preventDefault();
                emitChange();
                return;
              }
              const markdownChar = markdownCharFromBeforeInput(native);
              if (markdownChar && applyMarkdownTrigger(root, markdownChar)) {
                e.preventDefault();
                return;
              }

              if (native.inputType !== "insertText" || inserted == null) return;
              if (!insertPendingText(inserted)) return;
              e.preventDefault();
            }}
            onPaste={(e) => {
              const data = e.clipboardData;
              const root = ref.current;
              if (!data || !root) return;
              if (isPlainPaste(e.nativeEvent)) {
                const plain = data.getData("text/plain");
                if (!plain) return;
                e.preventDefault();
                insertHtmlInEditor(root, plainToHtml(plain));
                emitChange();
                return;
              }
              const files = filesFromClipboard(data);
              if (files.length || clipboardOffersFile(data)) {
                const htmlNow = data.getData("text/html");
                const plainNow = data.getData("text/plain");
                const selection = window.getSelection();
                const range =
                  selection?.rangeCount && root.contains(selection.getRangeAt(0).commonAncestorContainer)
                    ? selection.getRangeAt(0).cloneRange()
                    : null;
                e.preventDefault();
                void (async () => {
                  const ready: Array<{ name: string; mimeType: string; dataURL: string }> = [];
                  for (const file of files) {
                    try {
                      ready.push({
                        name: file.name || "Pasted file",
                        mimeType: file.type || "application/octet-stream",
                        dataURL: await readFileAsDataURL(file),
                      });
                    } catch {
                      continue;
                    }
                  }
                  if (!ready.length) {
                    const native = await desktopAPI()?.readClipboardFiles?.();
                    if (Array.isArray(native)) ready.push(...native.filter((file) => file?.dataURL && file.mimeType));
                  }
                  if (ready.length) {
                    placePastedFiles(root, range, ready);
                    return;
                  }
                  const clean = htmlNow ? sanitizePastedHtml(htmlNow) : "";
                  if (clean) {
                    insertHtmlInEditor(root, clean);
                    fitInsertedImages(root);
                    emitChange();
                    return;
                  }
                  if (plainNow) {
                    insertHtmlInEditor(root, plainToHtml(plainNow));
                    emitChange();
                  }
                })();
                return;
              }
              const html = data.getData("text/html");
              if (html && clipboardHasRichText(data)) {
                const clean = sanitizePastedHtml(html);
                if (clean) {
                  e.preventDefault();
                  insertHtmlInEditor(root, clean);
                  fitInsertedImages(root);
                  emitChange();
                  return;
                }
              }
              const plain = normalizeMarkdown(data.getData("text/plain") ?? "");
              if (!plain || !looksLikeMarkdown(plain)) return;
              e.preventDefault();
              captureSelection();
              pendingMarkdown.current = plain;
              setMarkdownPasteOpen(true);
            }}
            onInput={() => {
              const root = ref.current;
              // DOM check, not innerHTML serialize + parse, on every keystroke.
              if (
                root &&
                !(root.textContent ?? "").replace(/\u00a0/g, " ").trim() &&
                !root.querySelector("img") &&
                // Typed leading blank lines/spaces are content, not the
                // browser's placeholder markup; clearing them here ate the
                // first Enters in an empty composer.
                !hasOnlyTypedWhitespace(root.innerHTML)
              ) {
                root.innerHTML = "";
                if (!paintLocked.current) {
                  rememberTyping({ ...emptyInlineFlags });
                  rememberPaint({ ...emptyTypingPaint });
                }
                placeCaretAtStart(root);
                emitHtmlChange();
                syncFormatStateNow();
                refreshSlash();
                refreshMention();
                lineScroll.current = null;
                return;
              }
              emitTypingChange();
              if (lineScroll.current != null) finishLineScroll();
            }}
            onBlur={() => {
              flushPendingEmit();
            }}
            onFocus={(event) => {
              const fromPointer = pointerFocus.current;
              const fromTab = tabFocus.current;
              pointerFocus.current = false;
              tabFocus.current = false;
              if (!replyFocusShouldStick({ dock, fromPointer, fromTab })) {
                const row = document.querySelector<HTMLElement>(
                  ".list-pane .conv-row.is-selected, .list-pane .pin-cell.is-selected",
                );
                const back =
                  event.relatedTarget instanceof HTMLElement && event.relatedTarget.isConnected
                    ? event.relatedTarget
                    : null;
                const restore = back && !back.closest(".composer-editor") ? back : row;
                if (restore && restore !== event.currentTarget) restore.focus({ preventScroll: true });
                else event.currentTarget.blur();
                return;
              }
              applyDefaultBlock();
              syncTypingFromCaret();
              syncFormatState();
            }}
            onKeyUp={(e) => {
              if (matchesAnyShortcut(e, "formatBold", "formatItalic", "formatUnderline", "formatLink")) return;
              syncFormatState();
            }}
            onMouseUp={() => {
              const root = ref.current;
              const selection = window.getSelection();
              const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
              const inEditor = Boolean(root && range && root.contains(range.commonAncestorContainer));
              if (stylePinned.current && inEditor && range?.collapsed) {
                typingAnchor.current = caretAnchor(range);
                syncFormatState();
                return;
              }
              if (!releasePinnedStyle()) {
                syncFormatState();
                return;
              }
              syncTypingFromCaret();
              syncFormatState();
            }}
            onKeyDown={(e) => {
              if (
                (e.key === "Backspace" || e.key === "Delete") &&
                !e.metaKey &&
                !e.ctrlKey &&
                !e.altKey &&
                !mentionOpen
              ) {
                const editor = ref.current;
                if (editor && removeMentionBesideCaret(editor, e.key === "Backspace" ? "back" : "forward")) {
                  e.preventDefault();
                  emitChange();
                  return;
                }
              }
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
              if (
                e.key.length === 1 &&
                !e.metaKey &&
                !e.ctrlKey &&
                !e.altKey &&
                !e.nativeEvent.isComposing
              ) {
                const wrap = selectionWrapFromKey(e.key, {
                  meta: e.metaKey,
                  ctrl: e.ctrlKey,
                  alt: e.altKey,
                });
                const editor = ref.current;
                if (wrap && editor && applySelectionWrap(editor, wrap)) {
                  e.preventDefault();
                  insertedOnKey.current = true;
                  emitChange();
                  return;
                }
                if (insertPendingText(e.key)) {
                  e.preventDefault();
                  insertedOnKey.current = true;
                  return;
                }
              }
              if (
                !e.metaKey &&
                !e.ctrlKey &&
                !e.altKey &&
                (e.key === "ArrowLeft" ||
                  e.key === "ArrowRight" ||
                  e.key === "ArrowUp" ||
                  e.key === "ArrowDown" ||
                  e.key === "Home" ||
                  e.key === "End")
              ) {
                stylePinned.current = false;
              }
              if (eventMatchesShortcut(e, "moveLineUp") || eventMatchesShortcut(e, "moveLineDown")) {
                e.preventDefault();
                e.stopPropagation();
                moveFocusedComposerLine(eventMatchesShortcut(e, "moveLineUp") ? -1 : 1);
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
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.metaKey &&
                !e.ctrlKey &&
                !e.altKey &&
                !e.nativeEvent.isComposing &&
                !slashOpen &&
                !mentionOpen
              ) {
                const editor = ref.current;
                if (editor) {
                  const top = editor.scrollTop;
                  if (continueComposerList(editor)) {
                    e.preventDefault();
                    if (lineScroll.current == null) lineScroll.current = top;
                    emitChange();
                    finishLineScroll();
                    return;
                  }
                }
              }
              if (
                eventMatchesShortcut(e, "acceptSuggestion") &&
                !slashOpen &&
                !mentionOpen &&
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
                !e.defaultPrevented &&
                !slashOpen &&
                !mentionOpen &&
                !markdownPasteOpen &&
                !attachWarn
              ) {
                const moved = e.shiftKey
                  ? dock === "reply"
                    ? focusComposerTo(e.currentTarget)
                    : focusComposerField(e.currentTarget, -1)
                  : dock === "reply"
                    ? focusComposerToolbar(e.currentTarget)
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
                formatCommandAt.current = performance.now();
                const kind = eventMatchesShortcut(e, "formatBold")
                  ? "bold"
                  : eventMatchesShortcut(e, "formatItalic")
                    ? "italic"
                    : "underline";
                applyInlineKind(kind);
                return;
              }
              if (eventMatchesShortcut(e, "formatLink")) {
                if (e.repeat) return;
                e.preventDefault();
                captureSelection();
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
              if (
                dictationEnterShouldSend(
                  {
                    key: e.key,
                    shiftKey: e.shiftKey,
                    metaKey: e.metaKey,
                    ctrlKey: e.ctrlKey,
                    altKey: e.altKey,
                    isComposing: e.nativeEvent.isComposing,
                  },
                  dictation.listening,
                ) &&
                !slashOpen &&
                !mentionOpen &&
                !markdownPasteOpen &&
                !attachWarn &&
                sendReady
              ) {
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
                if (mentionOpen || slashOpen) {
                  e.preventDefault();
                  return;
                }
                if (e.nativeEvent.isComposing || markdownPasteOpen || attachWarn) return;
                const editor = ref.current;
                if (!editor || caretKeepsBrowserBreak(editor)) return;
                e.preventDefault();
                if (lineScroll.current == null) lineScroll.current = editor.scrollTop;
                if (!document.execCommand("insertLineBreak")) document.execCommand("insertHTML", false, "<br>");
                emitChange();
                finishLineScroll();
                return;
              }
              if (eventMatchesShortcut(e, "newLine")) {
                e.preventDefault();
                const editor = ref.current;
                if (editor && lineScroll.current == null) lineScroll.current = editor.scrollTop;
                editor?.focus();
                document.execCommand("insertLineBreak");
                emitChange();
                finishLineScroll();
              }
            }}
          />
          {sizedImage && ref.current ? (
            <ComposerImageFrame
              editor={ref.current}
              image={sizedImage}
              limit={() =>
                editorImageLimit(ref.current!, sizedImage, {
                  expanded,
                  collapsed: maxComposerHeight,
                  expandedMin: expandedComposerMin,
                  expandedMax: 640,
                })
              }
              onLive={() => resize(false, true)}
              onHold={() => {
                imageResize.current = true;
                history.current.hold();
              }}
              onCommit={(changed) => {
                imageResize.current = false;
                history.current.release();
                if (changed) emitChange();
              }}
              onGone={() => setSizedImage((current) => (current === sizedImage ? null : current))}
            />
          ) : null}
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
                  ".composer-color-popover, .composer-size-popover, .composer-hubspot-popover, .composer-link-popover, .send-later-menu, .review-popover",
                );
                if (plainTab && !menuOpen) {
                  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(COMPOSER_TOOLBAR_TAB)].filter(
                    (el) => !el.hasAttribute("disabled") && !el.closest("[hidden]"),
                  );
                  const active =
                    event.target instanceof Element
                      ? event.target.closest<HTMLElement>(COMPOSER_TOOLBAR_TAB)
                      : null;
                  const index = active ? items.indexOf(active) : -1;
                  const nextIndex = index + (event.shiftKey ? -1 : 1);
                  const next = items[nextIndex];
                  if (next) {
                    event.preventDefault();
                    for (const el of items) el.tabIndex = el === next ? 0 : -1;
                    next.focus({ preventScroll: true });
                    return;
                  }
                  if (event.shiftKey) {
                    const editor = wrapRef.current?.querySelector<HTMLElement>("[data-composer-field='body']");
                    if (editor && !editor.closest("[hidden]")) {
                      event.preventDefault();
                      editor.focus({ preventScroll: true });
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
                  {dictation.visible ? (
                    <button
                      className={
                        dictation.starting
                          ? "composer-tool is-starting"
                          : dictation.listening
                            ? "composer-tool is-active is-recording"
                            : "composer-tool"
                      }
                      type="button"
                      data-composer-tool=""
                      title={dictation.title}
                      aria-label={dictation.title}
                      aria-pressed={dictation.listening}
                      aria-busy={dictation.starting}
                      disabled={dictation.disabled}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => dictation.prewarm()}
                      onFocus={() => dictation.prewarm()}
                      onClick={dictation.toggle}
                    >
                      {dictation.starting ? (
                        <span className="composer-mic-spinner" aria-hidden />
                      ) : (
                        <Mic size={15} strokeWidth={1.75} aria-hidden />
                      )}
                    </button>
                  ) : null}
                  {onPendingAttachmentsChange ? (
                    <button
                      className="composer-tool"
                      type="button"
                      data-composer-tool=""
                      data-shortcut="attachFile"
                      title="Attach file"
                      aria-label="Attach file"
                      onClick={() => attachInputRef.current?.click()}
                    >
                      <Paperclip size={15} strokeWidth={1.75} aria-hidden />
                    </button>
                  ) : null}
                </div>
                <button
                  className={formatOn ? "composer-tool composer-format-toggle is-active" : "composer-tool composer-format-toggle"}
                  type="button"
                  data-composer-tool=""
                  title="Format"
                  aria-label="Format"
                  aria-pressed={formatOn}
                  aria-expanded={formatOn}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setFormatOn((on) => !on)}
                >
                  <span aria-hidden>Aa</span>
                </button>
                {canAttachFiles && drivePickerAvailable !== false ? (
                  <button
                    className="composer-tool composer-drive-tool"
                    type="button"
                    data-composer-tool=""
                    title={
                      drivePickerAvailable === null ? "Checking Drive access…" : "Insert from Drive"
                    }
                    aria-label="Insert from Drive"
                    disabled={drivePickerAvailable === null}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      captureSelection();
                    }}
                    onClick={() => setDrivePickerOpen(true)}
                  >
                    <DriveMark size={16} />
                  </button>
                ) : null}
                {showHubSpot || showGoHighLevel ? (
                  <>
                    <span className="composer-toolbar-sep composer-plugin-sep" aria-hidden />
                    <div className="composer-toolbar-group composer-plugin-group">
                  {showHubSpot ? (
                    <ComposerHubSpotMenu draftId={hubspotDraftId} recipientEmails={hubspotEmails} />
                  ) : null}
                  {showGoHighLevel ? (
                    <button
                      className={gohighlevel.logOnSend ? "composer-tool is-active" : "composer-tool"}
                      type="button"
                      data-composer-tool=""
                      title={gohighlevel.logOnSend ? "Logging to GoHighLevel on send" : "Log to GoHighLevel on send"}
                      aria-label="Log to GoHighLevel on send"
                      aria-pressed={gohighlevel.logOnSend}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setGoHighLevelLogOnSend(!gohighlevel.logOnSend)}
                    >
                      <img src={gohighlevelIcon} alt="" width={15} height={15} draggable={false} />
                    </button>
                  ) : null}
                    </div>
                  </>
                ) : null}
                <div
                  className={formatOn ? "composer-format-reveal is-open" : "composer-format-reveal"}
                  inert={!formatOn}
                  aria-hidden={!formatOn}
                >
                  <div className="composer-format-reveal-inner">
                {editorSettings.showBold ||
                editorSettings.showItalic ||
                editorSettings.showUnderline ||
                editorSettings.showStrikethrough ? (
                  <>
                    <span className="composer-toolbar-sep" aria-hidden />
                    <div className="composer-toolbar-group">
                      {editorSettings.showBold ? (
                        <button
                          className={formatState.bold ? "composer-tool is-active" : "composer-tool"}
                          type="button"
                          data-composer-tool=""
                          data-shortcut="formatBold"
                          title="Bold"
                          aria-label="Bold"
                          aria-pressed={formatState.bold}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            captureSelection();
                          }}
                          onClick={() => runFormat("bold")}
                        >
                          <Bold size={15} strokeWidth={1.75} aria-hidden />
                        </button>
                      ) : null}
                      {editorSettings.showItalic ? (
                        <button
                          className={formatState.italic ? "composer-tool is-active" : "composer-tool"}
                          type="button"
                          data-composer-tool=""
                          data-shortcut="formatItalic"
                          title="Italic"
                          aria-label="Italic"
                          aria-pressed={formatState.italic}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            captureSelection();
                          }}
                          onClick={() => runFormat("italic")}
                        >
                          <Italic size={15} strokeWidth={1.75} aria-hidden />
                        </button>
                      ) : null}
                      {editorSettings.showUnderline ? (
                        <button
                          className={formatState.underline ? "composer-tool is-active" : "composer-tool"}
                          type="button"
                          data-composer-tool=""
                          data-shortcut="formatUnderline"
                          title="Underline"
                          aria-label="Underline"
                          aria-pressed={formatState.underline}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            captureSelection();
                          }}
                          onClick={() => runFormat("underline")}
                        >
                          <Underline size={15} strokeWidth={1.75} aria-hidden />
                        </button>
                      ) : null}
                      {editorSettings.showStrikethrough ? (
                        <button
                          className={formatState.strikethrough ? "composer-tool is-active" : "composer-tool"}
                          type="button"
                          data-composer-tool=""
                          title="Strikethrough"
                          aria-label="Strikethrough"
                          aria-pressed={formatState.strikethrough}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            captureSelection();
                          }}
                          onClick={() => runFormat("strikeThrough")}
                        >
                          <Strikethrough size={15} strokeWidth={1.75} aria-hidden />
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
                    <ComposerLinkMenu
                      openToken={linkEditToken}
                      onMouseDown={captureSelection}
                      readDraft={() => {
                        if (linkRange.current) savedSelection.current = linkRange.current.cloneRange();
                        restoreSelection();
                        const el = ref.current;
                        return el ? selectionLinkDraft(el) : { text: "", href: "" };
                      }}
                      onApply={(href, text) => {
                        const el = ref.current;
                        if (!el) return false;
                        allowReplyFieldFocus();
                        el.focus();
                        restoreSelection();
                        const ok = applyComposerLink(el, href, text);
                        if (ok) {
                          linkRange.current = null;
                          emitHtmlChange();
                        }
                        return ok;
                      }}
                    />
                    {linkMenu ? (
                      <ContextMenu x={linkMenu.x} y={linkMenu.y} onClose={() => setLinkMenu(null)}>
                        <MenuItem
                          onClick={() => {
                            setLinkMenu(null);
                            setLinkEditToken((token) => token + 1);
                          }}
                        >
                          Edit link
                        </MenuItem>
                        {linkMenu.fileId ? (
                          <MenuItem
                            onClick={() => {
                              const fileId = linkMenu.fileId;
                              const point = { x: linkMenu.x, y: linkMenu.y };
                              setLinkMenu(null);
                              if (fileId) setAccessMenu({ ...point, fileId });
                            }}
                          >
                            Edit access
                          </MenuItem>
                        ) : null}
                      </ContextMenu>
                    ) : null}
                    {accessMenu ? (
                      <DriveLinkAccess
                        fileId={accessMenu.fileId}
                        x={accessMenu.x}
                        y={accessMenu.y}
                        people={drivePeople()}
                        onClose={() => setAccessMenu(null)}
                      />
                    ) : null}
                    <ComposerColorMenus
                      color={formatState.color}
                      background={formatState.background}
                      code={formatState.code}
                      onForeground={setForeground}
                      onBackground={setBackground}
                      onPreset={applyColorPreset}
                      onMouseDown={captureSelection}
                    />
                  </div>
                </>
                  </div>
                </div>
              </div>
              {draftPhase === "failed" ? (
                <span className="sr-only" role="status">
                  Couldn’t save draft
                </span>
              ) : null}
              {reviewKey || liveTypingControl ? (
                <div className="composer-review-actions">
                  {liveTypingControl ? (
                    <button
                      className={`composer-tool composer-live-typing is-${liveTypingControl.state}`}
                      type="button"
                      data-composer-tool=""
                      title={liveTypingControl.label}
                      aria-label={
                        liveTypingControl.state === "paused"
                          ? "Resume live typing for this thread"
                          : "Pause live typing for this thread"
                      }
                      aria-pressed={liveTypingControl.state !== "paused"}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={liveTypingControl.onToggle}
                    >
                      <span className="live-typing-icon" aria-hidden>
                        <i /><i /><i />
                      </span>
                    </button>
                  ) : null}
                  {reviewKey && accountId ? (
                  <ReviewMenu
                    accountId={accountId}
                    reviewKey={reviewKey}
                    reviewOn={reviewOn}
                    disabled={!sendReady}
                    recipientEmails={uniquedEmails([
                      ...(addressing?.to ?? []),
                      ...(addressing?.cc ?? []),
                      ...(addressing?.bcc ?? []),
                    ])}
                    people={people}
                  />
                  ) : null}
                  {onScheduleLater ? (
                    <SendLaterMenu
                      disabled={!sendReady}
                      unavailable={scheduleHelp}
                      onSchedule={(sendAt) => {
                        if (driveShareInFlight.current) return;
                        commitPendingRecipients();
                        const flushed = flushPendingEmit();
                        collapseExpanded();
                        afterDriveShare(flushed, () => onScheduleLater(sendAt));
                      }}
                    />
                  ) : null}
                    <button
                      type="button"
                      className={queueing || scheduling ? "composer-send is-queueing" : "composer-send"}
                      data-shortcut="send"
                      aria-label={sendTitle}
                      title={sendTitle}
                      disabled={!sendReady}
                      aria-busy={queueing || scheduling || undefined}
                      onMouseDown={() => commitPendingRecipients()}
                      onClick={() => trySend()}
                    >
                      {queueSpin ? (
                        <span className="composer-send-spin" aria-hidden />
                      ) : (
                        <ArrowUp size={16} strokeWidth={2.25} aria-hidden />
                      )}
                    </button>

                </div>
              ) : null}
            </div>
          </div>
        ) : null}
        </div>
      </div>
      {drivePickerOpen ? (
        <DrivePickerModal
          people={drivePeople()}
          onClose={() => setDrivePickerOpen(false)}
          onAttach={attachDriveFile}
          onInsertLink={insertDriveLink}
        />
      ) : null}
    </div>
  );
}

function dataUrlByteCount(dataURL: string): number {
  const comma = dataURL.indexOf(",");
  if (comma < 0) return 0;
  const body = dataURL.slice(comma + 1);
  const padding = body.endsWith("==") ? 2 : body.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((body.length * 3) / 4) - padding);
}

