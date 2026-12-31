import { inviteRowTitle } from "../invites/inviteFormat";
import { esignDocumentTitle, esignInThread, esignSenderName } from "../esign/parse";
import { SignatureCard } from "../esign/SignatureCard";
import { partialSnippetText } from "../partialSnippet";
import { Fragment, createContext, memo, useContext, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { useAttachmentDrop } from "../attachmentDrop";
import { DRIVE_FILE_LIMIT, driveReaders } from "../driveDrop";
import { AttachDropOverlay } from "./AttachDropOverlay";
import { createPortal, flushSync } from "react-dom";
import { desktopAPI } from "../desktopApi";
import { getLinear, useLinear } from "../linearStore";
import { UnsubscribeBar } from "./UnsubscribeBar";
import { SummaryPeek, useThreadSummary } from "./ThreadSummary";
import { summaryPeekCover } from "../threadSummary";
import { PreviewDockContext, type PreviewDock } from "../previewDock";
import { appleIntelligenceOnThread } from "../appleIntelligencePrefs";
import { CopyLinkItems } from "./CopyLinkItems";
import { findForwardChild, forwardDraftID, forwardThreadIDs, listForwardThreads } from "./ForwardPanel";
import { playForwardChromeMorph, shotForwardChrome } from "../forwardChromeMorph";
import { consumeForwardClose, consumeForwardOpen, getForwardNavigation, getForwardOpenRequest, sameForwardSources, subscribeForwardOpen } from "../forwardOpenRequest";
import { setForwardListFocus, setForwardOpenParent } from "../forwardListFocus";
import { emailHtmlForBubble, forwardedNotesForMessage, looksLikeHtml, messageBubbleHtml, messageBubblePlain, messageUsesRichPreview, parseForwardedSent, type ForwardedNote } from "../emailHtml";
import { threadNeedsWarm } from "../threadWarm";
import { mailtoFromLinkClick } from "../messageLinks";
import { REVIEW_REPLY_KEYWORDS, reviewVoteKeyword } from "../reviewWindow";
import { parseReviewNotice } from "../reviewNotice";
import { otpCodeInNotice } from "../../electron/otpNotice";
import { OtpCopy } from "./OtpCopy";
import { DriveLinkPreviews } from "./DriveLinkPreview";
import { ReviewNoticeCard } from "./ReviewNoticeCard";
import { supportTicketInThread } from "../supportTicket";
import { SupportTicketView } from "./SupportTicketView";
import { decodeHtmlEntities } from "../htmlEntities.ts";
import { HtmlPreviewModal, RawHtmlViewer } from "./lazyViews";
import { editorPlainText, outgoingPlainText } from "../editorSettings";
import { allowReplyFieldFocus } from "../replyFocus";
import { accountAvatarPerson, conversationTitle, dateSeparator, messageTime, personForEmail, sameClockMinute, snippet, withAccountPhoto } from "../format";
import { scheduledBubbleLabel } from "../sendFixes";
import { scheduledSendForMessage } from "../scheduledSends";
import { beginSplitDrag, consumeSplitDragClick, listCardElement, useSplitDrag } from "../threadSplitDrag";
import { Icon } from "../icons";
import { TodoToggle } from "./TodoToggle";
import { RecipientName } from "./RecipientName";
import { stepPersonItem } from "../personPopoverNav";
import { bubbleName, givenNameFrom, initialsFrom, isOwnMessage, selfEmailSet } from "../person";
import { queuedIDForMessage, sentMessageRenderKey } from "../pendingSendOverlay";
import { messageSendPhase, SEND_UNDO_MS, undoHairlineDelayMs } from "../sendMotion";
import { getAppPrefs, patchAppPrefs, previewBodyCap, useAppPrefs } from "../appPrefs";
import { bodyLikelyOverflows } from "../bodyOverflow";
import type { ModifiedSendFollowUp } from "../modifiedSend";
import { richPreviewBodyCap } from "../htmlFrameSize";
import { reportTyping, setSimulatedStreams, typerLabel, useThreadTypers, useTyping } from "../typingStore";
import {
  STREAM_PEER_CAP,
  STREAM_THROTTLE_MS,
  groupReadyRoomId,
  liveTypingIconState,
  nextHeldGhosts,
  readyStreamPeers,
  sanitizeStreamHtml,
  streamAudience,
  streamRoomId,
  streamsForThread,
  visibleStreamParticipants,
  type HeldGhostState,
} from "../typingStream";
import { simulatedPeerEmails, simulatedStreamFrame, useTypingSimulation } from "../typingSimulation";
import { positionGhostCaret, reconcileGhostBody } from "../ghostBody";
import { normalizeRfcMessageID, sharedTypingIds, typingKeysForThread } from "../threadFingerprint";
import { assembleReply, buildDraftPrompt, previewFromHTML } from "../replyDraft";
import { replyPlaceholderText } from "../replyPlaceholder";
import { ArrowLeft, Check, ChevronUp, Copy, FileCode, Forward, Hash, Quote, Reply, ReplyAll } from "lucide-react";
import { mailboxBackLabel } from "../inboxSort";
import { headerMenuPoint, registerHeaderConversationMenu, THREAD_COMMAND, type ThreadCommand } from "../conversationActions";
import { openThreadPicker } from "../threadPicker";
import { getRenameDialog, openRenameDialog, subscribeRenameDialog } from "../renameDialog";
import { ThreadRenameField } from "./ThreadRenameField";
import {
  FORWARD_FOCUSED,
  FRAME_FOCUS,
  MESSAGE_ACTION,
  OPEN_MESSAGE_MENU,
  REPLY_FOCUSED,
  TOGGLE_MESSAGE,
  type MessageAction,
  focusMessageBubble,
  focusMessageByDelta,
  messageMenuPoint,
  visibleMessageBubbles,
} from "../messageFocus";
import { linkSegments } from "../messageLinks";
import { focusSelectedListRow, rememberSurfaceFocus } from "../surfaceFocus";
import { popThreadQuery } from "../popThread";
import {
  eventMatchesShortcut,
  isTypingTarget,
  useShortcutBindings,
} from "../shortcuts";
import {
  formatCopiedMessage,
  formatCopiedTranscript,
  messageIdsTouchingSelection,
  selectionIsInsideMessageText,
  selectionTouchesNode,
} from "../threadCopy";
import { actions, getState, useAppPick, useAppSelector, type AppState } from "../store";
import { sameShownThreadState, threadPaneStateEqual } from "../threadPaneState";
import { copyMessageLink } from "../copyLinks";
import {
  highlightHtmlRoot,
  highlightHtmlTerms,
  highlightPlain,
  type ThreadFindHit,
} from "../threadFind";
import { searchHighlightTerms, splitHighlight } from "../searchHighlight";
import { HighlightedText, SearchTermsProvider, useSearchTerms } from "./HighlightedText";
import {
  namesFromPeople,
  runContaining,
  timelineItems,
  type BranchRun,
} from "../timeline";
import {
  bubbleSenderLabel,
  digestContaining,
  digestMinCount,
  presentTimeline,
  splitSignature,
  type PresentedItem,
  type RunRole,
  type SenderDigestItem,
  type ThreadRunStyle,
} from "../threadDisplay";
import {
  firstUnreadMessageId,
  settleThreadStick,
  shouldFollowThreadGrowth,
  shouldPinThreadOnResize,
} from "../threadOpenScroll";
import { anchorHeld, applyAnchor, holdAnchor, isApplyingAnchor, pickScrollAnchor, pickViewportAnchor, releaseAnchor } from "../threadMotionAnchor";
import type { Conversation, Message, Person } from "../types";
import { inviteBodyPlan } from "../invites/inviteBody";
import { isCalendarAttachment } from "../invites/inviteAttachments";
import { HiddenInviteFileNote, MessageInviteCard, PendingInviteCard } from "../invites/MessageInviteCard";
import { parseSmartCard } from "../../electron/smartCardParse.ts";
import { MessageSmartCardBlock } from "../smartCards/MessageSmartCard";
import { extractedDocumentCard, smartCardBlocksRichLayout, smartCardBodyPlan } from "../smartCards/smartCardBody";
import {
  attachPreview,
  attachPreviewOpener,
  filesPreview,
  htmlPreview,
  htmlPreviewOpener,
  personPreview,
  personPreviewOpener,
  rawPreview,
  rawPreviewFocusKey,
  rawPreviewOpener,
  rawPreviewSection,
} from "../uiPreview";
import {
  AttachmentList,
  HiddenRepeatsButton,
  ThreadAttachmentRail,
  isHiddenAttachmentChip,
  uniqueFilesNow,
  useUniqueThreadFiles,
} from "./AttachmentViews";
import { hiddenRepeatsFor } from "../attachmentDedupe";
import { DedupeContext, clearPendingReveal, onRevealAttachment, pendingRevealFor, useDedupe, useThreadDedupe } from "../attachmentDedupeState";
import { notesVendorLogo, senderProductLogo } from "../smartCards/brands.tsx";
import { Avatar } from "./Avatar";
import { ThreadStartHeader } from "./ThreadStartHeader";
import { PersonProfilePopover, profileAnchorRect } from "./PersonProfilePopover";
import { Composer, scheduleHelpFor } from "./Composer";
import { looksLikeMarkdown, markdownToHtml } from "../composerPasteMarkdown";
import { getReplyDraft, replyDrafts, setReplyDraftIfUnchanged, useReplyDraftExternal, useReplyDraftHasText } from "../replyDrafts";
import { ConversationActionsMenu } from "./ConversationActionsMenu";
import { PluginMenuItems } from "./PluginModals";
import { PluginHeaderButtons } from "./PluginHeaderButtons";
import { ReviewDetail } from "./ReviewSurfaces";
import { ContextMenu, MenuDivider, MenuItem, MenuSubmenu, contextMenuReturnTarget, restoreContextMenuFocus } from "./ContextMenu";
import { MessageReactionChips, MessageReactionRow } from "./MessageReactions";
import { getPendingReactions, reactToMessage } from "../messageReactions";
import { useReactionChips } from "../reactionChips";
import {
  REACTION_BLOCK_COPY,
  reactionBlockFor,
  reactionRecipients,
  shownThreadMessages,
  visibleThreadMessages,
  type ReactionViewer,
} from "../reactionRules";
import { pushActionToast } from "../actionToast";
import { ParserFlagMenuItems } from "./ParserFlagMenu";
import { commitParserFlag, parserFlagNeedsNote } from "../parserFlagMenu";
import {
  captureForwardedParserFlagSnapshot,
  captureParserFlagSnapshot,
  type ParserFlagCategory,
} from "../parserFlagCapture";
import { inferReplyMode, replyAddressing, uniquedEmails } from "./RecipientEditor";
import { isHubSpotLoggingBccEmail } from "../hubspotStore";
import { replyAllFromMessage, replyFromMessage, replyTargetsAreNoReply } from "../replyRecipients";
import { useWorkspaceFind } from "../workspaceFind";
import { useThreadMotion } from "../useThreadMotion";
import { includeRow, presentedHasMessage, THREAD_OPEN_ROWS, threadOpenRange } from "../threadWindow";
import { NewMessagePill } from "./NewMessagePill";
import { loadThreadMotion, threadMotionRuntime } from "../threadMotionLoader";
import { useInlineImageZoom } from "./InlineImageZoom";
import { GridFullScreen } from "./GridFullScreen";

const BODY_SKELETON_ROWS = [
  { width: "78%", short: "46%" },
  { width: "62%", short: "34%" },
  { width: "70%", short: "40%" },
];

function ThreadBodySkeleton() {
  return (
    <div className="thread-body-skeleton" role="status" aria-label="Loading messages">
      {BODY_SKELETON_ROWS.map((row) => (
        <div className="thread-skeleton-row" key={row.width}>
          <span className="thread-skeleton-avatar" />
          <span className="thread-skeleton-lines">
            <span className="thread-skeleton-line" style={{ width: row.width }} />
            <span className="thread-skeleton-line" style={{ width: row.short }} />
          </span>
        </div>
      ))}
    </div>
  );
}

type ReplyComposerProps = Omit<ComponentProps<typeof Composer>, "value" | "onChange"> & { conversationId: string };

/**
 * The reply editor with its own text state. Keystrokes update this component and `replyDrafts`
 * (memory and storage now); the rest of the app does not hear about them. Outside changes
 * (an AI draft, a restore after a failed send, a discard) arrive through `useReplyDraftExternal`.
 */
function ReplyComposer({ conversationId, ...props }: ReplyComposerProps) {
  const external = useReplyDraftExternal(conversationId);
  const [value, setValue] = useState(() => replyDrafts.get(conversationId));
  const [seenRev, setSeenRev] = useState(external.rev);
  const [boundId, setBoundId] = useState(conversationId);
  if (boundId !== conversationId) {
    setBoundId(conversationId);
    setSeenRev(external.rev);
    setValue(replyDrafts.get(conversationId));
  } else if (seenRev !== external.rev) {
    setSeenRev(external.rev);
    setValue(external.html);
  }
  const onChange = useCallback(
    (html: string) => {
      setValue(html);
      replyDrafts.edit(conversationId, html);
    },
    [conversationId],
  );
  return <Composer {...props} sessionKey={conversationId} value={value} onChange={onChange} />;
}

function SubjectCopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    setCopied(false);
  }, [text]);
  return (
    <button
      type="button"
      className={copied ? "thread-subject-copy is-copied" : "thread-subject-copy"}
      aria-label={copied ? "Copied subject" : "Copy subject"}
      title={copied ? "Copied" : "Copy subject"}
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(
          () => {
            setCopied(true);
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => setCopied(false), 1200);
          },
          () => undefined,
        );
      }}
    >
      {copied ? <Check size={13} strokeWidth={2.2} aria-hidden /> : <Copy size={13} strokeWidth={1.75} aria-hidden />}
    </button>
  );
}

function forwardReplyFace(
  thread: Conversation,
  messages: Message[],
  people: Record<string, Person>,
  self: Set<string>,
): { person: Person; unread: boolean } | null {
  const visible = messages.filter((message) => !(message.isDraft && !message.scheduledAt));
  let email = "";
  for (let index = visible.length - 1; index >= 0; index -= 1) {
    const from = visible[index]?.from ?? "";
    if (from && !self.has(from.toLowerCase())) {
      email = from;
      break;
    }
  }
  if (!email && visible.length === 0) {
    const last = thread.lastFrom?.trim() ?? "";
    if (last && !self.has(last.toLowerCase())) email = last;
    else if ((thread.messageCount ?? 0) > 1) {
      email = thread.participantEmails.find((item) => item && !self.has(item.toLowerCase())) ?? "";
    }
  }
  if (!email) return null;
  const known = personForEmail(people, email);
  const name = known?.name || email.split("@")[0] || email;
  const person: Person = known ?? { name, email, initials: initialsFrom(name), color: "gray" };
  return { person, unread: thread.unread };
}

function latestForwardMessageID(messages: Message[], sourceIDs: string[]): string | null {
  const ids = new Set(sourceIDs);
  let best: Message | null = null;
  for (const message of messages) {
    if (!ids.has(message.id)) continue;
    if (!best || message.sentAt >= best.sentAt) best = message;
  }
  return best?.id ?? null;
}

function presentedMessageIDs(item: PresentedItem): string[] {
  if (item.kind === "message") return [item.message.id];
  if (item.kind === "senderDigest") return item.messages.map((message) => message.id);
  if (item.kind === "branchCluster") return item.cluster.runs.flatMap((run) => run.messageIDs);
  return [];
}

type ForwardSeam = {
  id: string;
  sourceIDs: string[];
  afterID: string;
  label: string;
  reply: { person: Person; unread: boolean } | null;
  /** Drawn for a forward that has not been sent. Closing removes it with the slide. */
  pending?: boolean;
};

function renderSplitTimeline({
  lead,
  entries,
  seams,
  openSeamID,
  lifted,
  row,
  onOpen,
  onClose,
  typers,
}: {
  lead?: ReactNode;
  entries: { key: string; item: PresentedItem }[];
  seams: ForwardSeam[];
  openSeamID: string | null;
  lifted: boolean;
  row: (entry: { key: string; item: PresentedItem }) => ReactNode;
  onOpen: (sourceIDs: string[]) => void;
  onClose: () => void;
  typers: ReactNode;
}) {
  const above: ReactNode[] = [];
  const below: ReactNode[] = [];
  let passed = false;
  for (const entry of entries) {
    const bucket = passed ? below : above;
    bucket.push(row(entry));
    const ids = presentedMessageIDs(entry.item);
    for (const seam of seams) {
      if (!ids.includes(seam.afterID)) continue;
      const open = seam.afterID === openSeamID;
      const parked = lifted && open;
      bucket.push(
        <button
          key={`forward-break-${seam.id}`}
          type="button"
          className={[
            "forward-break",
            open ? "is-open-target" : "",
            parked ? "is-return" : "",
            seam.pending ? "is-pending" : "",
            seam.reply ? "has-reply" : "",
            seam.reply?.unread ? "is-unread-reply" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          onClick={() => {
            if (consumeSplitDragClick()) return;
            if (parked) onClose();
            else onOpen(seam.sourceIDs);
          }}
        >
          {seam.reply ? (
            <span className="forward-break-face">
              <Avatar person={seam.reply.person} size={22} title="" />
              {seam.reply.unread ? <span className="forward-break-dot" /> : null}
            </span>
          ) : null}
          <span className="forward-break-labels">
            <span className="forward-break-label is-thread" aria-hidden={parked ? true : undefined}>
              {seam.label}
            </span>
            <span className="forward-break-label is-back" aria-hidden={parked ? undefined : true}>
              Back to main thread
            </span>
          </span>
          {seam.reply ? (
            <span className="forward-break-jump" aria-hidden="true">
              <ChevronUp size={14} strokeWidth={1.75} />
            </span>
          ) : null}
        </button>,
      );
      if (open) passed = true;
    }
  }
  const tail = passed ? below : above;
  tail.push(typers);
  if (seams.length === 0) return <>{lead}{above}</>;
  return (
    <>
      <div className="thread-split-above">{lead}{above}</div>
      <div className="thread-split-below">{below}</div>
    </>
  );
}

const HEADER_FACE = 22;
const HEADER_FACE_LIMIT = 6;

function HeaderFaceList({
  people,
  terms,
  onOpen,
}: {
  people: Person[];
  terms: readonly string[];
  onOpen: (person: Person, opener: HTMLElement) => void;
}) {
  const shown = people.slice(0, HEADER_FACE_LIMIT);
  const rest = people.slice(HEADER_FACE_LIMIT);
  return (
    <>
      {shown.map((person) => (
        <button
          key={person.email}
          type="button"
          className="thread-face"
          data-profile-toggle=""
          data-person-email={person.email}
          onClick={(event) => onOpen(person, event.currentTarget)}
        >
          <Avatar person={person} size={HEADER_FACE} title="" />
          <span className="thread-face-tip" role="tooltip">
            <strong>
              <HighlightedText text={person.name} terms={terms} />
            </strong>
            {person.email && person.email.toLowerCase() !== person.name.trim().toLowerCase() ? (
              <em>{person.email}</em>
            ) : null}
          </span>
        </button>
      ))}
      {rest.length > 0 ? (
        <span className="thread-face thread-face-more">
          <span className="thread-face-count">+{rest.length}</span>
          <span className="thread-face-tip" role="tooltip">
            {rest.map((person) => person.name).join(", ")}
          </span>
        </span>
      ) : null}
    </>
  );
}

function HeaderPeople({
  people,
  empty,
  pose,
  terms,
  onOpen,
}: {
  people: Person[];
  empty: string;
  pose: "under" | "away" | null;
  terms: readonly string[];
  onOpen: (person: Person, opener: HTMLElement) => void;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<number | null>(null);
  const [spread, setSpread] = useState<{ top: number; right: number; open: boolean; closing: boolean } | null>(null);
  const canSpread = pose == null && people.length > 0;

  const armSpread = () => {
    if (!canSpread) return;
    if (closeTimer.current != null) window.clearTimeout(closeTimer.current);
    setSpread((prev) => {
      if (prev && !prev.closing) return prev;
      if (prev) return { ...prev, open: true, closing: false };
      const rect = rowRef.current?.getBoundingClientRect();
      if (!rect) return prev;
      return { top: rect.top, right: window.innerWidth - rect.right, open: false, closing: false };
    });
  };

  const disarmSpread = (event: { relatedTarget: EventTarget | null }) => {
    const next = event.relatedTarget;
    if (next instanceof Element && next.closest(".thread-faces")) return;
    if (closeTimer.current != null) window.clearTimeout(closeTimer.current);
    setSpread((prev) => (prev ? { ...prev, open: false, closing: true } : prev));
    closeTimer.current = window.setTimeout(() => setSpread(null), 220);
  };

  useEffect(() => {
    if (!spread || spread.open || spread.closing) return;
    const id = window.requestAnimationFrame(() => {
      setSpread((prev) => (prev && !prev.closing ? { ...prev, open: true } : prev));
    });
    return () => window.cancelAnimationFrame(id);
  }, [spread]);

  useEffect(() => {
    return () => {
      if (closeTimer.current != null) window.clearTimeout(closeTimer.current);
    };
  }, []);

  return (
    <div className={pose ? `thread-people is-${pose}` : "thread-people"}>
      {people.length === 0 ? (
        <span>{empty}</span>
      ) : (
        <div
          ref={rowRef}
          className={spread ? "thread-faces is-covered" : "thread-faces"}
          onMouseEnter={armSpread}
          onMouseLeave={disarmSpread}
        >
          <HeaderFaceList people={people} terms={terms} onOpen={onOpen} />
        </div>
      )}
      {spread
        ? createPortal(
            <div
              className={spread.open ? "thread-faces is-spread is-open" : "thread-faces is-spread"}
              style={{ top: spread.top, right: spread.right }}
              onMouseEnter={armSpread}
              onMouseLeave={disarmSpread}
            >
              <HeaderFaceList people={people} terms={terms} onOpen={onOpen} />
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

function headerPeopleLabel(others: Person[]): string {
  if (others.length === 0) return "Just you";
  if (others.length === 1) return others[0]!.name;
  if (others.length === 2) return `${others[0]!.name} and ${others[1]!.name}`;
  return `${others[0]!.name}, ${others[1]!.name} and ${others.length - 2} more`;
}

/**
 * The store keys this pane reads. It used to subscribe to near-whole store, so
 * a sync delta in any other thread re-rendered the pane and every bubble.
 * `threadPaneStateEqual` narrows the big collections further, to this thread
 * and its forwards. `people` stays whole: the composer autocomplete needs it.
 */
type ThreadPaneState = Pick<
  AppState,
  | "account"
  | "people"
  | "conversations"
  | "messages"
  | "google"
  | "gmailLabels"
  | "settingsOpen"
  | "scheduleConfigured"
  | "draftReplyAvailable"
  | "draftReplyHelp"
  | "replyToEmailsByThread"
  | "replyCcByThread"
  | "replyBccByThread"
  | "draftAttachmentsByThread"
  | "pendingLabelsByThread"
  | "queuedSendIDs"
  | "undoSendIDs"
  | "sendingSendIDs"
  | "queuedSendUntil"
  | "justSentSendIDs"
  | "queueingSendKeys"
  | "schedulingIDs"
>;

function addPerson(people: ThreadPaneState["people"], source: ThreadPaneState["people"], email?: string) {
  const key = email?.trim().toLowerCase();
  if (!key || people[key]) return;
  const person = source[key] ?? source[email ?? ""];
  if (person) people[key] = person;
}

/** This thread only. A row must not receive the whole mailbox as props. */
function stateForOpenThread(state: ThreadPaneState, conversationID: string): ThreadPaneState {
  const forwards = listForwardThreads(state.conversations, conversationID);
  const conversation = state.conversations.find((item) => item.id === conversationID);
  const conversations = conversation ? [conversation, ...forwards] : forwards;
  const messages: ThreadPaneState["messages"] = {};
  for (const item of conversations) {
    const list = state.messages[item.id];
    if (list) messages[item.id] = list;
  }
  if (!messages[conversationID] && state.messages[conversationID]) messages[conversationID] = state.messages[conversationID];
  const people: ThreadPaneState["people"] = {};
  addPerson(people, state.people, state.account?.email);
  for (const item of conversations) {
    for (const email of item.participantEmails) addPerson(people, state.people, email);
    addPerson(people, state.people, item.lastFrom);
  }
  for (const list of Object.values(messages)) {
    for (const message of list) {
      addPerson(people, state.people, message.from);
      for (const email of message.recipientEmails) addPerson(people, state.people, email);
    }
  }
  return { ...state, messages, conversations, people };
}

export function Thread({
  conversation,
  active = true,
  onActivate,
  canDragPane = false,
  dataPaneId,
  slot,
  restIndex,
  bodyPending = false,
}: {
  conversation: Conversation;
  active?: boolean;
  onActivate?: () => void;
  canDragPane?: boolean;
  dataPaneId?: string;
  slot?: string;
  restIndex?: number;
  /** Message text is still on the way. The composer stays. The rows are shapes. */
  bodyPending?: boolean;
}) {
  const state = useAppSelector(
    (s): ThreadPaneState => ({
      account: s.account,
      people: s.people,
      conversations: s.conversations,
      messages: s.messages,
      google: s.google,
      gmailLabels: s.gmailLabels,
      settingsOpen: s.settingsOpen,
      scheduleConfigured: s.scheduleConfigured,
      draftReplyAvailable: s.draftReplyAvailable,
      draftReplyHelp: s.draftReplyHelp,
      replyToEmailsByThread: s.replyToEmailsByThread,
      replyCcByThread: s.replyCcByThread,
      replyBccByThread: s.replyBccByThread,
      draftAttachmentsByThread: s.draftAttachmentsByThread,
      pendingLabelsByThread: s.pendingLabelsByThread,
      queuedSendIDs: s.queuedSendIDs,
      undoSendIDs: s.undoSendIDs,
      sendingSendIDs: s.sendingSendIDs,
      queuedSendUntil: s.queuedSendUntil,
      justSentSendIDs: s.justSentSendIDs,
      queueingSendKeys: s.queueingSendKeys,
      schedulingIDs: s.schedulingIDs,
    }),
    (prev, next) => threadPaneStateEqual(prev, next, conversation.id),
    conversation.id,
  );
  const shownStateRaw = useMemo(() => stateForOpenThread(state, conversation.id), [state, conversation.id]);
  // Keep the previous narrowed object when its entries are identical, so
  // memoized bubbles see a stable `state` prop across unrelated renders.
  const shownStateRef = useRef<{ id: string; value: ThreadPaneState } | null>(null);
  if (
    !shownStateRef.current ||
    shownStateRef.current.id !== conversation.id ||
    !sameShownThreadState(shownStateRef.current.value, shownStateRaw, conversation.id)
  ) {
    shownStateRef.current = { id: conversation.id, value: shownStateRaw };
  }
  const shownState = shownStateRef.current.value;
  const navState = useAppPick(["nav", "gmailLabels", "search"]);
  const searchQuery = navState.search;
  const prefs = useAppPrefs();
  useShortcutBindings();
  const splitDrag = useSplitDrag();
  const [attachLanded, setAttachLanded] = useState(false);
  const landedTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(landedTimer.current), []);
  const driveReadersRef = useRef<() => { email: string; name: string }[]>(() => []);
  const splitSource = canDragPane && splitDrag.active && splitDrag.conversationID === conversation.id;
  const selfEmails = useMemo(() => selfEmailSet(state.account), [state.account]);
  // Invite threads read like the event ("Fees & Revenue Share · follow-up"), not "Invitation: … @ Thu …".
  const esignTitle = conversation.invite || conversation.localTitle?.trim() ? null : esignDocumentTitle(conversation.subject);
  const title = conversation.invite ? inviteRowTitle(conversation) : esignTitle || conversationTitle(conversation, state.people, selfEmails);
  const rename = useSyncExternalStore(subscribeRenameDialog, getRenameDialog, getRenameDialog);
  const renaming = rename?.id === conversation.id && rename.surface === "thread";
  const others = useMemo(
    () =>
      conversation.participantEmails
        .filter((e) => !selfEmails.has(e.toLowerCase()) && !isHubSpotLoggingBccEmail(e))
        .map((e) => personForEmail(state.people, e) ?? state.people[e.toLowerCase()] ?? state.people[e])
        .filter((p): p is Person => Boolean(p)),
    [conversation.participantEmails, selfEmails, state.people],
  );
  const allMessages = state.messages[conversation.id] ?? [];
  // Reaction emails are chips on the message they react to, not bubbles of their own.
  // An unsent draft lives in the composer, including when it is the only message in the thread.
  const messages = useMemo(
    () => shownThreadMessages(allMessages),
    [allMessages],
  );
  const room = uniquedEmails(others.map((person) => person.email));
  const lastOther = [...messages].reverse().find((message) => !isOwnMessage(message, selfEmails));
  const storedTo = state.replyToEmailsByThread[conversation.id];
  const addressingCustomized = Object.hasOwn(state.replyToEmailsByThread, conversation.id);
  const defaultAddressing = {
    ...(lastOther
      ? replyAllFromMessage(lastOther, state.account?.email)
      : replyAddressing({ mode: "replyAll", room, primary: room[0] })),
    bcc: [] as string[],
  };
  const addressing = addressingCustomized
    ? {
        to: uniquedEmails(storedTo ?? []),
        cc: uniquedEmails(state.replyCcByThread?.[conversation.id] ?? []),
        bcc: uniquedEmails(state.replyBccByThread?.[conversation.id] ?? []),
      }
    : defaultAddressing;
  const noReplyThread = replyTargetsAreNoReply(addressing);
  const draftedRepliesEnabled = appleIntelligenceOnThread(
    prefs.appleIntelligence,
    "draftedReplies",
    { noReply: noReplyThread },
  );
  const replySuggestionsEnabled = appleIntelligenceOnThread(
    prefs.appleIntelligence,
    "replySuggestions",
    { noReply: noReplyThread },
  );
  const threadSummary = useThreadSummary(
    conversation.id,
    `${messages.length}:${messages[messages.length - 1]?.id ?? ""}`,
    noReplyThread,
  );
  const draftHasText = useReplyDraftHasText(conversation.id);
  const typers = useThreadTypers(conversation, messages);
  const typingKeys = useMemo(
    () => typingKeysForThread(conversation, messages),
    [conversation.gmailThreadID, messages],
  );
  // Live typing (Labs, off by default): any thread, only opted-in visible
  // participants. Group threads discover ready peers on a participant-set
  // room; draft text rides pairwise rooms to ready To/Cc addressees only.
  // Bcc is never a participant, audience member, or payload name.
  const streamParticipants = useMemo(
    () =>
      visibleStreamParticipants({
        participantEmails: conversation.participantEmails.filter(
          (email) => !isHubSpotLoggingBccEmail(email),
        ),
        selfEmails,
      }),
    [conversation.participantEmails, selfEmails],
  );
  const rootMessageId = useMemo(() => {
    for (const message of messages) {
      const id = normalizeRfcMessageID(message.rfcMessageID);
      if (id) return id;
    }
    return null;
  }, [messages]);
  // The address this thread knows me by (alias-safe), so every side hashes
  // the same participant set and pairs into the stream rooms.
  const selfEmail =
    conversation.participantEmails.find((email) => selfEmails.has(email.toLowerCase())) ??
    state.account?.email ??
    "";
  const otherParticipants = useMemo(
    () => (streamParticipants ?? []).filter((email) => !selfEmails.has(email)),
    [streamParticipants, selfEmails],
  );
  const audience = useMemo(
    () =>
      streamParticipants
        ? streamAudience({ addressing, selfEmails, participants: streamParticipants })
        : [],
    [addressing, selfEmails, streamParticipants],
  );
  const liveTypingThreadKey =
    streamParticipants && rootMessageId && selfEmail
      ? `${selfEmail.toLowerCase()}|${rootMessageId}`
      : null;
  const liveTypingPaused = Boolean(
    liveTypingThreadKey && prefs.liveTypingPausedThreads.includes(liveTypingThreadKey),
  );
  const liveTyping = prefs.liveTyping && !liveTypingPaused;
  const isGroupThread = (streamParticipants?.length ?? 0) > 2;
  const [readyRoom, setReadyRoom] = useState<string | null>(null);
  const [pairRooms, setPairRooms] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    let live = true;
    setReadyRoom(null);
    setPairRooms(new Map());
    if (!streamParticipants || !rootMessageId || !selfEmail) return;
    void (async () => {
      const [ready, pairs] = await Promise.all([
        isGroupThread ? groupReadyRoomId(streamParticipants, rootMessageId) : Promise.resolve(null),
        Promise.all(
          otherParticipants.map(async (peer) => [peer, await streamRoomId(selfEmail, peer, rootMessageId)] as const),
        ),
      ]);
      if (!live) return;
      setReadyRoom(ready);
      setPairRooms(new Map(pairs.filter((pair): pair is readonly [string, string] => Boolean(pair[1]))));
    })();
    return () => {
      live = false;
    };
  }, [streamParticipants, otherParticipants, rootMessageId, selfEmail, isGroupThread]);
  const typingSnapshot = useTyping();
  const streamGate = {
    enabled: liveTyping,
    selfEmails,
    participants: streamParticipants,
    readyRoomId: isGroupThread ? readyRoom : null,
    pairRoomIds: pairRooms,
    streams: typingSnapshot.streams,
  };
  const readyPeers = readyStreamPeers(streamGate);
  const liveStreams = streamsForThread(streamGate);
  // Sent-ghost hold: a sender who queued a send flips their stream to
  // `sent`; the ghost stays in place until the real message lands (then
  // it is replaced at full opacity, same row) or the hold times out.
  const [heldGhostState, setHeldGhostState] = useState<HeldGhostState>({ held: [], expired: [] });
  /** Sender side: last streamed draft + sent-hold, so receivers keep the ghost. */
  const lastStreamDraftRef = useRef("");
  const sentStreamHoldRef = useRef<{ html: string; until: number } | null>(null);
  const [replacedGhostIds, setReplacedGhostIds] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    setHeldGhostState((prev) => {
      const next = nextHeldGhosts(prev, liveStreams, messages, Date.now());
      if (next.replacedIds.length > 0) {
        setReplacedGhostIds((ids) => new Set([...ids, ...next.replacedIds]));
        window.setTimeout(() => {
          setReplacedGhostIds((ids) => new Set([...ids].filter((id) => !next.replacedIds.includes(id))));
        }, 700);
      }
      return JSON.stringify(next.held) === JSON.stringify(prev.held) &&
        JSON.stringify(next.expired) === JSON.stringify(prev.expired)
        ? prev
        : { held: next.held, expired: next.expired };
    });
  }, [liveStreams, messages]);
  useEffect(() => {
    if (heldGhostState.held.length === 0) return;
    const delay = Math.max(0, Math.min(...heldGhostState.held.map((ghost) => ghost.expiresAt)) - Date.now());
    const timer = window.setTimeout(() => {
      setHeldGhostState((prev) => {
        const next = nextHeldGhosts(prev, liveStreams, messages, Date.now());
        return { held: next.held, expired: next.expired };
      });
    }, delay + 16);
    return () => window.clearTimeout(timer);
  }, [heldGhostState, liveStreams, messages]);
  const readyAudience = audience.filter((email) => readyPeers.includes(email));
  // Dev-only simulated typists (Labs): fake ready peers + ghosts through the
  // real gate/render path, labeled, never broadcast to.
  const simulationOn = useTypingSimulation();
  const simulatedPeers = useMemo(
    () =>
      import.meta.env.DEV && simulationOn
        ? simulatedPeerEmails(otherParticipants, (email) => personForEmail(state.people, email)?.name ?? email)
        : [],
    [simulationOn, otherParticipants, state.people],
  );
  useEffect(() => {
    if (!import.meta.env.DEV || simulatedPeers.length === 0 || !selfEmail) {
      if (import.meta.env.DEV) setSimulatedStreams([]);
      return;
    }
    let tick = 0;
    const publish = () => {
      const entries = simulatedPeers.flatMap((email, index) => {
        const pairRoom = pairRooms.get(email);
        if (!pairRoom) return [];
        const person = personForEmail(state.people, email);
        const name = `${person?.name?.trim() || email} (simulated)`;
        const frame = simulatedStreamFrame(index, tick);
        const base = { email, name, ready: true };
        return [
          ...(isGroupThread && readyRoom
            ? [{ ...base, to: [selfEmail.toLowerCase()], html: "", ids: [readyRoom] }]
            : []),
          { ...base, to: [selfEmail.toLowerCase()], html: frame.html, sent: frame.sent, ids: [pairRoom] },
        ];
      });
      setSimulatedStreams(entries);
    };
    publish();
    const timer = window.setInterval(() => {
      tick += 1;
      publish();
    }, 650);
    return () => {
      window.clearInterval(timer);
      setSimulatedStreams([]);
    };
  }, [simulatedPeers, pairRooms, readyRoom, isGroupThread, selfEmail, state.people]);
  const scroller = useRef<HTMLDivElement>(null);
  const forwardScroller = useRef<HTMLDivElement>(null);
  const composerDock = useRef<HTMLDivElement>(null);
  // Docked attachment preview: the stage is the layer the preview portals into,
  // under the composer dock, so drafting continues while it is open.
  const [previewStage, setPreviewStage] = useState<HTMLElement | null>(null);
  const [previewCount, setPreviewCount] = useState(0);
  const setPreviewOpen = useCallback((open: boolean) => {
    setPreviewCount((count) => Math.max(0, count + (open ? 1 : -1)));
  }, []);
  const previewDock = useMemo<PreviewDock>(
    () => ({ container: previewStage, setOpen: setPreviewOpen }),
    [previewStage, setPreviewOpen],
  );
  useLayoutEffect(() => {
    const dock = composerDock.current;
    const pane = dock?.closest<HTMLElement>(".thread-pane");
    if (!dock || !pane) return;
    let lastCover: number | null = null;
    const apply = () => {
      const paneBox = pane.getBoundingClientRect();
      const dockBox = dock.getBoundingClientRect();
      const cover = Math.max(0, Math.ceil(paneBox.bottom - dockBox.top));
      // 0 leaves the last line under the sheet. 64 leaves a large hole. 32 clears the line.
      pane.style.setProperty("--composer-cover", `${cover + 32}px`);
      // Docked preview reserve: the modal card must end above the summary
      // peek + composer, measured against the WINDOW (the overlay is
      // fixed inset-0; the pane is inset from the window, so pane-relative
      // cover alone let the card slide under the dock).
      //
      // Peek geometry is never measured from the strip's rect: hover/pin
      // lifts it (translateY -32px) while its padding-bottom shrinks
      // 32px → 10px, so the strip's top only nets ~10px up and its box
      // resizes through the 200ms transition. Measuring the rect (even
      // with a lift correction) made the scroll clearance and the
      // preview reserve change mid-hover — the spacer shrank, the
      // bottom re-pin fired, and the thread scrolled under the cursor.
      // Instead clearance follows the strip's rendered line count
      // (data-lines, 100px one line / 118px two): it changes only when a
      // summary loads or rewraps, never on hover/pin. Before the strip
      // mounts the one-line value is reserved (skeleton is one line);
      // off/dismissed returns to normal.
      const peek = dock.querySelector<HTMLElement>(".summary-peek");
      const peekCover = summaryPeekCover(
        threadSummary.enabled,
        threadSummary.state.dismissed,
        Number(peek?.dataset.lines ?? 1),
      );
      // Reserve for the LIFTED strip top (cover + 1px above the dock)
      // whenever the strip is present, so hovering never resizes the
      // card either.
      const top = peek ? dockBox.top - (peekCover + 1) : dockBox.top;
      const reserve =
        previewCount > 0 && !prefs.composerDuringPreview
          ? 20
          : Math.max(0, Math.ceil(window.innerHeight - top)) + 16;
      pane.style.setProperty("--preview-reserve-bottom", `${reserve}px`);
      // Both scrollers share the dock: the subthread (forwardScroller) sits
      // under the same composer + peek, so its last message needs the same
      // clearance and the same re-pin when that clearance changes.
      const coverTotal = cover + 32 + peekCover;
      const parked = [scroller.current, forwardScroller.current].filter(
        (el): el is HTMLDivElement =>
          el != null && el.scrollHeight - el.scrollTop - el.clientHeight < 4,
      );
      pane.style.setProperty("--summary-peek-cover", `${peekCover}px`);
      if (coverTotal !== lastCover) {
        // Clearance changed under a reader parked at the bottom: keep the
        // last message pinned above the strip instead of sliding under it.
        for (const el of parked) {
          requestAnimationFrame(() => {
            el.scrollTop = el.scrollHeight;
          });
        }
      }
      lastCover = coverTotal;
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(dock);
    // The peek mounts/unmounts inside the dock without resizing it.
    let peekObserved: HTMLElement | null = null;
    const watchPeek = () => {
      const peek = dock.querySelector<HTMLElement>(".summary-peek");
      if (peek === peekObserved) return;
      if (peekObserved) observer.unobserve(peekObserved);
      peekObserved = peek;
      if (peek) observer.observe(peek);
      apply();
    };
    watchPeek();
    const mutations = new MutationObserver((records) => {
      // Strip mount/unmount is a direct childList change on the dock;
      // line-count changes arrive as data-lines attributes. Ignore the
      // composer's own subtree churn (typing) entirely.
      const relevant = records.some(
        (record) =>
          record.type === "attributes" ||
          (record.type === "childList" && record.target === dock),
      );
      if (!relevant) return;
      watchPeek();
      apply();
    });
    mutations.observe(dock, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-lines"],
    });
    window.addEventListener("resize", apply);
    return () => {
      observer.disconnect();
      mutations.disconnect();
      window.removeEventListener("resize", apply);
      pane.style.removeProperty("--composer-cover");
      pane.style.removeProperty("--preview-reserve-bottom");
      pane.style.removeProperty("--summary-peek-cover");
    };
    // threadSummary.enabled/dismissed drive the peek scroll clearance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversation.id, threadSummary.enabled, threadSummary.state.dismissed, previewCount, prefs.composerDuringPreview]);
  const [suggestedHTML, setSuggestedHTML] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [forwardPanel, setForwardPanel] = useState<{ sourceIDs: string[] } | null>(null);
  const [forwardArmed, setForwardArmed] = useState(false);
  const [forwardLift, setForwardLift] = useState(false);
  const [forwardClosing, setForwardClosing] = useState(false);
  const [forwardMotion, setForwardMotion] = useState(false);
  const liftGen = useRef(0);
  const closingForward = useRef(false);
  const liftTimer = useRef<number | undefined>(undefined);
  const motionTimer = useRef<number | undefined>(undefined);
  const scrollHold = useRef<(() => void) | null>(null);
  const userTookMainScroll = useRef(false);
  const stickToBottom = useRef(true);
  const blockResizePin = useRef(false);
  /** The reader moved up. Mail updates must not pull the pane back to the latest message. */
  const userDetached = useRef(false);
  const readingAnchor = useRef<{ key: string; offset: number } | null>(null);
  const lastScrollTop = useRef(0);
  const programmaticScroll = useRef(false);
  const scrollPinGen = useRef(0);
  /** True for the first frames of an open, so a browser scroll reset is not a reader move. */
  const openGuard = useRef(false);
  const detachFromBottom = (el: HTMLElement) => {
    userDetached.current = true;
    stickToBottom.current = false;
    blockResizePin.current = true;
    releaseAnchor(el);
  };
  const assignScrollTop = (el: HTMLElement, top: number) => {
    programmaticScroll.current = true;
    const gen = ++scrollPinGen.current;
    el.scrollTop = top;
    lastScrollTop.current = el.scrollTop;
    // The scroll event is delivered after this call. Keep the flag until then.
    requestAnimationFrame(() => {
      if (scrollPinGen.current === gen) programmaticScroll.current = false;
    });
  };
  const captureReadingAnchor = (el: HTMLElement) => {
    const rows = el.querySelectorAll<HTMLElement>("[data-motion-row]");
    readingAnchor.current = pickScrollAnchor(el, rows, (node) => node.getAttribute("data-motion-row"));
  };
  const restoreReadingPlace = (el: HTMLElement) => {
    const saved = readingAnchor.current;
    if (!saved) return;
    applyAnchor(el, { kind: "element", key: saved.key, offset: saved.offset }, (key) =>
      el.querySelector<HTMLElement>(`[data-motion-row="${CSS.escape(key)}"]`),
    );
  };
  const forwardOpenRef = useRef(false);
  forwardOpenRef.current = forwardPanel != null;
  const showForward = (sourceIDs: string[]) => {
    // A second click on the subthread that is already open must not replay the lift.
    if (forwardPanel && !closingForward.current && sameForwardSources(forwardPanel.sourceIDs, sourceIDs)) return;
    window.clearTimeout(liftTimer.current);
    window.clearTimeout(motionTimer.current);
    scrollHold.current?.();
    scrollHold.current = null;
    closingForward.current = false;
    liftGen.current += 1;
    stickToBottom.current = false;
    blockResizePin.current = true;
    userTookMainScroll.current = false;
    setForwardArmed(false);
    setForwardLift(false);
    setForwardClosing(false);
    setForwardMotion(false);
    setForwardPanel({ sourceIDs });
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setForwardArmed(true);
      setForwardLift(true);
    }
  };
  const openForward = (scope: "message" | "latest" | "thread", message?: Message) => {
    const picked = pickForwardMessages(conversation.id, scope, message);
    if (picked.length === 0) return;
    showForward(picked.map((item) => item.id));
  };
  const forwardLiftRef = useRef(false);
  forwardLiftRef.current = forwardLift;
  const closeForward = () => {
    window.clearTimeout(liftTimer.current);
    scrollHold.current?.();
    scrollHold.current = null;
    closingForward.current = true;
    liftGen.current += 1;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused.closest(".composer-wrap")) focused.blur();
    if (!forwardLiftRef.current) {
      setForwardLift(false);
      setForwardArmed(false);
      setForwardPanel(null);
      closingForward.current = false;
      return;
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setForwardLift(false);
      setForwardArmed(false);
      setForwardPanel(null);
      closingForward.current = false;
      return;
    }
    const before = shotForwardChrome();
    const main = document.querySelector<HTMLElement>(".thread-pane:not(.is-inactive) .thread-depth-main");
    const stage = main?.closest<HTMLElement>(".thread-stage");
    const seam = stage?.querySelector<HTMLElement>(".forward-break.is-open-target");
    const heldVisual = stage && seam
      ? seam.getBoundingClientRect().top - stage.getBoundingClientRect().top
      : null;
    const frozen = { top: main?.scrollTop ?? 0 };
    stickToBottom.current = false;
    blockResizePin.current = true;
    const holdScroll = () => {
      if (userTookMainScroll.current) return;
      if (main && main.scrollTop !== frozen.top) main.scrollTop = frozen.top;
    };
    main?.addEventListener("scroll", holdScroll);
    const releaseScroll = () => {
      main?.removeEventListener("scroll", holdScroll);
      if (scrollHold.current === releaseScroll) scrollHold.current = null;
    };
    scrollHold.current = releaseScroll;
    // Drop the open-only size before the slide. The bar stays put, then lands
    // on the closed letter instead of stopping high and snapping down.
    userTookMainScroll.current = false;
    window.clearTimeout(motionTimer.current);
    motionTimer.current = window.setTimeout(() => setForwardMotion(false), 500);
    flushSync(() => {
      setForwardClosing(true);
      setForwardMotion(true);
    });
    if (main) {
      const maxScroll = Math.max(0, main.scrollHeight - main.clientHeight);
      if (main.scrollTop > maxScroll) main.scrollTop = maxScroll;
      frozen.top = main.scrollTop;
    }
    const split = stage?.querySelector<HTMLElement>(".thread-split-above");
    // An unsent line is not part of the letter. Take it out of the layout before
    // the return is measured, so the slide lands where the thread will rest.
    if (seam?.classList.contains("is-pending")) releasePendingForwardLine(seam);
    if (stage && seam && split && heldVisual != null) {
      split.style.transition = "none";
      const layoutVisible = seamVisibleY(seam, stage);
      stage.style.setProperty("--split-above", `${Math.max(0, layoutVisible - heldVisual)}px`);
      void split.offsetHeight;
      split.style.transition = "";
    }
    flushSync(() => setForwardLift(false));
    playForwardChromeMorph(before, "out", 480);
    liftTimer.current = window.setTimeout(() => {
      releaseScroll();
      closingForward.current = false;
      const atEnd = main != null && threadScrolledToEnd(main);
      stickToBottom.current = atEnd;
      blockResizePin.current = !atEnd;
      setForwardClosing(false);
      setForwardPanel(null);
      setForwardArmed(false);
    }, 500);
  };
  useEffect(() => () => {
    window.clearTimeout(liftTimer.current);
    window.clearTimeout(motionTimer.current);
    scrollHold.current?.();
  }, []);
  const forwardChild = forwardPanel
    ? findForwardChild(state.conversations, conversation.id, forwardPanel.sourceIDs)
    : null;
  const forwardKey = forwardPanel ? forwardDraftID(conversation.id, forwardPanel.sourceIDs) : null;
  const composerID = forwardLift ? (forwardChild?.id ?? forwardKey ?? conversation.id) : conversation.id;
  const attachDrop = useAttachmentDrop(composerID, {
    files: true,
    drive: true,
    stay: forwardLift,
    readers: () => driveReadersRef.current(),
    onLanded: () => {
      setAttachLanded(true);
      window.clearTimeout(landedTimer.current);
      landedTimer.current = window.setTimeout(() => setAttachLanded(false), 320);
    },
  });
  const savedForwardSeams = listForwardThreads(state.conversations, conversation.id).flatMap((thread) => {
    const sourceIDs = thread.forwardSourceIDs ?? [];
    const afterID = latestForwardMessageID(messages, sourceIDs);
    if (!afterID) return [];
    const names = thread.participantEmails
      .filter((email) => !selfEmails.has(email.toLowerCase()))
      .map((email) => personForEmail(state.people, email)?.name || email.split("@")[0] || email);
    const kind = sourceIDs.length > 1 ? "thread" : "message";
    const who = names.join(", ");
    const label = who ? `Forwarded ${kind} to ${who}` : `Forwarded ${kind}`;
    const reply = forwardReplyFace(thread, state.messages[thread.id] ?? [], state.people, selfEmails);
    return [{ id: thread.id, sourceIDs, afterID, label, reply }];
  });
  const openSeamID = forwardPanel ? latestForwardMessageID(messages, forwardPanel.sourceIDs) : null;
  // A new forward has no sent thread yet. The slide still needs a bar on the last included message.
  const forwardSeams =
    forwardPanel && openSeamID && !savedForwardSeams.some((seam) => seam.afterID === openSeamID)
      ? [
          ...savedForwardSeams,
          {
            id: forwardKey ?? `open:${openSeamID}`,
            sourceIDs: forwardPanel.sourceIDs,
            afterID: openSeamID,
            label: forwardPanel.sourceIDs.length > 1 ? "Forwarded thread" : "Forwarded message",
            reply: null,
            pending: true,
          },
        ]
      : savedForwardSeams;
  const forwardLoadKey = useMemo(
    () => listForwardThreads(state.conversations, conversation.id).map((thread) => thread.id).join("|"),
    [state.conversations, conversation.id],
  );
  const forwardNoteCount = useMemo(() => {
    if (!forwardLoadKey) return 0;
    return forwardLoadKey.split("|").reduce((sum, id) => sum + (state.messages[id]?.length ?? 0), 0);
  }, [forwardLoadKey, state.messages]);
  useEffect(() => {
    if (!forwardLoadKey) return;
    const api = desktopAPI();
    if (!api) return;
    for (const id of forwardLoadKey.split("|")) void api.hydrateThread(id);
  }, [forwardLoadKey]);
  const [forwardNotesReadyFor, setForwardNotesReadyFor] = useState<string | null>(null);
  useEffect(() => {
    let cancel = false;
    const api = desktopAPI();
    const finish = () => {
      if (!cancel) setForwardNotesReadyFor(conversation.id);
    };
    // A snippet can look like a forward, then the full letter replaces it.
    // A settled body can draw the rule now. A body that is still coming waits for the fetch.
    if (!api || !threadNeedsWarm(messages)) {
      finish();
      return () => {
        cancel = true;
      };
    }
    void api.hydrateThread(conversation.id).finally(() => {
      requestAnimationFrame(finish);
    });
    return () => {
      cancel = true;
    };
  }, [conversation.id]);
  useLayoutEffect(() => {
    const el = forwardScroller.current;
    if (!el || !forwardPanel || closingForward.current) return;
    let followBottom = true;
    const pin = () => {
      if (!followBottom) return;
      el.scrollTop = el.scrollHeight;
    };
    const release = () => {
      followBottom = false;
    };
    const onKey = (event: KeyboardEvent) => {
      if (isThreadScrollKey(event)) release();
    };
    pin();
    const observer = new ResizeObserver(pin);
    observer.observe(el);
    const stop = window.setTimeout(() => observer.disconnect(), 780);
    el.addEventListener("wheel", release, { passive: true });
    el.addEventListener("touchmove", release, { passive: true });
    el.addEventListener("keydown", onKey);
    return () => {
      observer.disconnect();
      window.clearTimeout(stop);
      el.removeEventListener("wheel", release);
      el.removeEventListener("touchmove", release);
      el.removeEventListener("keydown", onKey);
    };
  }, [forwardPanel, forwardLift, forwardChild?.id, forwardNoteCount]);
  useEffect(() => {
    if (!forwardMotion) return;
    const main = scroller.current;
    const stage = main?.closest<HTMLElement>(".thread-stage");
    if (!main || !stage) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) return;
      const hit = event.target;
      if (!(hit instanceof Element)) return;
      const pane = threadScrollPane(hit, stage);
      if (!pane || pane.scrollHeight <= pane.clientHeight + 1) return;
      if (pane.classList.contains("thread-depth-main")) {
        userTookMainScroll.current = true;
        if (wheelDeltaY(event, pane.clientHeight) < 0 && pane.scrollTop > 0) detachFromBottom(pane);
      }
      pane.scrollTop += wheelDeltaY(event, pane.clientHeight);
      event.preventDefault();
    };
    stage.addEventListener("wheel", onWheel, { capture: true, passive: false });
    return () => stage.removeEventListener("wheel", onWheel, { capture: true });
  }, [forwardMotion]);
  useLayoutEffect(() => {
    const workspace = document.querySelector<HTMLElement>(".thread-workspace");
    if (!workspace) return;
    if (!forwardLift) {
      workspace.style.removeProperty("--forward-drop-top");
      workspace.querySelectorAll<HTMLElement>(".thread-pane").forEach((pane) => pane.style.removeProperty("--forward-drop-top"));
      return;
    }
    const place = () => {
      const bar = document.querySelector<HTMLElement>(".thread-pane:not(.is-inactive) .forward-break.is-return");
      if (!bar) return;
      const barBox = bar.getBoundingClientRect();
      const top = barBox.bottom - workspace.getBoundingClientRect().top + 8;
      workspace.style.setProperty("--forward-drop-top", `${Math.max(0, Math.round(top))}px`);
      const pane = bar.closest<HTMLElement>(".thread-pane");
      if (pane) {
        const paneTop = barBox.bottom - pane.getBoundingClientRect().top + 8;
        pane.style.setProperty("--forward-drop-top", `${Math.max(0, Math.round(paneTop))}px`);
      }
    };
    place();
    const bar = document.querySelector<HTMLElement>(".thread-pane:not(.is-inactive) .forward-break.is-return");
    if (!bar) return;
    const observer = new ResizeObserver(place);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      workspace.style.removeProperty("--forward-drop-top");
      bar.closest<HTMLElement>(".thread-pane")?.style.removeProperty("--forward-drop-top");
    };
  }, [forwardLift]);
  useEffect(() => {
    liftGen.current += 1;
    window.clearTimeout(motionTimer.current);
    setForwardMotion(false);
    if (getForwardOpenRequest()?.parentID === conversation.id) return;
    setForwardPanel(null);
    setForwardArmed(false);
    setForwardLift(false);
  }, [conversation.id]);
  useEffect(() => {
    if (!active) return;
    setForwardOpenParent(forwardPanel ? conversation.id : null);
    if (!forwardLift) {
      setForwardListFocus(null);
      return () => {
        setForwardOpenParent(null);
        setForwardListFocus(null);
      };
    }
    setForwardListFocus(forwardChild?.id ?? null);
    return () => {
      setForwardOpenParent(null);
      setForwardListFocus(null);
    };
  }, [active, forwardPanel, forwardLift, forwardChild?.id, conversation.id]);
  useEffect(() => {
    if (!forwardLift || !forwardChild?.unread) return;
    actions().markRead(forwardChild.id);
  }, [forwardLift, forwardChild?.id, forwardChild?.unread]);
  const forwardNav = useSyncExternalStore(subscribeForwardOpen, getForwardNavigation, getForwardNavigation);
  const forwardRequest = forwardNav.open;
  const showForwardRef = useRef(showForward);
  showForwardRef.current = showForward;
  const closeForwardRef = useRef(closeForward);
  closeForwardRef.current = closeForward;
  useEffect(() => {
    if (forwardNav.closeParentID !== conversation.id || !forwardOpenRef.current) return;
    if (!consumeForwardClose(conversation.id)) return;
    closeForwardRef.current();
  }, [forwardNav, conversation.id]);
  useEffect(() => {
    if (!forwardRequest || forwardRequest.parentID !== conversation.id) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      if (!alive) return;
      const taken = consumeForwardOpen(conversation.id);
      if (taken?.length) showForwardRef.current(taken);
    }, 0);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [forwardRequest, conversation.id]);
  const workspaceFind = useWorkspaceFind();
  const findOpen = workspaceFind.open;
  const findQuery = workspaceFind.query;
  const [expandedBranchIDs, setExpandedBranchIDs] = useState<Set<string>>(new Set());
  const [expandedDigestIDs, setExpandedDigestIDs] = useState<Set<string>>(new Set());
  const [headerMenu, setHeaderMenu] = useState<{
    x: number;
    y: number;
    returnTo: HTMLElement | null;
    submenu?: string | null;
  } | null>(null);
  const [headerProfile, setHeaderProfile] = useState<{
    person: Person;
    anchor: DOMRect;
    returnFocus: HTMLElement;
  } | null>(null);
  const [rawView, setRawView] = useState<{
    message: Message;
    section: RawSection;
    returnTo: HTMLElement | null;
  } | null>(null);
  const [threadRaw, setThreadRaw] = useState<{
    section: RawSection;
    returnTo: HTMLElement | null;
  } | null>(null);
  const [threadView, setThreadView] = useState<"messages" | "files">(() => (filesPreview().rail ? "files" : "messages"));
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const [popActionsSlot, setPopActionsSlot] = useState<HTMLElement | null>(null);
  const [chromeActionsSlot, setChromeActionsSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (popThreadQuery()) {
      setPopActionsSlot(document.getElementById("shell-pop-actions"));
      setChromeActionsSlot(null);
      return;
    }
    if (canDragPane || !active) {
      setChromeActionsSlot(null);
      return;
    }
    setChromeActionsSlot(document.getElementById("shell-thread-actions"));
  }, [active, canDragPane]);
  useEffect(() => {
    registerHeaderConversationMenu(conversation.id, (anchor, seed) => {
      const point = headerMenuPoint(anchor);
      setHeaderMenu({ x: point.x, y: point.y, returnTo: anchor, submenu: seed?.submenu ?? null });
    });
    return () => {
      registerHeaderConversationMenu(conversation.id, null);
    };
  }, [conversation.id]);
  const threadFiles = useUniqueThreadFiles(messages);
  const dedupeIndex = useThreadDedupe(messages, isHiddenAttachmentChip);
  const accountEmail = state.account?.email.toLowerCase();
  // Stable context value: a people-map change elsewhere must not re-render
  // every bubble through context. The closures read the latest people.
  const peopleRef = useRef(state.people);
  peopleRef.current = state.people;
  const dedupeValue = useMemo(
    () => ({
      index: dedupeIndex,
      firstName: (email: string) => givenNameFrom(personForEmail(peopleRef.current, email)?.name ?? email),
      label: (email: string) =>
        accountEmail === email.toLowerCase() ? "You" : (personForEmail(peopleRef.current, email)?.name ?? email),
    }),
    [dedupeIndex, accountEmail],
  );
  const revealIn = useCallback((messageID: string, attachmentID: string) => {
    setThreadView("messages");
    window.setTimeout(() => {
      const root = scroller.current?.querySelector<HTMLElement>(`[data-message-id="${messageID}"]`);
      // A repeat has no card of its own, so a jump to it lands on its "(hidden)" button instead.
      const target =
        root?.querySelector<HTMLElement>(`[data-attach-id="${attachmentID}"]`) ??
        root?.querySelector<HTMLElement>(".bubble-hidden-btn") ??
        root?.querySelector<HTMLElement>(".bubble");
      if (!root || !target) return;
      clearPendingReveal(messageID, attachmentID);
      target.scrollIntoView({ block: "center", behavior: "auto" });
      target.classList.add("is-revealed");
      window.setTimeout(() => target.classList.remove("is-revealed"), 2200);
    }, 60);
  }, []);
  useEffect(() => onRevealAttachment(revealIn), [revealIn]);
  // A jump from search opens the thread and asks for the reveal in the same breath. If this thread
  // was not mounted yet, or its messages arrived a moment later, the request is still waiting here.
  useEffect(() => {
    if (!active) return;
    const waiting = pendingRevealFor((id) => messages.some((message) => message.id === id));
    if (waiting) revealIn(waiting.messageID, waiting.attachmentID);
  }, [active, messages, revealIn]);
  useEffect(() => {
    if (!threadFiles.length) setThreadView("messages");
  }, [threadFiles.length]);
  // The Files view reads top-down (its filter is pinned to the top), so it opens at the top. The
  // conversation sits on the composer, so going back puts it where it was.
  const messagesScrollTop = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (threadView === "files") {
      messagesScrollTop.current = el.scrollTop;
      detachFromBottom(el);
      assignScrollTop(el, 0);
      return;
    }
    if (messagesScrollTop.current !== null) {
      assignScrollTop(el, messagesScrollTop.current);
      messagesScrollTop.current = null;
      if (threadScrolledToEnd(el)) {
        userDetached.current = false;
        stickToBottom.current = true;
        blockResizePin.current = false;
      } else {
        captureReadingAnchor(el);
      }
    }
  }, [threadView]);
  useEffect(() => {
    if (!active) return;
    const onCommand = (event: Event) => {
      const name = (event as CustomEvent<ThreadCommand>).detail;
      if (name === "rename") {
        const heading = document.querySelector<HTMLElement>(".thread-pane:not(.is-inactive) .thread-heading h2");
        openRenameDialog(conversation.id, heading);
        return;
      }
      if (name === "reset-title") {
        actions().renameConversation(conversation.id, null);
        return;
      }
      if (name === "toggle-files") {
        if (!threadFiles.length) return;
        setThreadView((view) => (view === "files" ? "messages" : "files"));
        return;
      }
      if (name === "grok" || name === "muse" || name === "slack" || name === "linear" || name === "ticktick") {
        document
          .querySelector<HTMLButtonElement>(
            `.thread-pane:not(.is-inactive) [data-${name}-opener], #shell-thread-actions [data-${name}-opener], #shell-pop-actions [data-${name}-opener]`,
          )
          ?.click();
      }
    };
    window.addEventListener(THREAD_COMMAND, onCommand as EventListener);
    return () => window.removeEventListener(THREAD_COMMAND, onCommand as EventListener);
  }, [active, conversation.id, threadFiles.length]);

  const peopleList = useMemo(() => Object.values(state.people), [state.people]);
  // Timeline names only involve this thread's senders/recipients, who are all
  // in the narrowed people record; an unrelated contact change keeps `items`.
  const names = useMemo(
    () => namesFromPeople(shownState.people, selfEmails),
    [shownState.people, selfEmails],
  );
  const items = useMemo(
    () =>
      timelineItems(messages, names).map((item) =>
        item.kind === "message" ? { ...item, id: sentMessageRenderKey(item.message.id) } : item,
      ),
    [messages, names],
  );
  const presentedAll = useMemo(
    () => presentTimeline(items, digestMinCount(prefs.threadRunStyle, prefs.threadAutoDigest)),
    [items, prefs.threadRunStyle, prefs.threadAutoDigest],
  );
  // Build the rows on screen first. Older and newer rows mount when the reader scrolls to them.
  const [extraOlder, setExtraOlder] = useState(0);
  const [extraNewer, setExtraNewer] = useState(0);
  const [boundThreadID, setBoundThreadID] = useState(conversation.id);
  if (boundThreadID !== conversation.id) {
    setBoundThreadID(conversation.id);
    setAttachLanded(false);
    setSuggestedHTML(null);
    setSuggesting(false);
    setDismissed(false);
    setDrafting(false);
    setDraftError(null);
    setForwardPanel(null);
    setForwardArmed(false);
    setForwardLift(false);
    setForwardClosing(false);
    setForwardMotion(false);
    setForwardNotesReadyFor(null);
    setExpandedBranchIDs(new Set());
    setExpandedDigestIDs(new Set());
    setHeaderMenu(null);
    setHeaderProfile(null);
    setRawView(null);
    setThreadRaw(null);
    setThreadView(filesPreview().rail ? "files" : "messages");
    setExtraOlder(0);
    setExtraNewer(0);
  }
  const showAllRows = findOpen || searchQuery.trim().length > 0;
  const openRange = threadOpenRange(presentedAll.length, -1);
  const seamIndex = forwardPanel
    ? presentedAll.findIndex((item) => forwardPanel.sourceIDs.some((id) => presentedHasMessage(item, id)))
    : -1;
  const visibleRange = includeRow(
    {
      start: showAllRows ? 0 : Math.max(0, openRange.start - extraOlder),
      end: showAllRows ? presentedAll.length : Math.min(presentedAll.length, openRange.end + extraNewer),
    },
    showAllRows ? -1 : seamIndex,
  );
  const rangeStart = visibleRange.start;
  const rangeEnd = visibleRange.end;
  const presented = useMemo(
    () => (rangeStart === 0 && rangeEnd === presentedAll.length ? presentedAll : presentedAll.slice(rangeStart, rangeEnd)),
    [presentedAll, rangeStart, rangeEnd],
  );
  const windowRef = useRef({ start: rangeStart, end: rangeEnd, length: presentedAll.length });
  windowRef.current = { start: rangeStart, end: rangeEnd, length: presentedAll.length };
  const growing = useRef(false);
  const currentHit =
    workspaceFind.current?.conversationID === conversation.id ? workspaceFind.current : null;
  const openScrollPending = useRef<{
    threadID: string;
    done: boolean;
  } | null>(null);
  const placedCount = useRef(0);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const markOpenPlaced = () => {
    const pending = openScrollPending.current;
    if (pending) pending.done = true;
    placedCount.current = messagesRef.current.length;
  };
  const findOpenRef = useRef(findOpen);
  findOpenRef.current = findOpen;
  const filesViewRef = useRef(false);
  filesViewRef.current = threadView === "files";
  // Each open starts with an empty pending value. This pass runs once.
  // Later mail updates see done and leave the scroll position alone.
  if (openScrollPending.current?.threadID !== conversation.id) {
    openScrollPending.current = {
      threadID: conversation.id,
      done: false,
    };
    stickToBottom.current = true;
    blockResizePin.current = false;
    userDetached.current = false;
    openGuard.current = true;
    readingAnchor.current = null;
    lastScrollTop.current = 0;
  }
  const motion = useThreadMotion({
    threadID: conversation.id,
    presented,
    scroller,
    stickToBottom,
    findOpen,
    filesView: threadView === "files",
    isOwn: (message) => isOwnMessage(message, selfEmails),
    readingAnchor,
  });

  const searchTerms = useMemo(() => {
    if (findOpen && findQuery.trim()) return EMPTY_SEARCH_TERMS;
    return searchHighlightTerms(searchQuery);
  }, [findOpen, findQuery, searchQuery]);

  useEffect(() => {
    void loadThreadMotion().catch(() => {});
  }, []);

  useLayoutEffect(() => {
    if (searchTerms.length === 0) return;
    const mark = scroller.current?.querySelector("mark.thread-find");
    if (!mark) return;
    const box = scroller.current?.getBoundingClientRect();
    const markBox = mark.getBoundingClientRect();
    if (box && markBox.top >= box.top && markBox.bottom <= box.bottom) return;
    stickToBottom.current = false;
    mark.scrollIntoView({ block: "center" });
  }, [conversation.id, searchTerms]);

  const personSeed = useRef(personPreview()).current;
  useLayoutEffect(() => {
    if (personSeed.mode === "off" || personSeed.surface !== "thread") return;
    const root = scroller.current;
    if (!root) return;
    const opener = personPreviewOpener(root, personSeed);
    if (!opener) return;
    stickToBottom.current = false;
    opener.scrollIntoView({ block: "center", inline: "nearest" });
    if (personSeed.mode === "return") {
      restoreContextMenuFocus(opener);
      return;
    }
    opener.click();
  }, [conversation.id, personSeed]);

  const attachSeed = useRef(attachPreview()).current;
  useLayoutEffect(() => {
    if (attachSeed.mode === "off") return;
    const root = scroller.current;
    if (!root) return;
    const opener = attachPreviewOpener(root, attachSeed);
    if (!opener) return;
    stickToBottom.current = false;
    opener.scrollIntoView({ block: "center", inline: "nearest" });
    if (attachSeed.mode === "return") {
      restoreContextMenuFocus(opener);
      return;
    }
    opener.click();
  }, [conversation.id, attachSeed]);

  const htmlSeed = useRef(htmlPreview()).current;
  useLayoutEffect(() => {
    if (htmlSeed.mode === "off") return;
    const root = scroller.current;
    if (!root) return;
    const opener = htmlPreviewOpener(root);
    if (!opener) return;
    stickToBottom.current = false;
    opener.scrollIntoView({ block: "center", inline: "nearest" });
    if (htmlSeed.mode === "return") {
      restoreContextMenuFocus(opener);
      return;
    }
    opener.click();
  }, [conversation.id, htmlSeed]);

  const rawSeed = useRef(rawPreview()).current;
  useLayoutEffect(() => {
    if (rawSeed.mode !== "return") return;
    const root = scroller.current;
    if (!root) return;
    const opener = rawPreviewOpener(root);
    if (!opener) return;
    stickToBottom.current = false;
    opener.scrollIntoView({ block: "center", inline: "nearest" });
    restoreContextMenuFocus(opener);
  }, [conversation.id, rawSeed]);

  useLayoutEffect(() => {
    const pending = openScrollPending.current;
    const el = scroller.current;
    const openingForward = forwardOpenRef.current || getForwardOpenRequest()?.parentID === conversation.id;
    if (!el || findOpenRef.current || openingForward) {
      if (openingForward && pending?.threadID === conversation.id) markOpenPlaced();
      return;
    }
    if (personSeed.mode !== "off" && personSeed.surface === "thread") return;
    if (attachSeed.mode !== "off") return;
    if (htmlSeed.mode !== "off") return;
    if (rawSeed.mode !== "off" && rawSeed.mode !== "return") return;
    if (bodyPending) return;
    if (!pending || pending.threadID !== conversation.id) return;
    // Motion may have pinned this commit already. The open pass owns the scroll until it finishes.
    releaseAnchor(el);
    if (userDetached.current) {
      markOpenPlaced();
      openGuard.current = false;
      return;
    }

    const newest = messages.at(-1);
    if (!newest) return;
    if (pending.done && threadScrolledToEnd(el)) return;
    markOpenPlaced();
    stickToBottom.current = true;
    blockResizePin.current = false;
    userDetached.current = false;
    assignScrollTop(el, el.scrollHeight);
  }, [
    conversation.id,
    expandedDigestIDs,
    expandedBranchIDs,
    presented,
    items,
    messages,
    bodyPending,
    personSeed,
    attachSeed,
    htmlSeed,
    rawSeed,
  ]);

  // The browser can drop scrollTop to 0 after the layout pin, once the new rows are painted.
  // Pin again after that paint, then drop the guard so a real scroll-up stays put.
  useEffect(() => {
    if (bodyPending || filesViewRef.current || findOpenRef.current) return;
    const pin = () => {
      const node = scroller.current;
      if (!node || !openGuard.current || userDetached.current || !stickToBottom.current) return;
      assignScrollTop(node, node.scrollHeight);
    };
    pin();
    let second = 0;
    const first = requestAnimationFrame(() => {
      pin();
      second = requestAnimationFrame(() => {
        pin();
        openGuard.current = false;
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [conversation.id, bodyPending, presented, messages.length]);

  const rangeAnchor = useRef({ threadID: conversation.id, start: rangeStart, height: 0 });
  useLayoutEffect(() => {
    const el = scroller.current;
    growing.current = false;
    if (!el) return;
    if (threadView === "files") {
      rangeAnchor.current = { threadID: conversation.id, start: rangeStart, height: el.scrollHeight };
      return;
    }
    const pending = openScrollPending.current;
    const opening = Boolean(pending && pending.threadID === conversation.id && !pending.done);
    const prev = rangeAnchor.current;
    // A new thread is not older rows of the previous one. Its height must not move the pin.
    const startChanged = prev.threadID === conversation.id && rangeStart !== prev.start && prev.height > 0;
    const followBottom =
      shouldFollowThreadGrowth({
        placed: pending?.done === true,
        placedCount: placedCount.current,
        messageCount: messages.length,
      }) &&
      !opening &&
      !anchorHeld(el) &&
      !forwardOpenRef.current &&
      shouldPinThreadOnResize({
        stickToBottom: stickToBottom.current,
        blockResizePin: blockResizePin.current,
        findOpen: findOpenRef.current,
      });
    if (followBottom) {
      assignScrollTop(el, el.scrollHeight);
    } else if (!anchorHeld(el)) {
      if (startChanged) {
        assignScrollTop(el, el.scrollTop + (el.scrollHeight - prev.height));
      } else if (!opening && !stickToBottom.current) {
        restoreReadingPlace(el);
      }
    }
    rangeAnchor.current = { threadID: conversation.id, start: rangeStart, height: el.scrollHeight };
    if (openScrollPending.current?.done) placedCount.current = messages.length;
  }, [rangeStart, rangeEnd, presented, conversation.id, threadView, messages.length]);

  // Park the return bar from layout, not from the screen position. A transform is already
  // applied while the subthread is open, and the letter below the bar can still grow.
  useLayoutEffect(() => {
    if (!forwardPanel || closingForward.current) return;
    const stage = scroller.current?.closest<HTMLElement>(".thread-stage");
    const pinScroll = !userDetached.current && !userTookMainScroll.current;
    if (!stage || !parkForwardSeam(stage, pinScroll)) return;
    if (forwardLift || forwardArmed) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    setForwardArmed(true);
  }, [forwardPanel, forwardArmed, forwardLift, messages, presented]);

  useEffect(() => {
    if (!forwardPanel || !forwardArmed || forwardLift || closingForward.current) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const gen = liftGen.current;
    const frame = window.requestAnimationFrame(() => {
      if (liftGen.current !== gen) return;
      const stage = scroller.current?.closest<HTMLElement>(".thread-stage");
      if (!stage || !parkForwardSeam(stage)) return;
      const before = shotForwardChrome();
      setForwardLift(true);
      window.clearTimeout(motionTimer.current);
      userTookMainScroll.current = false;
      setForwardMotion(true);
      motionTimer.current = window.setTimeout(() => setForwardMotion(false), 500);
      window.requestAnimationFrame(() => {
        if (liftGen.current !== gen) return;
        playForwardChromeMorph(before, "in", 480);
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [forwardPanel, forwardArmed, forwardLift]);

  useEffect(() => {
    const main = scroller.current;
    const inner = main?.firstElementChild;
    if (!forwardPanel || !main || !(inner instanceof HTMLElement)) return;
    const stage = main.closest<HTMLElement>(".thread-stage");
    if (!stage) return;
    const observer = new ResizeObserver((entries) => {
      if (closingForward.current || !stage.classList.contains("is-lifted")) return;
      const stageResized = entries.some((entry) => entry.target === stage);
      const innerResized = entries.some((entry) => entry.target === inner);
      // The letter can still grow. Keep its bottom seated.
      if (innerResized && !userTookMainScroll.current && !userDetached.current) {
        parkForwardSeam(stage, true);
        return;
      }
      // Composer recipient rows change the stage height. Re-park the bar only.
      // Do not scroll, or the red return line follows the composer.
      if (stageResized) parkForwardSeam(stage, false);
    });
    observer.observe(stage);
    observer.observe(inner);
    return () => observer.disconnect();
  }, [forwardPanel]);


  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let scrolling = false;
    let scrollIdle = 0;
    let scrollFrame = 0;
    const flushScroll = () => {
      scrollFrame = 0;
      if (programmaticScroll.current || isApplyingAnchor()) {
        lastScrollTop.current = el.scrollTop;
        return;
      }
      const top = el.scrollTop;
      // A thread switch can drop the scroller back to the top after the pin.
      // That jump is not the reader. Put the newest messages back in view.
      if (openGuard.current && stickToBottom.current && !userDetached.current && top < 280) {
        assignScrollTop(el, el.scrollHeight);
        return;
      }
      const distance = el.scrollHeight - el.clientHeight - top;
      const movedUp = top < lastScrollTop.current - 1;
      lastScrollTop.current = top;
      if (movedUp) releaseAnchor(el);
      const next = settleThreadStick({
        distanceFromBottom: distance,
        movedUp,
        detached: userDetached.current,
      });
      userDetached.current = next.detached;
      stickToBottom.current = next.stickToBottom;
      blockResizePin.current = next.blockResizePin;
      if (next.detached) {
        const pending = openScrollPending.current;
        if (pending?.threadID === conversation.id) markOpenPlaced();
        captureReadingAnchor(el);
      } else if (next.stickToBottom) {
        readingAnchor.current = null;
        releaseAnchor(el);
      }
      noteThreadScrolling(el);
      scrolling = true;
      window.clearTimeout(scrollIdle);
      scrollIdle = window.setTimeout(() => {
        scrolling = false;
        pinIfStuck();
      }, THREAD_SCROLL_IDLE_MS);
      if (growing.current) return;
      const pane = windowRef.current;
      if (top < 280 && pane.start > 0 && !filesViewRef.current) {
        holdVisibleRow(el);
        growing.current = true;
        setExtraOlder((count) => count + THREAD_OPEN_ROWS);
        return;
      }
      if (pane.end < pane.length && distance < 280) {
        growing.current = true;
        setExtraNewer((count) => count + THREAD_OPEN_ROWS);
      }
    };
    const onScroll = () => {
      if (scrollFrame) return;
      scrollFrame = window.requestAnimationFrame(flushScroll);
    };
    const holdVisibleRow = (root: HTMLElement) => {
      const rows = [...root.querySelectorAll<HTMLElement>("[data-motion-row]")];
      const anchor = pickViewportAnchor(root, rows, (node) => node.getAttribute("data-motion-row"));
      if (!anchor) return;
      detachFromBottom(root);
      holdAnchor(
        root,
        { kind: "element", key: anchor.key, offset: anchor.offset },
        700,
        (key) => root.querySelector<HTMLElement>(`[data-motion-row="${CSS.escape(key)}"]`),
      );
    };
    const revealOlder = (delta: number) => {
      if (filesViewRef.current || growing.current || delta >= -6) return;
      const pane = windowRef.current;
      if (pane.start <= 0) return;
      if (el.scrollTop + delta > 48) return;
      holdVisibleRow(el);
      growing.current = true;
      setExtraOlder((count) => count + THREAD_OPEN_ROWS);
    };
    const onWheel = (event: WheelEvent) => {
      noteThreadScrolling(el);
      const stage = el.closest<HTMLElement>(".thread-stage");
      const pane = event.target instanceof Element && stage ? threadScrollPane(event.target, stage) : el;
      const delta = wheelDeltaY(event, el.clientHeight);
      if (pane === el && delta < 0 && el.scrollTop > 0) detachFromBottom(el);
      if (pane === el) revealOlder(delta);
      if (stage?.classList.contains("is-motion")) userTookMainScroll.current = true;
    };
    const onKey = (event: KeyboardEvent) => {
      if (!isThreadScrollKey(event)) return;
      if (
        (event.key === "ArrowUp" || event.key === "PageUp" || event.key === "Home") &&
        el.scrollTop > 0
      ) {
        detachFromBottom(el);
      }
      if (el.closest(".thread-stage")?.classList.contains("is-motion")) userTookMainScroll.current = true;
    };
    const onTouchMove = () => {
      // Stop a bottom hold before the touch scroll lands. The scroll event detaches if it moved up.
      releaseAnchor(el);
    };
    const pinIfStuck = () => {
      if (scrolling || filesViewRef.current || anchorHeld(el)) return;
      if (forwardOpenRef.current && !userDetached.current && !userTookMainScroll.current) return;
      if (
        shouldPinThreadOnResize({
          stickToBottom: stickToBottom.current,
          blockResizePin: blockResizePin.current,
          findOpen: findOpenRef.current,
        })
      ) {
        assignScrollTop(el, el.scrollHeight);
        return;
      }
      if (
        !shouldFollowThreadGrowth({
          placed: openScrollPending.current?.done === true,
          placedCount: placedCount.current,
          messageCount: messagesRef.current.length,
        })
      ) {
        return;
      }
      placedCount.current = messagesRef.current.length;
      if (!stickToBottom.current) restoreReadingPlace(el);
    };
    lastScrollTop.current = el.scrollTop;
    const inner = el.firstElementChild;
    const ro = new ResizeObserver(pinIfStuck);
    ro.observe(el);
    if (inner instanceof HTMLElement) ro.observe(inner);
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    el.addEventListener("keydown", onKey);
    el.addEventListener("load", pinIfStuck, true);
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("keydown", onKey);
      el.removeEventListener("load", pinIfStuck, true);
      window.cancelAnimationFrame(scrollFrame);
      window.clearTimeout(scrollIdle);
      window.clearTimeout(threadScrollIdle);
      threadScrolling = false;
      el.classList.remove("is-scrolling");
    };
  }, [conversation.id]);

  useEffect(() => {
    if (!active) return;
    const ids = sharedTypingIds(typingKeys);
    const who = {
      email: state.account?.email ?? "",
      name: state.account?.displayName ?? "",
    };
    // Live typing: announce ready while this thread is open and visible;
    // send draft text only while the composer is focused, only to ready
    // (opted-in) visible To/Cc addressees, one pairwise room each. Blur,
    // hiding, pause, and thread switch clear; sending flips the stream to
    // `sent` with the final text so receivers hold the ghost in place
    // until the real message lands (25s, inside their 30s timeout).
    // Simulated peers are never streamed to.
    let focused = Boolean(
      composerDock.current && document.activeElement && composerDock.current.contains(document.activeElement),
    );
    let throttle: number | undefined;
    const send = () => {
      window.clearTimeout(throttle);
      throttle = undefined;
      const visible = document.visibilityState !== "hidden";
      const draftHtml = sanitizeStreamHtml(streamDraftHtml(getReplyDraft(conversation.id)));
      const ownSendActive = messages.some(
        (message) => state.queuedSendIDs.includes(message.id) || state.justSentSendIDs.includes(message.id),
      );
      if (draftHtml) {
        lastStreamDraftRef.current = draftHtml;
        sentStreamHoldRef.current = null;
      } else if (lastStreamDraftRef.current && ownSendActive && !sentStreamHoldRef.current) {
        sentStreamHoldRef.current = { html: lastStreamDraftRef.current, until: Date.now() + 25_000 };
      } else if (!ownSendActive && !sentStreamHoldRef.current) {
        lastStreamDraftRef.current = "";
      }
      const sentHtml =
        !draftHtml && sentStreamHoldRef.current && Date.now() < sentStreamHoldRef.current.until
          ? sentStreamHoldRef.current.html
          : "";
      const streams =
        visible && liveTyping && streamParticipants && !forwardPanel && !noReplyThread
          ? [
              ...(isGroupThread && readyRoom
                ? [{ id: readyRoom, to: otherParticipants, ready: true, html: "" }]
                : []),
              ...readyPeers.slice(0, STREAM_PEER_CAP).flatMap((peer) => {
                const pairRoom = pairRooms.get(peer);
                if (!pairRoom) return [];
                const mayStream =
                  focused && audience.includes(peer) && !simulatedPeers.includes(peer);
                const holdForPeer = Boolean(sentHtml && audience.includes(peer) && !simulatedPeers.includes(peer));
                return [
                  {
                    id: pairRoom,
                    to: [peer],
                    ready: true,
                    html: mayStream ? draftHtml : holdForPeer ? sentHtml : "",
                    sent: holdForPeer,
                  },
                ];
              }),
              // 1:1: announce ready on the pair room even before the
              // counterpart is ready, so they can discover us.
              ...(!isGroupThread && otherParticipants.length === 1 && !readyPeers.includes(otherParticipants[0]!) && pairRooms.get(otherParticipants[0]!)
                ? [
                    {
                      id: pairRooms.get(otherParticipants[0]!)!,
                      to: [otherParticipants[0]!],
                      ready: true,
                      html: "",
                      sent: false,
                    },
                  ]
                : []),
            ]
          : [];
      reportTyping(visible ? ids : [], visible && draftHasText && ids.length > 0, who, streams);
    };
    const schedule = () => {
      if (throttle !== undefined) return;
      throttle = window.setTimeout(send, STREAM_THROTTLE_MS);
    };
    const onDraftChange = (id: string) => {
      if (id !== conversation.id) return;
      // A cleared draft (send, discard) retracts the ghost at once.
      if (!getReplyDraft(id)) send();
      else schedule();
    };
    const onFocusIn = (event: FocusEvent) => {
      const inside = Boolean(
        composerDock.current && event.target instanceof Node && composerDock.current.contains(event.target),
      );
      if (inside === focused) return;
      focused = inside;
      send();
    };
    const onFocusOut = (event: FocusEvent) => {
      if (!focused) return;
      const next = event.relatedTarget;
      if (next instanceof Node && composerDock.current?.contains(next)) return;
      focused = false;
      send();
    };
    const onWindowBlur = () => {
      if (!focused) return;
      focused = false;
      send();
    };
    send();
    const unsubscribeDraft = replyDrafts.subscribeChange(onDraftChange);
    document.addEventListener("visibilitychange", send);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      window.clearTimeout(throttle);
      unsubscribeDraft();
      document.removeEventListener("visibilitychange", send);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, [
    active,
    conversation.id,
    draftHasText,
    typingKeys,
    state.account?.email,
    state.account?.displayName,
    liveTyping,
    streamParticipants,
    otherParticipants,
    audience.join(","),
    isGroupThread,
    readyRoom,
    pairRooms,
    readyPeers.join(","),
    simulatedPeers.join(","),
    forwardPanel,
    noReplyThread,
    messages,
    state.queuedSendIDs.join(","),
    state.justSentSendIDs.join(","),
  ]);

  useEffect(() => {
    if (!active) return;
    return () =>
      reportTyping([], false, { email: state.account?.email ?? "", name: state.account?.displayName ?? "" }, []);
  }, [active, conversation.id, state.account?.email, state.account?.displayName]);

  useEffect(() => {
    setSuggestedHTML(null);
    setSuggesting(false);
    setDismissed(false);
    setDraftError(null);
    const firstUnread = firstUnreadMessageId(messages, allMessages);
    const digest = firstUnread ? digestContaining(firstUnread, presented) : null;
    const branch = firstUnread ? runContaining(firstUnread, items) : null;
    setExpandedBranchIDs(branch && branch.entries.length >= 3 ? new Set([branch.id]) : new Set());
    setExpandedDigestIDs(digest ? new Set([digest.id]) : new Set());
    setThreadView(filesPreview().rail ? "files" : "messages");
    setThreadRaw(null);
    if (rawSeed.mode === "off" || rawSeed.mode === "return") {
      setRawView(null);
      return;
    }
    const root = scroller.current;
    const opener = root ? rawPreviewOpener(root) : null;
    const messageId = opener?.closest("[data-message-id]")?.getAttribute("data-message-id");
    const message = messages.find((item) => item.id === messageId);
    if (!opener || !message) {
      setRawView(null);
      return;
    }
    let section = rawPreviewSection(rawSeed);
    if (section === "html" && !fullHtmlBody(message)) section = "headers";
    setRawView({ message, section, returnTo: opener });
  }, [conversation.id]);

  useEffect(() => {
    if (workspaceFind.current?.conversationID !== conversation.id) return;
    if (threadView === "files") setThreadView("messages");
  }, [workspaceFind.current?.conversationID, workspaceFind.index, conversation.id, threadView]);

  useEffect(() => {
    if (!currentHit) return;
    const digest = digestContaining(currentHit.messageID, presented);
    if (digest) {
      setExpandedDigestIDs((prev) => {
        if (prev.has(digest.id)) return prev;
        const next = new Set(prev);
        next.add(digest.id);
        return next;
      });
    }
    const run = runContaining(currentHit.messageID, items);
    if (run && run.entries.length >= 3) {
      setExpandedBranchIDs((prev) => {
        if (prev.has(run.id)) return prev;
        const next = new Set(prev);
        next.add(run.id);
        return next;
      });
    }
    const mark = scroller.current?.querySelector("mark.thread-find.is-current");
    const target = mark ?? scroller.current?.querySelector(`[data-message-id="${currentHit.messageID}"]`);
    target?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [currentHit?.messageID, currentHit?.field, currentHit?.occurrence, items, presented]);

  useEffect(() => {
    const onCopy = (e: ClipboardEvent) => {
      if (isTypingTarget(e.target)) return;
      const root = scroller.current;
      const sel = document.getSelection();
      if (!root || !sel || sel.isCollapsed) return;
      if (!selectionTouchesNode(sel, root)) return;
      const raw = document.querySelector(".raw-sheet");
      if (raw && sel.anchorNode && raw.contains(sel.anchorNode)) return;

      const ids = messageIdsTouchingSelection(root, sel);
      if (ids.length === 0) return;
      if (ids.length === 1 && selectionIsInsideMessageText(root, sel, ids[0]!)) return;

      const byID = new Map(messages.map((message) => [message.id, message]));
      const entries = ids.flatMap((id) => {
        const message = byID.get(id);
        if (!message) return [];
        return [
          {
            name: copySenderName(state, message),
            sentAt: message.sentAt,
            body: copyVisibleBody(message),
          },
        ];
      });
      if (entries.length === 0) return;
      e.preventDefault();
      e.clipboardData?.setData("text/plain", formatCopiedTranscript(entries));
    };
    document.addEventListener("copy", onCopy);
    return () => document.removeEventListener("copy", onCopy);
  }, [messages, state.people, state.account]);

  useEffect(() => {
    if (!active || !replySuggestionsEnabled || !state.draftReplyAvailable || dismissed) {
      setSuggestedHTML(null);
      setSuggesting(false);
      return;
    }
    if (draftHasText) return;
    const last = messages.at(-1);
    if (!last || isOwnMessage(last, selfEmails)) {
      setSuggestedHTML(null);
      setSuggesting(false);
      return;
    }
    if (messages.some((message) => message.isPartial)) return;
    let cancelled = false;
    setSuggesting(true);
    setSuggestedHTML(null);
    void generateReply(state, conversation, messages, "")
      .then((html) => {
        if (!cancelled) setSuggestedHTML(html);
      })
      .catch(() => {
        if (!cancelled) setSuggestedHTML(null);
      })
      .finally(() => {
        if (!cancelled) setSuggesting(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    conversation.id,
    conversation.subject,
    messages.length,
    messages.at(-1)?.id,
    state.draftReplyAvailable,
    replySuggestionsEnabled,
    dismissed,
    active,
  ]);

  const showsSuggestion =
    active &&
    replySuggestionsEnabled &&
    state.draftReplyAvailable &&
    !dismissed &&
    !draftHasText &&
    Boolean(messages.at(-1) && !isOwnMessage(messages.at(-1)!, selfEmails)) &&
    (suggesting || Boolean(suggestedHTML));

  const runDraft = async () => {
    if (drafting || !draftedRepliesEnabled || noReplyThread) return;
    setDrafting(true);
    setDraftError(null);
    try {
      const base = getReplyDraft(conversation.id);
      const html = await generateReply(state, conversation, messages, base);
      // CAS: edits made while the AI was writing win; never clobber them.
      if (!setReplyDraftIfUnchanged(conversation.id, base, html)) {
        setDraftError("You edited while that drafted, so your text was kept.");
        return;
      }
      void desktopAPI()?.nerdCounter?.("ai_draft_inserted").catch(() => undefined);
      setDismissed(true);
    } catch (error) {
      setDraftError(error instanceof Error ? error.message : "Couldn’t draft a reply.");
    } finally {
      setDrafting(false);
    }
  };

  const toggleBranch = useCallback((run: BranchRun) => {
    if (run.entries.length < 3) return;
    setExpandedBranchIDs((prev) => {
      const next = new Set(prev);
      if (next.has(run.id)) next.delete(run.id);
      else next.add(run.id);
      return next;
    });
  }, []);

  const openHeaderProfile = useCallback((person: Person, opener: HTMLElement) => {
    const cluster = opener.closest<HTMLElement>(".thread-people") ?? opener;
    const face =
      cluster.querySelector<HTMLElement>(`[data-person-email="${CSS.escape(person.email)}"]`) ?? opener;
    const rect = profileAnchorRect(face);
    if (!rect) return;
    setHeaderProfile({ person, anchor: rect, returnFocus: opener });
  }, []);

  const toggleDigest = useCallback((id: string) => {
    setExpandedDigestIDs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  // Stable row callbacks, so memoized TimelineRow/Bubble can actually skip.
  // The wrappers read the latest closure through a ref where the underlying
  // action depends on pane state (forward panel, forward child).
  const openForwardRef = useRef(openForward);
  openForwardRef.current = openForward;
  const stableOnForward = useCallback(
    (message: Message, scope?: "latest" | "thread") => {
      openForwardRef.current(scope ?? "message", message);
    },
    [],
  );
  const stableOnViewRaw = useCallback(
    (message: Message, section: RawSection, returnTo?: HTMLElement | null) => {
      setRawView({ message, section, returnTo: returnTo ?? null });
    },
    [],
  );
  const stableOnReply = useCallback(
    (message: Message, mode: "reply" | "replyAll") => {
      replyAround(getState().account?.email, conversation.id, message, mode);
    },
    [conversation.id],
  );
  const stableOnFork = useCallback(
    (run: BranchRun) => actions().forkBranch(run, conversation.id),
    [conversation.id],
  );
  const forwardReplyRef = useRef<(message: Message, mode: "reply" | "replyAll") => void>(() => {});
  forwardReplyRef.current = (message, mode) => {
    if (forwardChild) replyAround(state.account?.email, forwardChild.id, message, mode);
    else {
      allowReplyFieldFocus();
      requestAnimationFrame(() => document.querySelector<HTMLElement>(".composer-editor")?.focus());
    }
  };
  const stableForwardReply = useCallback(
    (message: Message, mode: "reply" | "replyAll") => forwardReplyRef.current(message, mode),
    [],
  );

  useLayoutEffect(() => {
    threadMotionRuntime()?.flushExpandMotion(scroller.current);
  }, [expandedBranchIDs, expandedDigestIDs]);
  const findQueryActive = findOpen ? findQuery : "";
  const replyMode = addressingCustomized ? inferReplyMode(addressing, room) : "replyAll";
  const childOthers = forwardChild
    ? uniquedEmails(
        forwardChild.participantEmails.filter((email) => !selfEmails.has(email.toLowerCase())),
      )
    : [];
  const forwardAddressing = forwardChild
    ? Object.hasOwn(state.replyToEmailsByThread, forwardChild.id)
      ? {
          to: uniquedEmails(state.replyToEmailsByThread[forwardChild.id] ?? []),
          cc: uniquedEmails(state.replyCcByThread?.[forwardChild.id] ?? []),
          bcc: uniquedEmails(state.replyBccByThread?.[forwardChild.id] ?? []),
        }
      : { to: childOthers, cc: [] as string[], bcc: [] as string[] }
    : forwardKey
      ? {
          to: uniquedEmails(state.replyToEmailsByThread[forwardKey] ?? []),
          cc: uniquedEmails(state.replyCcByThread?.[forwardKey] ?? []),
          bcc: uniquedEmails(state.replyBccByThread?.[forwardKey] ?? []),
        }
      : addressing;
  const childAddressingCustomized = forwardChild
    ? Object.hasOwn(state.replyToEmailsByThread, forwardChild.id)
    : false;
  const forwardReplyMode = forwardChild
    ? childAddressingCustomized
      ? inferReplyMode(forwardAddressing, childOthers)
      : "replyAll"
    : "forward";
  const composerAddressing = forwardLift ? forwardAddressing : addressing;
  driveReadersRef.current = () =>
    driveReaders(composerAddressing.to, composerAddressing.cc).map((email) => {
      const known = personForEmail(state.people, email);
      const name = givenNameFrom(known?.name?.trim() || email);
      return {
        email,
        name: name || email,
        pictureURL: known?.pictureURL,
        initials: known?.initials,
        color: known?.color,
      };
    });
  const zoomPeople = forwardPanel
    ? uniquedEmails([...composerAddressing.to, ...composerAddressing.cc])
        .filter((email) => !selfEmails.has(email.toLowerCase()))
        .map((email) => {
          const known = personForEmail(state.people, email);
          if (known) return known;
          const name = email.split("@")[0] || email;
          return { name, email, initials: initialsFrom(name), color: "gray" as const };
        })
    : others;
  const sendForwardNote = (followUp?: ModifiedSendFollowUp) => {
    if (!forwardPanel || !forwardKey || forwardChild) return;
    const note = outgoingPlainText(getReplyDraft(forwardKey));
    actions().sendForward({
      parentID: conversation.id,
      sourceIDs: forwardPanel.sourceIDs,
      to: composerAddressing.to,
      cc: composerAddressing.cc,
      bcc: composerAddressing.bcc,
      note,
      draftID: forwardKey,
      followUp,
    });
    replyDrafts.clear(forwardKey);
  };
  const threadActions = (
    <div className="thread-actions">
      {threadFiles.length > 0 ? (
        <button
          className={threadView === "files" ? "icon-btn is-on" : "icon-btn"}
          type="button"
          title={threadView === "files" ? "Show messages" : "Show attachments"}
          aria-pressed={threadView === "files"}
          onClick={() => setThreadView((view) => (view === "files" ? "messages" : "files"))}
        >
          <Icon name="frame" />
        </button>
      ) : null}
      <TodoToggle conversationID={conversation.id} />
      <PluginHeaderButtons conversation={conversation} messages={messages} state={shownState} />
      <button
        ref={moreBtnRef}
        className={headerMenu ? "icon-btn thread-more is-on" : "icon-btn thread-more"}
        type="button"
        data-thread-action="more"
        title="Conversation actions"
        aria-label="Conversation actions"
        aria-haspopup="menu"
        aria-expanded={Boolean(headerMenu)}
        onClick={(event) => {
          event.stopPropagation();
          const button = moreBtnRef.current;
          if (!button) return;
          const point = headerMenuPoint(button);
          setHeaderMenu((open) => (open ? null : { ...point, returnTo: button }));
        }}
      >
        <Icon name="more" />
      </button>
    </div>
  );

  const startPaneDrag = (event: { button: number; currentTarget: HTMLElement; clientX: number; clientY: number; nativeEvent: PointerEvent }) => {
    if (!canDragPane || event.button !== 0) return;
    const handle = event.currentTarget.getBoundingClientRect();
    // Clone the list row/pin cell as the ghost when it is rendered; without
    // one, beginSplitDrag falls back to the simplified title/snippet card.
    const sourceEl = listCardElement(conversation.id);
    const card = sourceEl?.getBoundingClientRect() ?? null;
    const width = Math.round(card?.width ?? Math.max(handle.width, 160));
    const height = Math.round(card?.height ?? Math.max(handle.height, 28));
    beginSplitDrag(
      {
        conversationID: conversation.id,
        title,
        snippet: snippet(messages),
        width,
        height,
        offsetX: Math.min(Math.max(event.clientX - handle.left, 12), width - 12),
        offsetY: Math.min(Math.max(height / 2, 8), height - 6),
        sourceEl,
      },
      event.nativeEvent,
    );
  };

  return (
    <DedupeContext.Provider value={dedupeValue}>
    <SearchTermsProvider terms={searchTerms}>
    <ForwardNotesReady.Provider value={forwardNotesReadyFor === conversation.id}>
    <PreviewDockContext.Provider value={previewDock}>
    <section
      className={[
        active ? "thread-pane" : "thread-pane is-inactive",
        forwardLift ? "is-forward-open" : "",
        splitSource ? "is-split-source" : "",
        attachDrop.over ? "is-attach-drop" : "",
        attachDrop.file && !attachDrop.invalid ? "is-os-file-drag" : "",
        attachLanded ? "is-attach-landed" : "",
        previewCount > 0 ? "is-preview-open" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      aria-busy={bodyPending ? true : undefined}
      data-thread-run={prefs.threadRunStyle}
      data-thread-density={prefs.threadDensity}
      data-msg-preview={prefs.messagePreviewLength}
      data-pane-id={dataPaneId ?? conversation.id}
      data-slot={slot}
      {...(restIndex != null && restIndex >= 0 ? { "data-rest": restIndex } : {})}
      onPointerDown={() => onActivate?.()}
      onDragEnter={attachDrop.onDragEnter}
      onDragOver={attachDrop.onDragOver}
      onDragLeave={attachDrop.onDragLeave}
      onDrop={attachDrop.onDrop}
      onContextMenu={(event) => {
        const hit = event.target;
        if (!(hit instanceof Element)) return;
        if (hit.closest(".bubble-row, .thread-header, .composer-dock, input, textarea, [contenteditable='true'], [data-z8l-menu]")) return;
        event.preventDefault();
        setHeaderMenu({
          x: event.clientX,
          y: event.clientY,
          returnTo: moreBtnRef.current,
        });
      }}
    >
      <header
        className={
          prefs.layoutMode === "single" && active && !popThreadQuery()
            ? "thread-header is-single-pane"
            : "thread-header"
        }
        onContextMenu={(e) => {
          const sel = document.getSelection();
          const subject = e.currentTarget.querySelector(".thread-subject");
          if (sel && !sel.isCollapsed && subject && sel.anchorNode && subject.contains(sel.anchorNode)) return;
          e.preventDefault();
          setHeaderMenu({
            x: e.clientX,
            y: e.clientY,
            returnTo: contextMenuReturnTarget(e.currentTarget) ?? moreBtnRef.current,
          });
        }}
      >
        {forwardPanel ? null : prefs.layoutMode === "single" && active && !popThreadQuery() ? (
          <button
            type="button"
            className="thread-single-back-btn"
            onClick={() => {
              actions().backToMailboxList();
              window.requestAnimationFrame(() => focusSelectedListRow());
            }}
          >
            <ArrowLeft size={14} strokeWidth={2} aria-hidden />
            <span>{mailboxBackLabel(navState.nav, navState.gmailLabels, prefs.inboxSortMode, searchQuery)}</span>
            <span className="thread-single-back-hint" aria-hidden>
              Esc
            </span>
          </button>
        ) : null}
        <div
          className="thread-heading"
          onPointerDown={canDragPane ? startPaneDrag : undefined}
        >
          {forwardPanel || forwardClosing ? (
            <span
              className={canDragPane ? "thread-kicker thread-kicker-swap thread-subject-handle" : "thread-kicker thread-kicker-swap"}
              title={canDragPane ? "Drag to move this pane" : undefined}
              onPointerDown={startPaneDrag}
            >
              <span className="thread-kicker-swap-inner">Thread</span>
            </span>
          ) : conversation.invite && conversation.invite.state !== "reply" ? (
            <span
              className={canDragPane ? "thread-kicker thread-subject-handle" : "thread-kicker"}
              title={canDragPane ? "Drag to move this pane" : undefined}
              onPointerDown={startPaneDrag}
            >
              Invitation
            </span>
          ) : null}
          <h2>
            {canDragPane ? (
              <span className="thread-subject-grip" title="Drag to move this pane" aria-hidden onPointerDown={startPaneDrag} />
            ) : null}
            {conversation.forkParentID ? <Icon name="fork" size={14} /> : null}
            {renaming ? (
              <ThreadRenameField id={conversation.id} value={title} />
            ) : (
            <span
              className="thread-subject"
              title="Double-click to rename"
              onDoubleClick={(e) => {
                e.stopPropagation();
                openRenameDialog(conversation.id, e.currentTarget);
              }}
            >
              <HighlightedText text={title} terms={searchTerms} />
            </span>
            )}
            {renaming ? null : <SubjectCopyButton text={title} />}
          </h2>
          {forwardPanel || forwardClosing ? (
            <p className="thread-with thread-with-swap">
              <span className="thread-with-swap-inner">{headerPeopleLabel(others)}</span>
            </p>
          ) : (
            <p className="thread-with">{headerPeopleLabel(others)}</p>
          )}
        </div>
        <div className="thread-people-swap">
          <HeaderPeople
            people={others}
            empty="Just you"
            pose={forwardLift ? "away" : null}
            terms={searchTerms}
            onOpen={openHeaderProfile}
          />
          {forwardPanel ? (
            <HeaderPeople
              people={zoomPeople}
              empty="Add people below"
              pose={forwardLift ? null : "under"}
              terms={searchTerms}
              onOpen={openHeaderProfile}
            />
          ) : null}
        </div>
        {popActionsSlot
          ? createPortal(threadActions, popActionsSlot)
          : chromeActionsSlot
            ? createPortal(threadActions, chromeActionsSlot)
            : threadActions}
      </header>
      <UnsubscribeBar conversation={conversation} messages={messages} state={shownState} />
      <div
        ref={setPreviewStage}
        className={[
          "thread-stage",
          forwardPanel ? "has-sub" : "",
          forwardPanel && (forwardArmed || forwardLift) ? "is-armed" : "",
          forwardPanel && forwardLift ? "is-lifted" : "",
          forwardPanel && forwardClosing ? "is-closing" : "",
          forwardMotion ? "is-motion" : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
      <div ref={scroller} className={bodyPending ? "thread-scroll thread-depth-main is-body-pending" : "thread-scroll thread-depth-main"}>
        <div className="thread-scroll-inner">
          {bodyPending ? (
            <ThreadBodySkeleton />
          ) : (
          <>
          {threadView === "files" ? (
            <>
              <ReviewDetail state={shownState} conversationId={conversation.id} />
              <ThreadAttachmentRail
                files={threadFiles}
                senderName={(email) =>
                  personForEmail(state.people, email)?.name ?? email
                }
              />
            </>
          ) : (
          renderSplitTimeline({
            lead: (
              <>
                <ReviewDetail state={shownState} conversationId={conversation.id} />
                <ThreadStartHeader
                  conversation={conversation}
                  selfEmails={selfEmails}
                  onOpenProfile={openHeaderProfile}
                />
                {rangeStart > 0 && !showAllRows ? (
                  <button
                    type="button"
                    className="ghost-chip thread-earlier"
                    onClick={() => setExtraOlder((count) => count + THREAD_OPEN_ROWS)}
                  >
                    Earlier messages
                  </button>
                ) : null}
              </>
            ),
            entries: motion.entries,
            seams: forwardSeams,
            openSeamID,
            lifted: forwardLift,
            row: (entry) => (
              <TimelineRow
                key={entry.key}
                item={entry.item}
                motionKey={entry.key}
                state={shownState}
                expandedBranchIDs={expandedBranchIDs}
                expandedDigestIDs={expandedDigestIDs}
                findQuery={findQueryActive}
                findHit={findOpen ? currentHit : null}
                runStyle={prefs.threadRunStyle}
                compact={prefs.threadDensity === "compact"}
                onToggle={toggleBranch}
                onToggleDigest={toggleDigest}
                onFork={conversation.forkParentID ? undefined : stableOnFork}
                onReply={stableOnReply}
                onForward={stableOnForward}
                onViewRaw={stableOnViewRaw}
                replacedGhostIds={replacedGhostIds}
              />
            ),
            onOpen: showForward,
            onClose: closeForward,
            typers: (
              <TypingPresenceList
                key="typing-presence"
                compact={prefs.threadDensity === "compact"}
                runStyle={prefs.threadRunStyle}
                items={[
                  ...typers
                    .filter(
                      (typer) =>
                        !liveStreams.some(
                          (stream) =>
                            stream.html &&
                            !stream.sent &&
                            stream.email.toLowerCase() === typer.email.toLowerCase(),
                        ) &&
                        !heldGhostState.held.some(
                          (ghost) => ghost.email === typer.email.toLowerCase(),
                        ),
                    )
                    .map((typer) => ({
                      key: typer.email.toLowerCase(),
                      person: personForTyper(state, typer),
                      label: typerLabel(typer),
                      streamHtml: undefined,
                      held: false,
                    })),
                  ...liveStreams
                    .filter((stream) => stream.html && !stream.sent)
                    .map((stream) => ({
                      key: `stream-${stream.email.toLowerCase()}`,
                      person: personForTyper(state, stream),
                      label: typerLabel(stream),
                      streamHtml: stream.html,
                      held: false,
                    })),
                  // Held sent ghosts (state) plus sent streams not yet in
                  // state this render, same key as the live ghost so the
                  // row never remounts or disappears between phases.
                  ...[
                    ...heldGhostState.held.map((ghost) => ({
                      email: ghost.email,
                      name: ghost.name,
                      html: ghost.html,
                    })),
                    ...liveStreams
                      .filter(
                        (stream) =>
                          stream.sent &&
                          stream.html &&
                          !heldGhostState.held.some(
                            (ghost) => ghost.email === stream.email.toLowerCase(),
                          ),
                      )
                      .map((stream) => ({ email: stream.email.toLowerCase(), name: stream.name, html: stream.html })),
                  ].map((ghost) => ({
                    key: `stream-${ghost.email}`,
                    person: personForTyper(state, ghost),
                    label: typerLabel(ghost),
                    streamHtml: ghost.html,
                    held: true,
                  })),
                ]}
              />
            ),
          })
          )}
          </>
          )}
        </div>
        <NewMessagePill count={motion.pill} label={motion.pillLabel} onJump={motion.jumpToLatest} />
        <div className="thread-scroll-end" aria-hidden="true" />
      </div>
      {forwardPanel ? (
        <div ref={forwardScroller} className="thread-scroll thread-depth-sub">
          <div className="thread-scroll-inner">
            <ForwardMessages
              parentID={conversation.id}
              sourceIDs={forwardPanel.sourceIDs}
              childID={forwardChild?.id ?? null}
              state={shownState}
              compact={prefs.threadDensity === "compact"}
              runStyle={prefs.threadRunStyle}
              findQuery={findQueryActive}
              findHit={findOpen ? currentHit : null}
              onReply={stableForwardReply}
              onViewRaw={stableOnViewRaw}
            />
          </div>
          {/* Same composer + peek clearance spacer as the main scroller:
              without it the subthread's last message cannot scroll clear
              of the dock. */}
          <div className="thread-scroll-end" aria-hidden="true" />
        </div>
      ) : null}
      </div>
      <div
        className={
          previewCount > 0 && !prefs.composerDuringPreview
            ? "composer-dock is-preview-composer-under"
            : "composer-dock"
        }
        ref={composerDock}
        aria-hidden={previewCount > 0 && !prefs.composerDuringPreview || undefined}
      >
      {noReplyThread ? null : <SummaryPeek summary={threadSummary} />}
      {draftError ? <div className="draft-reply-error">{draftError}</div> : null}
      {!forwardPanel && noReplyThread ? (
        <div className="composer-card composer-noreply" role="status">
          <p>
            <span className="composer-parked-kicker">No reply</span>
            <span className="composer-parked-text">{addressing.to[0] ?? "This address"} does not accept replies.</span>
          </p>
        </div>
      ) : (
      <ReplyComposer
        conversationId={composerID}
        placeholder={forwardPanel ? "Add a message" : replyPlaceholder(others)}
        sendWithoutBody={Boolean(forwardPanel && !forwardChild)}
        onSend={(followUp) => {
          if (forwardPanel && !forwardChild) sendForwardNote(followUp);
          else actions().sendReply(composerID, followUp);
        }}
        reviewKey={composerID}
        accountId={state.account?.email}
        onSendReviewed={() => {
          if (forwardPanel && !forwardChild) sendForwardNote();
          else actions().sendReviewedReply(composerID);
        }}
        scheduleHelp={scheduleHelpFor(state)}
        onScheduleLater={
          forwardPanel && !forwardChild ? undefined : (sendAt) => actions().scheduleReply(composerID, sendAt)
        }
        scheduling={state.schedulingIDs.includes(composerID)}
        hubspotDraftId={forwardChild?.id ?? conversation.id}
        onDraftReply={
          noReplyThread || !draftedRepliesEnabled || (forwardPanel && !forwardChild)
            ? undefined
            : () => void runDraft()
        }
        isDraftingReply={drafting}
        draftReplyEnabled={
          !noReplyThread &&
          draftedRepliesEnabled &&
          !(forwardPanel && !forwardChild) &&
          state.draftReplyAvailable
        }
        draftReplyHelp={state.draftReplyHelp}
        suggestionHtml={!noReplyThread && !forwardPanel && showsSuggestion ? suggestedHTML : null}
        suggestionPending={!noReplyThread && !forwardPanel && showsSuggestion && suggesting}
        onAcceptSuggestion={() => {
          if (!suggestedHTML) return;
          // CAS against empty: a suggestion never overwrites typed text.
          if (!setReplyDraftIfUnchanged(conversation.id, "", suggestedHTML)) return;
          void desktopAPI()?.nerdCounter?.("ai_draft_inserted").catch(() => undefined);
          setDismissed(true);
        }}
        people={peopleList}
        labels={state.gmailLabels}
        quotedBody={(email) => quotedBodyFrom(messages, email, state.account?.email)}
        mergeContext={{
          recipient: state.people[composerAddressing.to[0] ?? ""] ?? zoomPeople[0] ?? null,
          sender: senderPerson(state),
          subject: conversation.subject,
        }}
        pendingLabels={state.pendingLabelsByThread[composerID] ?? []}
        onPendingLabelsChange={(labels) => actions().setPendingLabels(composerID, labels)}
        pendingAttachments={state.draftAttachmentsByThread[composerID] ?? []}
        onPendingAttachmentsChange={(files) => actions().setDraftAttachments(composerID, files)}
        replyToEmails={state.replyToEmailsByThread[composerID]}
        onSolo={(person) =>
          actions().setReplyAddressing(composerID, { to: [person.email], cc: [], bcc: [] })
        }
        onReplyAll={() => {
          if (forwardChild) actions().applyReplyMode(forwardChild.id, "replyAll");
          else if (!forwardPanel) actions().applyReplyMode(conversation.id, "replyAll");
        }}
        addressing={composerAddressing}
        onAddressingChange={(next) => actions().setReplyAddressing(composerID, next)}
        focusRecipients={Boolean(forwardLift && !forwardChild)}
        focusBody={Boolean(forwardLift && forwardChild)}
        addressMotion={forwardLift ? "forward" : forwardClosing ? "back" : null}
        replyMode={forwardLift ? forwardReplyMode : replyMode}
        onForward={(scope) => {
          openForward(scope);
        }}
        onReplyModeChange={(mode) => {
          if (mode === "forward") {
            openForward("latest");
            return;
          }
          if (forwardPanel) closeForward();
          actions().applyReplyMode(conversation.id, mode);
        }}
        liveTypingControl={
          prefs.liveTyping && streamParticipants && liveTypingThreadKey && !forwardPanel && !noReplyThread
            ? {
                state: liveTypingIconState({
                  paused: liveTypingPaused,
                  readyCount: readyPeers.length,
                  streaming: draftHasText && readyAudience.length > 0,
                }),
                label: liveTypingPaused
                  ? "Live typing paused for this thread — click to resume"
                  : draftHasText && readyAudience.length > 0
                    ? `Streaming your reply to ${readyAudience.length} ready ${readyAudience.length === 1 ? "person" : "people"} — click to pause this thread`
                    : readyPeers.length > 0
                      ? `Live typing ready with ${readyPeers.length} of ${otherParticipants.length} ${otherParticipants.length === 1 ? "person" : "people"} — click to pause this thread`
                      : `Live typing on — waiting for someone to opt in (0 of ${otherParticipants.length} ready) — click to pause this thread`,
                onToggle: () =>
                  patchAppPrefs((prev) => ({
                    ...prev,
                    liveTypingPausedThreads: liveTypingPaused
                      ? prev.liveTypingPausedThreads.filter((key) => key !== liveTypingThreadKey)
                      : [...new Set([...prev.liveTypingPausedThreads, liveTypingThreadKey])],
                  })),
              }
            : null
        }
        dock="reply"
        canDiscard={Boolean(
          (forwardPanel ? false : draftHasText) ||
            state.draftAttachmentsByThread[composerID]?.length ||
            state.pendingLabelsByThread[composerID]?.length ||
            (forwardPanel ? composerAddressing.to.length > 0 : addressingCustomized),
        )}
        onDiscard={() => actions().clearReplyDraft(composerID)}
        noticeKey={forwardChild?.id ?? conversation.id}
        queueing={state.queueingSendKeys.includes(`reply:${composerID}`) || state.queueingSendKeys.includes(`schedule:${composerID}`)}
        draftSaveKey={composerID}
      />
      )}
      </div>
      {headerProfile ? (
        <PersonProfilePopover
          person={headerProfile.person}
          isSelf={false}
          align="end"
          anchor={headerProfile.anchor}
          files={uniqueFilesNow(
            messages.filter((message) => message.from.toLowerCase() === headerProfile.person.email.toLowerCase()),
          )}
          returnFocus={headerProfile.returnFocus}
          onClose={() => setHeaderProfile(null)}
        />
      ) : null}
      {headerMenu ? (
        <ContextMenu
          x={headerMenu.x}
          y={headerMenu.y}
          returnTo={headerMenu.returnTo}
          openSubmenuLabel={headerMenu.submenu}
          onClose={() => setHeaderMenu(null)}
        >
          <ConversationActionsMenu
            state={shownState}
            conversation={conversation}
            onClose={() => setHeaderMenu(null)}
            onRename={() => openRenameDialog(conversation.id, headerMenu.returnTo)}
            onOpenPicker={(kind) => {
              const anchor = headerMenu.returnTo ?? moreBtnRef.current;
              if (anchor) openThreadPicker(kind, conversation.id, anchor);
            }}
            onViewRaw={(section) => {
              setRawView(null);
              setThreadRaw({ section, returnTo: headerMenu.returnTo });
            }}
            restore={headerMenu.returnTo}
          />
        </ContextMenu>
      ) : null}
      {rawView ? (
        <RawMessageSheet
          state={shownState}
          conversation={conversation}
          message={rawView.message}
          section={rawView.section}
          focusKey={
            rawSeed.mode === "off" || rawSeed.mode === "return"
              ? rawView.section
              : (rawPreviewFocusKey(rawSeed) ?? rawView.section)
          }
          returnFocus={rawView.returnTo}
          onSection={(section) => setRawView((prev) => (prev ? { ...prev, section } : prev))}
          onClose={() => setRawView(null)}
        />
      ) : null}
      {threadRaw ? (
        <RawMessageSheet
          state={shownState}
          conversation={conversation}
          messages={messages}
          section={threadRaw.section}
          focusKey={threadRaw.section}
          returnFocus={threadRaw.returnTo}
          onSection={(section) => setThreadRaw((prev) => (prev ? { ...prev, section } : prev))}
          onClose={() => setThreadRaw(null)}
        />
      ) : null}
      {attachDrop.file ? (
        <AttachDropOverlay
          toName={personForEmail(state.people, addressing.to[0] ?? "")?.name}
          preview={attachDrop.preview}
          invalid={attachDrop.invalid}
          settling={attachDrop.settling}
          leaving={attachDrop.leaving}
          split
          hot={attachDrop.side}
          overLimit={attachDrop.preview.maxBytes > DRIVE_FILE_LIMIT}
        />
      ) : null}
    </section>
    </PreviewDockContext.Provider>
    </ForwardNotesReady.Provider>
    </SearchTermsProvider>
    </DedupeContext.Provider>
  );
}

const EMPTY_SEARCH_TERMS: readonly string[] = [];

const THREAD_SCROLL_IDLE_MS = 140;
let threadScrolling = false;
let threadScrollIdle = 0;

function noteThreadScrolling(el: HTMLElement) {
  if (!threadScrolling) {
    threadScrolling = true;
    el.classList.add("is-scrolling");
  }
  window.clearTimeout(threadScrollIdle);
  threadScrollIdle = window.setTimeout(() => {
    threadScrolling = false;
    el.classList.remove("is-scrolling");
  }, THREAD_SCROLL_IDLE_MS);
}

function translateY(node: HTMLElement): number {
  const value = getComputedStyle(node).transform;
  if (!value || value === "none") return 0;
  return new DOMMatrix(value).m42;
}

/** Distance from the stage top to the seam, with the open-state slide removed. */
function seamVisibleY(seam: HTMLElement, stage: HTMLElement): number {
  let shift = 0;
  for (let node = seam.parentElement; node && node !== stage; node = node.parentElement) {
    shift += translateY(node);
  }
  return seam.getBoundingClientRect().top - shift - stage.getBoundingClientRect().top;
}

/** An unsent return line leaves the layout before the slide is measured, and fades in place. */
function releasePendingForwardLine(seam: HTMLElement) {
  const rect = seam.getBoundingClientRect();
  if (rect.width > 1 && rect.height > 1) {
    const ghost = seam.cloneNode(true) as HTMLElement;
    ghost.classList.add("forward-break-ghost");
    ghost.style.left = `${rect.left}px`;
    ghost.style.top = `${rect.top}px`;
    ghost.style.width = `${rect.width}px`;
    ghost.style.height = `${rect.height}px`;
    document.body.appendChild(ghost);
    window.requestAnimationFrame(() => ghost.classList.add("is-out"));
    window.setTimeout(() => ghost.remove(), 520);
  }
  seam.style.margin = "0";
  seam.style.padding = "0";
  seam.style.height = "0";
  seam.style.minHeight = "0";
  seam.style.overflow = "hidden";
  seam.style.visibility = "hidden";
  seam.style.border = "0";
}

/** Bottom of the return bar in the scroller, with the open-state slide removed. */
function seamBottomInScroller(seam: HTMLElement, main: HTMLElement): number {
  let shift = 0;
  for (let node = seam.parentElement; node && node !== main; node = node.parentElement) {
    shift += translateY(node);
  }
  return seam.getBoundingClientRect().bottom - shift - main.getBoundingClientRect().top + main.scrollTop;
}

/** Keep the return bar at the bottom of the main thread, just above the composer. */
function pinSeamToBottom(seam: HTMLElement, main: HTMLElement) {
  const maxScroll = Math.max(0, main.scrollHeight - main.clientHeight);
  const seamEnd = seamBottomInScroller(seam, main);
  const atEnd = main.scrollHeight - seamEnd < 80;
  const next = atEnd ? maxScroll : Math.max(0, Math.min(maxScroll, seamEnd - main.clientHeight));
  const delta = next - main.scrollTop;
  // Open styles add a few pixels below the bar. Do not scroll that away.
  // The letter would jump up, and then the slide would start.
  if (delta > 0 && delta < 32) return;
  if (Math.abs(delta) > 1) main.scrollTop = next;
}

/** Place the return bar 12px from the top of the stage. Returns false when the bar is not laid out yet. */
function parkForwardSeam(stage: HTMLElement, pinScroll = true): boolean {
  const seam = stage.querySelector<HTMLElement>(".forward-break.is-open-target");
  const main = stage.querySelector<HTMLElement>(".thread-depth-main");
  if (!seam || !main || seam.offsetHeight < 2) return false;
  // The slide only moves the bar. The scroll stays on the bottom of the letter,
  // including while the bar is already lifted. A reader who scrolled up keeps that place.
  if (pinScroll) pinSeamToBottom(seam, main);
  const park = 12;
  const visible = seamVisibleY(seam, stage);
  stage.style.setProperty("--split-above", `${Math.max(0, visible - park)}px`);
  stage.style.setProperty("--split-below", `${Math.max(0, main.clientHeight - visible - seam.offsetHeight)}px`);
  return true;
}

function wheelDeltaY(event: WheelEvent, viewport: number) {
  if (event.deltaMode === 1) return event.deltaY * 16;
  if (event.deltaMode === 2) return event.deltaY * viewport;
  return event.deltaY;
}

/** The thread pane under the pointer. A nested scroller keeps the wheel. */
function threadScrollPane(node: Element, stage: HTMLElement): HTMLElement | null {
  let current: Element | null = node;
  while (current && current !== stage) {
    if (!(current instanceof HTMLElement)) return null;
    if (current.classList.contains("thread-depth-main") || current.classList.contains("thread-depth-sub")) return current;
    const overflowY = getComputedStyle(current).overflowY;
    if ((overflowY === "auto" || overflowY === "scroll") && current.scrollHeight > current.clientHeight + 1) return null;
    current = current.parentElement;
  }
  return null;
}

function isThreadScrollKey(event: KeyboardEvent) {
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  return event.key === "ArrowUp"
    || event.key === "ArrowDown"
    || event.key === "PageUp"
    || event.key === "PageDown"
    || event.key === "Home"
    || event.key === "End"
    || event.key === " ";
}

function threadScrolledToEnd(el: HTMLElement) {
  return el.scrollHeight - el.clientHeight - el.scrollTop <= 40;
}

function personForTyper(state: ThreadPaneState, typer: { email: string; name: string }): Person {
  const email = typer.email.toLowerCase();
  const known = state.people[email] ?? state.people[typer.email];
  if (known) return known;
  const label = typerLabel(typer);
  return {
    name: label,
    email: typer.email,
    initials: initialsFrom(label),
    color: "blue",
  };
}

/** Draft HTML for live typing; literal markdown becomes the rich text it describes. */
function streamDraftHtml(draft: string): string {
  const plain = splitSignature(previewFromHTML(draft)).body;
  const hasRichTags = /<(strong|b|em|i|u|s|strike|a|ul|ol|li|blockquote|pre|code|h[1-6])\b/i.test(draft);
  return !hasRichTags && looksLikeMarkdown(plain) ? markdownToHtml(plain) : draft;
}

type TypingPresenceItem = {
  key: string;
  person: Person;
  label: string;
  streamHtml?: string;
  /** Sent ghost held until the real message lands: no caret, no "writing". */
  held?: boolean;
};

/**
 * Typing/ghost rows enter, resize, and exit by measured height instead of
 * popping into the timeline. Removed rows are retained for the exit, so the
 * thread below slides closed; the existing stick-to-bottom pin follows the
 * gradual height change when the reader is at the tail. Reduced motion gets
 * immediate entry/exit with no height animation.
 */
function TypingPresenceList({
  items,
  compact,
  runStyle,
}: {
  items: TypingPresenceItem[];
  compact: boolean;
  runStyle: ThreadRunStyle;
}) {
  const [rendered, setRendered] = useState<Array<TypingPresenceItem & { exiting: boolean }>>([]);
  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setRendered((prev) => {
      const nextKeys = new Set(items.map((item) => item.key));
      const exiting = reduced
        ? []
        : prev
            .filter((item) => !nextKeys.has(item.key))
            .map((item) => ({ ...item, exiting: true }));
      return [...items.map((item) => ({ ...item, exiting: false })), ...exiting];
    });
    if (reduced) return;
    const timer = window.setTimeout(() => {
      setRendered((prev) => prev.filter((item) => !item.exiting));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [items]);
  return (
    <>
      {rendered.map((item) => (
        <TypingPresenceRow key={item.key} item={item} compact={compact} runStyle={runStyle} />
      ))}
    </>
  );
}

function TypingPresenceRow({
  item,
  compact,
  runStyle,
}: {
  item: TypingPresenceItem & { exiting: boolean };
  compact: boolean;
  runStyle: ThreadRunStyle;
}) {
  const innerRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const [entered, setEntered] = useState(false);
  useLayoutEffect(() => {
    const inner = innerRef.current;
    if (!inner) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const measure = () => {
      if (!item.exiting) setHeight(inner.scrollHeight);
    };
    const frame = window.requestAnimationFrame(() => {
      measure();
      setEntered(true);
    });
    if (reduced) {
      setHeight(item.exiting ? 0 : inner.scrollHeight);
      return () => window.cancelAnimationFrame(frame);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(inner);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [item.exiting, item.streamHtml, compact]);
  useEffect(() => {
    if (!item.exiting) return;
    const frame = window.requestAnimationFrame(() => setHeight(0));
    return () => window.cancelAnimationFrame(frame);
  }, [item.exiting]);
  return (
    <div
      className={`typing-presence-item${entered ? " is-entered" : ""}${item.exiting ? " is-exiting" : ""}`}
      style={{ height }}
      aria-hidden={item.exiting || undefined}
    >
      <div ref={innerRef} className="typing-presence-inner">
        <TypingBubble
          compact={compact}
          runStyle={runStyle}
          person={item.person}
          label={item.label}
          streamHtml={item.streamHtml}
          held={item.held}
        />
      </div>
    </div>
  );
}

/**
 * The streamed draft in the exact row/avatar/meta/body structure of the
 * sent message it will become — same classes, same font size and layout,
 * with opacity as the only difference. Words fade/blur in and out as the
 * stream changes (ghostBody.ts); the caret is an absolutely positioned
 * overlay at the end of the text, styled like the main composer's caret,
 * so it never moves the text it points at.
 */
function GhostBody({ html, label, held = false }: { html: string; label: string; held?: boolean }) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const caretRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const body = bodyRef.current;
    const caret = caretRef.current;
    if (!body) return;
    const placeCaret = () => {
      if (caret) positionGhostCaret(body, caret);
    };
    reconcileGhostBody(body, html, {
      reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      onLayoutChange: placeCaret,
    });
    placeCaret();
    // Solid while words are arriving, blinking once they stop — the same
    // behaviour as the native caret in the main composer.
    if (caret) for (const animation of caret.getAnimations()) animation.currentTime = 0;
  }, [html]);
  useEffect(() => {
    const body = bodyRef.current;
    const caret = caretRef.current;
    if (!body || !caret || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => positionGhostCaret(body, caret));
    observer.observe(body);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      className={held ? "bubble is-ghost is-held" : "bubble is-ghost"}
      aria-label={held ? `${label} sent a message` : `${label} is writing a message`}
    >
      <div className="message-clamp">
        <div ref={bodyRef} className="bubble-body is-html" aria-hidden />
      </div>
      {held ? null : <span ref={caretRef} className="bubble-ghost-caret" aria-hidden />}
    </div>
  );
}

const TypingBubble = memo(TypingBubbleView);
function TypingBubbleView({
  person,
  label,
  compact,
  runStyle,
  streamHtml,
  held = false,
}: {
  person: Person;
  label: string;
  compact: boolean;
  runStyle: ThreadRunStyle;
  /** Live-typing ghost text. Empty/undefined shows the typing dots. */
  streamHtml?: string;
  held?: boolean;
}) {
  const streaming = Boolean(streamHtml);
  return (
    <div
      className={[
        "bubble-row",
        "is-in",
        compact ? "is-compact" : "",
        `is-run-${runStyle}`,
        "is-role-solo",
        streaming ? "is-ghost-row" : "is-typing",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="bubble-avatar">
        <div className="bubble-avatar-face">
          <Avatar person={person} size={compact ? 22 : 28} title={person.email} />
        </div>
      </div>
      <div className="bubble-col">
        <div className="bubble-meta">
          <strong className="bubble-name" role="status">
            {held ? label : `${label} ${streaming ? "is writing…" : "is typing…"}`}
          </strong>
        </div>
        {streaming ? (
          <GhostBody html={sanitizeStreamHtml(streamHtml!)} label={label} held={held} />
        ) : (
          <div className="bubble is-typing" aria-label={`${label} is typing`}>
            <span className="imessage-dots" aria-hidden>
              <i />
              <i />
              <i />
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

const TimelineRow = memo(TimelineRowView);
function TimelineRowView({
  item,
  motionKey,
  state,
  expandedBranchIDs,
  expandedDigestIDs,
  findQuery,
  findHit,
  runStyle,
  compact,
  onToggle,
  onToggleDigest,
  onFork,
  onReply,
  onForward,
  onViewRaw,
  replacedGhostIds,
}: {
  item: PresentedItem;
  motionKey?: string;
  state: ThreadPaneState;
  expandedBranchIDs: Set<string>;
  expandedDigestIDs: Set<string>;
  findQuery: string;
  findHit: ThreadFindHit | null;
  runStyle: ThreadRunStyle;
  compact: boolean;
  onToggle: (run: BranchRun) => void;
  onToggleDigest: (id: string) => void;
  onFork?: (run: BranchRun) => void;
  onReply: (message: Message, mode: "reply" | "replyAll") => void;
  onForward: (message: Message, scope?: "latest" | "thread") => void;
  onViewRaw: (message: Message, section: RawSection, returnTo?: HTMLElement | null) => void;
  replacedGhostIds?: ReadonlySet<string>;
}) {
  if (item.kind === "date") {
    return (
      <div className="date-sep" data-motion-row={motionKey}>
        {dateSeparator(item.date)}
      </div>
    );
  }
  if (item.kind === "event") {
    return <SystemEvent email={item.event.personEmail} people={state.people} compact={compact} motionKey={motionKey} />;
  }
  if (item.kind === "senderDigest") {
    return (
      <SenderDigest
        item={item}
        motionKey={motionKey}
        state={state}
        expanded={expandedDigestIDs.has(item.id)}
        findQuery={findQuery}
        findHit={findHit}
        runStyle={runStyle === "digest" ? "spine" : runStyle}
        compact={compact}
        onToggleDigest={onToggleDigest}
        onReply={onReply}
        onForward={onForward}
        onViewRaw={onViewRaw}
      />
    );
  }
  if (item.kind === "message") {
    const runRole = "runRole" in item && item.runRole ? item.runRole : "solo";
    return (
      <>
      <ForwardedNotes
        message={item.message}
        people={state.people}
        compact={compact}
        findQuery={findQuery}
        findHit={findHit}
      />
      <Bubble
        message={item.message}
        motionKey={motionKey}
        person={personForEmail(state.people, item.message.from)}
        threadMessages={state.messages[item.message.conversationID] ?? []}
        outgoing={isOwnMessage(item.message, selfEmailSet(state.account))}
        queued={Boolean(queuedIDForMessage(item.message.id, state.undoSendIDs))}
        grouped={item.grouped}
        runRole={runRole}
        runStyle={runStyle}
        findQuery={findQuery}
        findHit={findHit}
        compact={compact}
        subject={conversationSubject(state, item.message.conversationID)}
        onReply={onReply}
        onForward={onForward}
        onViewRaw={onViewRaw}
        ghostReplaced={replacedGhostIds?.has(item.message.id)}
        state={state}
      />
      </>
    );
  }
  return (
    <div className="branch-cluster" data-motion-row={motionKey}>
      <div className="branch-rail" aria-hidden="true" />
      <div className="branch-runs">
        {item.cluster.runs.map((run) => {
          const collapsed = run.entries.length >= 3 && !expandedBranchIDs.has(run.id);
          const title =
            run.entries.length >= 3 ? `${run.label} · ${run.entries.length} replies` : run.label;
          const contents = visibleContents(run, collapsed);
          const branchMessages = contents.flatMap((item) =>
            item.kind === "message" ? [item.entry.message] : [],
          );
          return (
            <div key={run.id} className="branch-run">
              <div className="branch-head">
                <button
                  type="button"
                  className="branch-toggle"
                  data-branch-toggle=""
                  data-message-focus={run.entries.length >= 3 ? "" : undefined}
                  aria-expanded={run.entries.length >= 3 ? !collapsed : undefined}
                  onClick={() => onToggle(run)}
                  disabled={run.entries.length < 3}
                >
                  <span>{title}</span>
                  {run.entries.length >= 3 ? (
                    <Icon name={collapsed ? "chevronRight" : "chevronDown"} size={12} />
                  ) : null}
                </button>
                {onFork ? (
                  <button
                    type="button"
                    className="icon-btn"
                    title="Split into its own thread"
                    onClick={() => onFork(run)}
                  >
                    <Icon name="fork" size={13} />
                  </button>
                ) : null}
              </div>
              {contents.map((content) => {
                if (content.kind === "event") {
                  return (
                    <SystemEvent
                      key={content.event.id}
                      email={content.event.personEmail}
                      people={state.people}
                      compact
                    />
                  );
                }
                const message = content.entry.message;
                return (
                  <Fragment key={sentMessageRenderKey(message.id)}>
                  <ForwardedNotes
                    message={message}
                    people={state.people}
                    compact
                    findQuery={findQuery}
                    findHit={findHit}
                  />
                  <Bubble
                    message={message}
                    person={personForEmail(state.people, message.from)}
                    threadMessages={state.messages[message.conversationID] ?? []}
                    outgoing={isOwnMessage(message, selfEmailSet(state.account))}
                    queued={Boolean(queuedIDForMessage(message.id, state.undoSendIDs))}
                    grouped={content.entry.grouped}
                    runRole={runRoleInSequence(
                      branchMessages,
                      branchMessages.findIndex((item) => item.id === message.id),
                    )}
                    runStyle={runStyle === "digest" ? "spine" : runStyle}
                    findQuery={findQuery}
                    findHit={findHit}
                    compact
                    subject={conversationSubject(state, message.conversationID)}
                    onReply={onReply}
                    onForward={onForward}
                    onViewRaw={onViewRaw}
                    state={state}
                  />
                  </Fragment>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const SenderDigest = memo(SenderDigestView);
function SenderDigestView({
  item,
  motionKey,
  state,
  expanded,
  findQuery,
  findHit,
  runStyle,
  compact,
  onToggleDigest,
  onReply,
  onForward,
  onViewRaw,
}: {
  item: SenderDigestItem;
  motionKey?: string;
  state: ThreadPaneState;
  expanded: boolean;
  findQuery: string;
  findHit: ThreadFindHit | null;
  runStyle: ThreadRunStyle;
  compact: boolean;
  onToggleDigest: (id: string) => void;
  onReply: (message: Message, mode: "reply" | "replyAll") => void;
  onForward: (message: Message, scope?: "latest" | "thread") => void;
  onViewRaw: (message: Message, section: RawSection, returnTo?: HTMLElement | null) => void;
}) {
  const rawPerson = personForEmail(state.people, item.from);
  const person =
    rawPerson && selfEmailSet(state.account, state.google?.email).has(item.from.toLowerCase())
      ? withAccountPhoto(rawPerson, state.account, state.google, state.people)
      : rawPerson;
  const name = person?.name ?? item.from;
  const searchTerms = useSearchTerms();
  const first = item.messages[0];
  const last = item.messages.at(-1);
  const range =
    first && last
      ? first.sentAt === last.sentAt
        ? messageTime(first.sentAt)
        : `${messageTime(first.sentAt)} – ${messageTime(last.sentAt)}`
      : "";
  const previews = item.messages
    .map((message) => splitSignature(plainBody(message), message.signatureBody).body.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(" · ");
  return (
    <div className="sender-digest" data-motion-row={motionKey}>
      <button
        type="button"
        className="sender-digest-head"
        data-digest-toggle=""
        data-message-focus=""
        aria-expanded={expanded}
        onClick={() => onToggleDigest(item.id)}
      >
        <Avatar person={person ?? { name, email: item.from, initials: name.slice(0, 1).toUpperCase(), color: "gray" }} size={22} />
        <span className="sender-digest-title">
          <HighlightedText text={name} terms={searchTerms} /> · {item.messages.length} messages
        </span>
        <span className="sender-digest-time">{range}</span>
        <Icon name={expanded ? "chevronDown" : "chevronRight"} size={12} />
      </button>
      {!expanded && previews ? (
        <p className="sender-digest-peek">
          <HighlightedText text={previews} terms={searchTerms} />
        </p>
      ) : null}
      {expanded
        ? item.messages.map((message, index) => (
            <Fragment key={sentMessageRenderKey(message.id)}>
            <ForwardedNotes
              message={message}
              people={state.people}
              compact={compact}
              findQuery={findQuery}
              findHit={findHit}
            />
            <Bubble
              message={message}
              person={person}
              threadMessages={item.messages}
              outgoing={isOwnMessage(message, selfEmailSet(state.account))}
              queued={Boolean(queuedIDForMessage(message.id, state.undoSendIDs))}
              grouped
              runRole={item.runRoles[index] ?? (index === 0 ? "first" : index === item.messages.length - 1 ? "last" : "middle")}
              runStyle={runStyle === "digest" ? "spine" : runStyle}
              findQuery={findQuery}
              findHit={findHit}
              subject={conversationSubject(state, message.conversationID)}
              compact={compact}
              onReply={onReply}
              onForward={onForward}
              onViewRaw={onViewRaw}
              state={state}
            />
            </Fragment>
          ))
        : null}
    </div>
  );
}

function runRoleInSequence(messages: Message[], index: number): RunRole {
  if (index < 0 || index >= messages.length) return "solo";
  const from = messages[index]!.from.toLowerCase();
  let start = index;
  while (start > 0 && messages[start - 1]!.from.toLowerCase() === from) start -= 1;
  let end = index + 1;
  while (end < messages.length && messages[end]!.from.toLowerCase() === from) end += 1;
  const count = end - start;
  const offset = index - start;
  if (count === 1) return "solo";
  if (offset === 0) return "first";
  if (offset === count - 1) return "last";
  return "middle";
}

function visibleContents(run: BranchRun, collapsed: boolean) {
  const contents =
    run.contents.length > 0
      ? run.contents
      : run.entries.map((entry) => ({ kind: "message" as const, entry }));
  if (!collapsed) return contents;
  const last = run.entries.at(-1);
  if (!last) return contents;
  return [{ kind: "message" as const, entry: { message: last.message, grouped: false } }];
}

function SystemEvent({
  email,
  people,
  compact,
  motionKey,
}: {
  email: string;
  people: Record<string, Person>;
  compact?: boolean;
  motionKey?: string;
}) {
  const name = people[email.toLowerCase()]?.name ?? people[email]?.name ?? email;
  return (
    <div className={compact ? "system-event is-compact" : "system-event"} data-motion-row={motionKey}>
      {name} was added
    </div>
  );
}

async function generateReply(
  state: ThreadPaneState,
  conversation: Conversation,
  messages: Message[],
  notes: string,
) {
  const built = buildDraftPrompt({
    subject: conversation.subject,
    messages,
    people: state.people,
    selfEmails: selfEmailSet(state.account),
    notes,
  });
  if (!built) throw new Error("Open a thread with messages before drafting a reply.");
  const api = desktopAPI();
  if (!api?.draftReply) throw new Error("Apple Intelligence needs the Electron app.");
  const reply = await api.draftReply(built.prompt);
  const html = assembleReply(reply, built.addressAs, built.lastWasThanks);
  if (!editorPlainText(html)) throw new Error("Apple Intelligence returned an empty draft.");
  return html;
}

/** Link actions in a message menu. Reads the conversation when the menu opens, so bubbles never subscribe to the store for it. */
function BubbleCopyLinks({
  message,
  threadMessages,
  onDone,
}: {
  message: Message;
  threadMessages: Message[];
  onDone: () => void;
}) {
  const state = getState();
  const conversation = state.conversations.find((item) => item.id === message.conversationID);
  if (!conversation) return null;
  const selfEmails = new Set(
    [state.account?.email, state.google?.email]
      .filter((email): email is string => Boolean(email?.trim()))
      .map((email) => email.toLowerCase()),
  );
  return (
    <CopyLinkItems
      conversation={conversation}
      messages={threadMessages}
      message={message}
      selfEmails={selfEmails}
      details
      onDone={onDone}
    />
  );
}

const MESSAGE_LOADING_DELAY_MS = 400;
/** Longest the reader holds a message's body for an invite scan before showing the plain email. */
export const INVITE_HOLD_MS = 6_000;

/**
 * True while a message's invite is still being read (it has a hint, no parsed invite yet). True on
 * the very first render, so the raw vendor template never paints; false after INVITE_HOLD_MS (quota,
 * offline) so the email is never hidden for good.
 */
function useInviteHold(pending: boolean, messageID: string): boolean {
  const [expired, setExpired] = useState<string | null>(null);
  useEffect(() => {
    if (!pending) return;
    const id = window.setTimeout(() => setExpired(messageID), INVITE_HOLD_MS);
    return () => window.clearTimeout(id);
  }, [pending, messageID]);
  return pending && expired !== messageID;
}

/** Skip the note when the rest of the message arrives immediately. */
function useShowAfter(active: boolean, delay = MESSAGE_LOADING_DELAY_MS): boolean {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!active) {
      setShow(false);
      return;
    }
    const id = window.setTimeout(() => setShow(true), delay);
    return () => window.clearTimeout(id);
  }, [active, delay]);
  return show;
}

/**
 * When the snippet turns into the full body, the bubble must not shrink under the reader (the
 * "Loading the rest" line goes away, and a short body can be shorter than snippet + loader).
 * Hold the height it had while loading as a floor; the full body only ever grows it.
 */
function useHoldHeightOnFill(ref: { current: HTMLElement | null }, partial: boolean, messageID: string) {
  const loadingHeight = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (partial) {
      el.style.minHeight = "";
      const measure = () => {
        loadingHeight.current = el.getBoundingClientRect().height;
      };
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(el);
      return () => observer.disconnect();
    }
    const held = loadingHeight.current;
    loadingHeight.current = null;
    if (held && held > el.getBoundingClientRect().height) {
      el.style.minHeight = `${Math.ceil(held)}px`;
    }
    return undefined;
  }, [ref, partial, messageID]);
}

const Bubble = memo(BubbleView);
function BubbleView({
  message,
  motionKey,
  person,
  threadMessages,
  outgoing,
  queued,
  grouped,
  runRole,
  runStyle,
  findQuery,
  findHit,
  compact,
  forcePeeled = false,
  subject,
  ghostReplaced = false,
  state,
  onReply,
  onForward,
  onViewRaw,
}: {
  message: Message;
  motionKey?: string;
  person: Person | undefined;
  threadMessages: Message[];
  outgoing: boolean;
  queued?: boolean;
  grouped: boolean;
  runRole: RunRole;
  runStyle: ThreadRunStyle;
  findQuery: string;
  findHit: ThreadFindHit | null;
  compact?: boolean;
  /** Chat peel only. Skip the full-email card so signatures and notices stay hidden. */
  forcePeeled?: boolean;
  subject?: string;
  /** This message just replaced a held sent ghost: fade to full opacity in place. */
  ghostReplaced?: boolean;
  state: ThreadPaneState;
  onReply: (message: Message, mode: "reply" | "replyAll") => void;
  onForward: (message: Message, scope?: "latest" | "thread") => void;
  onViewRaw: (message: Message, section: RawSection, returnTo?: HTMLElement | null) => void;
}) {
  const esignView = useMemo(
    () => esignInThread(message, threadMessages, subject),
    [message, threadMessages, subject],
  );
  const esign = esignView.notice;
  // A support-desk thread folds into one header card + timeline on its latest
  // support message; earlier ticket messages hide into that timeline.
  const supportView = useMemo(
    () =>
      forcePeeled || esign || message.invite
        ? { ticket: null, hide: false }
        : supportTicketInThread(message, threadMessages, subject ?? "", [
            state.account?.email ?? "",
            ...(state.account?.selfEmails ?? []),
          ]),
    [forcePeeled, esign, message, threadMessages, subject, state.account],
  );
  const supportTicket = supportView.ticket;
  // On a shared sender (a list, a notification service) the name comes from this message's own From header.
  const shownName = esign ? esignSenderName(message.fromName, message.from) : bubbleName(message, person);
  const baseWho: Person = person
    ? shownName === person.name
      ? person
      : { ...person, name: shownName, initials: initialsFrom(shownName) }
    : {
        name: shownName,
        email: message.from,
        initials: initialsFrom(shownName),
        color: "gray",
      };
  // Self faces use the account/Google photo wherever it exists; the contact
  // record for an alias often has none, which left initials in bubbles.
  const who: Person = outgoing ? withAccountPhoto(baseWho, state.account, state.google, state.people) : baseWho;
  const searchTerms = useSearchTerms();
  const [renaming, setRenaming] = useState(false);
  const sendPhase = messageSendPhase(
    message.id,
    state.undoSendIDs,
    state.sendingSendIDs,
    state.justSentSendIDs,
    queuedIDForMessage,
  );
  const undoUntil = state.queuedSendUntil[queuedIDForMessage(message.id, state.queuedSendIDs) ?? message.id] ?? 0;
  const [unsendShown, setUnsendShown] = useState(Boolean(queued));
  const [unsendLeaving, setUnsendLeaving] = useState(false);
  useEffect(() => {
    if (queued) {
      setUnsendShown(true);
      setUnsendLeaving(false);
      return;
    }
    if (!unsendShown) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setUnsendShown(false);
      setUnsendLeaving(false);
      return;
    }
    setUnsendLeaving(true);
    const timer = window.setTimeout(() => {
      setUnsendShown(false);
      setUnsendLeaving(false);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [queued, unsendShown]);
  const [nameDraft, setNameDraft] = useState(who.name);
  const [showingProfile, setShowingProfile] = useState(false);
  const [profileAnchor, setProfileAnchor] = useState<DOMRect | null>(null);
  const [returnFocus, setReturnFocus] = useState<HTMLElement | null>(null);
  const avatarRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; returnTo: HTMLElement | null } | null>(null);
  const [keyTarget, setKeyTarget] = useState(false);
  const isLatest = threadMessages.at(-1)?.id === message.id;
  const [bodyOpen, setBodyOpen] = useState(isLatest);
  useLayoutEffect(() => {
    const scroller = bubbleRef.current?.closest<HTMLElement>(".thread-scroll") ?? null;
    const runtime = threadMotionRuntime();
    if (runtime) {
      runtime.flushExpandMotion(scroller);
      return;
    }
    void loadThreadMotion().then((mod) => mod.flushExpandMotion(scroller));
  }, [bodyOpen]);
  const [bodyOverflows, setBodyOverflows] = useState(() => {
    const cap = previewBodyCap(getAppPrefs().messagePreviewLength);
    return !isLatest && cap != null && bodyLikelyOverflows(message, cap);
  });
  const [htmlPreviewOpen, setHtmlPreviewOpen] = useState(false);
  const htmlOpenerRef = useRef<HTMLButtonElement>(null);
  const signatureSource = who.signatureLocked
    ? [message.body, message.signatureBody].filter(Boolean).join("\n")
    : message.body;
  const { body: visibleBody } = splitSignature(
    signatureSource,
    who.signatureLocked ? undefined : message.signatureBody,
    who.signatureText,
    Boolean(who.signatureLocked),
  );
  const isSigHit = findHit?.messageID === message.id && findHit.field === "signature";
  const fullHtml = fullHtmlBody(message);
  const htmlAvailable = Boolean(fullHtml);
  // The invite card already says when, where, and who. Google, Teams, Zoom and the rest then repeat
  // that as the message body. Keep a note written above the template; drop the template itself.
  // While the scan for this message's invite is still running, hold the body behind a pending card
  // (showing only a note we can already separate) so the template never flashes before the card.
  const invitePending = !message.invite && Boolean(message.inviteHint) && !message.isDraft;
  const holdForInvite = useInviteHold(invitePending, message.id);
  const inviteTitle = message.invite ? message.invite.title : undefined;
  const invitePlan = useMemo(
    () => inviteBodyPlan({ inviteTitle, holding: holdForInvite, isPartial: message.isPartial, body: visibleBody }),
    [inviteTitle, holdForInvite, message.isPartial, visibleBody],
  );
  const liveCard = useMemo(() => {
    if (message.invite || message.inviteHint || esign || supportTicket) return undefined;
    const from = message.fromName ? `${message.fromName} <${message.from}>` : message.from;
    const parsed =
      parseSmartCard({
        from,
        subject: subject ?? "",
        body: visibleBody,
        html: fullHtml || undefined,
      }) ?? undefined;
    // A stored card can be a stale false match. Drop an order card the parser no longer accepts.
    if (parsed?.kind === "notes") return parsed;
    if (message.smartCard?.kind === "order" && parsed?.kind !== "order") return parsed;
    if (message.smartCard) return message.smartCard;
    return parsed;
  }, [message.smartCard, message.invite, message.inviteHint, message.fromName, message.from, esign, supportTicket, subject, visibleBody, fullHtml]);
  const smartPlan = useMemo(
    () => smartCardBodyPlan({ smartCard: liveCard, body: visibleBody }),
    [liveCard, visibleBody],
  );
  const inviteNote = invitePlan.note;
  const inviteLike = invitePlan.card !== "none";
  const inviteCoversBody = inviteLike && inviteNote == null;
  const reviewNotice = useMemo(() => (supportTicket ? null : parseReviewNotice(fullHtml || "")), [supportTicket, fullHtml]);
  const otpCode = useMemo(() => (reviewNotice ? null : otpCodeInNotice(subject, message.body)), [reviewNotice, subject, message.body]);
  const richLayout = useMemo(
    () =>
      !reviewNotice &&
      !supportTicket &&
      !forcePeeled &&
      !message.invite &&
      !holdForInvite &&
      !esign &&
      !smartCardBlocksRichLayout({ stored: message.smartCard, live: liveCard }) &&
      messageUsesRichPreview(message, subject),
    [reviewNotice, supportTicket, forcePeeled, message, subject, holdForInvite, esign, liveCard],
  );
  const smartCoversBody = smartPlan.card === "show" && smartPlan.plainOnly && !richLayout;
  const templateCoversBody = inviteCoversBody || smartCoversBody;
  const stripTemplateHtml = (invitePlan.plainOnly || smartPlan.plainOnly) && !richLayout;
  const shownFiles = useMemo(() => {
    const siblingFiles = [...esignView.siblingIds, ...(supportTicket?.hiddenIds ?? [])].flatMap(
      (id) => threadMessages.find((item) => item.id === id)?.attachments ?? [],
    );
    const attachments =
      siblingFiles.length === 0
        ? message.attachments
        : [...message.attachments, ...siblingFiles.filter((file) => !message.attachments.some((have) => have.id === file.id))];
    const withFiles = attachments === message.attachments ? message : { ...message, attachments };
    if (invitePlan.hideCalendarFiles && !message.invite) {
      return { ...withFiles, attachments: withFiles.attachments.filter((file) => !isCalendarAttachment(file)) };
    }
    return withFiles;
  }, [message, invitePlan.hideCalendarFiles, esignView.siblingIds, supportTicket, threadMessages]);
  const [htmlPending, setHtmlPending] = useState(false);
  const filling = useShowAfter(Boolean(message.isPartial) || htmlPending);
  const showName = (!grouped || Boolean(esign)) && !supportTicket;
  const scheduled = Boolean(message.scheduledAt);
  const scheduleRecord = scheduledSendForMessage(message.id);
  const scheduleLabel = scheduledBubbleLabel({
    scheduledAt: message.scheduledAt,
    failure: scheduleRecord?.failure,
  });
  const previousMessage = useMemo(() => {
    const index = threadMessages.findIndex((item) => item.id === message.id);
    return index > 0 ? threadMessages[index - 1] : undefined;
  }, [threadMessages, message.id]);
  const quietTime = Boolean(
    grouped &&
      !esign &&
      !scheduled &&
      previousMessage &&
      sameClockMinute(previousMessage.sentAt, message.sentAt),
  );
  const showTime = !quietTime;
  const { index: dedupeIndex } = useDedupe();
  const hasHiddenRepeats = hiddenRepeatsFor(message, dedupeIndex, isHiddenAttachmentChip).length > 0;
  const showRail = runStyle === "spine" && ((grouped && !esign) || runRole === "first");
  const showAvatar = (!grouped || Boolean(esign)) && !supportTicket;
  const prefs = useAppPrefs();
  const textPreviewCap = previewBodyCap(prefs.messagePreviewLength);
  const previewCap = richLayout ? richPreviewBodyCap(prefs.messagePreviewLength) : textPreviewCap;
  const bubbleRef = useRef<HTMLDivElement>(null);
  const bodyHints = useMemo(
    () => ({
      hideSignature: !isSigHit,
      senderName: who.name,
      knownSignature: who.signatureText,
      exactSignature: Boolean(who.signatureLocked),
    }),
    [isSigHit, who.name, who.signatureText, who.signatureLocked],
  );
  const bubbleMessage = useMemo(
    () => ({
      ...message,
      body: message.isPartial ? partialSnippetText(visibleBody) : (inviteNote ?? visibleBody),
      htmlBody: stripTemplateHtml
        ? undefined
        : who.signatureLocked && message.rawHtmlBody
          ? message.rawHtmlBody
          : message.htmlBody,
      rawHtmlBody: stripTemplateHtml ? undefined : message.rawHtmlBody,
    }),
    [message, visibleBody, inviteNote, stripTemplateHtml, who.signatureLocked],
  );
  const reactionViewer = useMemo<ReactionViewer>(
    () => ({
      selfEmails: [state.account?.email, ...(state.account?.selfEmails ?? [])].filter(
        (email): email is string => Boolean(email),
      ),
    }),
    [state.account],
  );
  const reactionNameFor = useCallback(
    (email: string, item: Message) =>
      state.people[email.toLowerCase()]?.name || item.fromName || email.split("@")[0] || email,
    [state.people],
  );
  const reactionThread = state.messages[message.conversationID] ?? threadMessages;
  const reactionChips = useReactionChips(message, reactionThread, reactionViewer, reactionNameFor);
  const reactionBlock = reactionBlockFor(message, reactionThread, reactionViewer);
  const react = (emoji: string) => {
    const block = reactionBlockFor(message, reactionThread, reactionViewer, emoji);
    if (block) {
      pushActionToast({ verb: REACTION_BLOCK_COPY[block], undoable: false });
      return;
    }
    const recipients = reactionRecipients(message, reactionViewer);
    const conversation = state.conversations.find((item) => item.id === message.conversationID);
    const target = message.rfcMessageID!;
    reactToMessage({
      messageID: message.id,
      emoji,
      payload: {
        to: recipients.to,
        cc: recipients.cc,
        subject: subject ?? conversation?.subject ?? "",
        emoji,
        threadId: conversation?.gmailThreadID,
        inReplyTo: target,
        references: target,
      },
    });
  };
  useHoldHeightOnFill(bubbleRef, Boolean(message.isPartial), sentMessageRenderKey(message.id));

  const personFiles = uniqueFilesNow(
    threadMessages.filter((item) => item.from.toLowerCase() === who.email.toLowerCase()),
  );

  const openProfile = (event?: { currentTarget: EventTarget | null }) => {
    const rect = profileAnchorRect(avatarRef.current);
    if (!rect) return;
    const from = event?.currentTarget;
    const opener =
      from instanceof HTMLElement && (from.matches("button, [role='button']") || from.classList.contains("avatar-btn"))
        ? from
        : avatarRef.current?.querySelector<HTMLElement>("button.avatar") ?? null;
    setReturnFocus(opener);
    setProfileAnchor(rect);
    setShowingProfile(true);
  };

  const close = () => setMenu(null);
  const captureFlagSnapshot = () =>
    captureParserFlagSnapshot({
      message,
      bubbleMessage,
      subject: subject ?? null,
      hints: bodyHints,
      isRichLayout: richLayout,
      hasSmartCard: Boolean(liveCard || message.smartCard),
      hasInvite: Boolean(message.invite || message.inviteHint),
    });
  const flagParsingIssue = async (category: ParserFlagCategory, note?: string) => {
    const snapshot = captureFlagSnapshot();
    if (parserFlagNeedsNote(category)) {
      let failure: string | null = null;
      const ok = await commitParserFlag(snapshot, category, note, {
        onError: (message) => {
          failure = message;
        },
      });
      if (ok) close();
      return ok ? null : (failure ?? "Couldn't save the flag.");
    }
    close();
    void commitParserFlag(snapshot, category, null);
    return null;
  };

  const openMenu = (x: number, y: number, returnTo: HTMLElement | null) => {
    setMenu({ x, y, returnTo });
  };

  useEffect(() => {
    const el = bubbleRef.current;
    if (!el) return;
    const onOpen = () => {
      const point = messageMenuPoint(el);
      openMenu(point.x, point.y, el);
    };
    const onReplyEvent = (event: Event) => {
      const mode = (event as CustomEvent<{ mode?: string }>).detail?.mode === "replyAll" ? "replyAll" : "reply";
      onReply(message, mode);
    };
    const onForwardEvent = () => onForward(message);
    const onToggle = () => {
      if (!el.hasAttribute("data-message-expand")) return;
      setBodyOpen((open) => !open);
    };
    const onFrameFocus = (event: Event) => {
      if ((event as CustomEvent<boolean>).detail === true) {
        setKeyTarget(true);
        return;
      }
      const active = document.activeElement;
      const frame = el.querySelector("iframe");
      if (active instanceof Element && el.contains(active) && active !== frame) return;
      setKeyTarget(false);
    };
    const onAction = (event: Event) => {
      const action = (event as CustomEvent<MessageAction>).detail;
      const target = bubbleRef.current;
      if (action === "copy") {
        void navigator.clipboard.writeText(copyMessageText(who.name, message));
        if (target) restoreContextMenuFocus(target);
        return;
      }
      if (action === "copy-link") {
        void copyMessageLink(message.conversationID, message);
        if (target) restoreContextMenuFocus(target);
        return;
      }
      if (action === "quote") {
        void navigator.clipboard.writeText(quotedLines(plainBody(message)));
        if (target) restoreContextMenuFocus(target);
        return;
      }
      if (action === "raw-headers" || action === "raw-plain" || action === "raw-html") {
        if (htmlAvailable) onViewRaw(message, "html", target);
        return;
      }
      if (action === "raw-mime") onViewRaw(message, "mime", target);
      if (action === "delete") actions().deleteMessage(message);
      if (action === "unsend" && queued) actions().unsend(message.id);
      if (action === "cancel-send" && scheduled) actions().cancelScheduled(message.id);
    };
    el.addEventListener(OPEN_MESSAGE_MENU, onOpen);
    el.addEventListener(REPLY_FOCUSED, onReplyEvent);
    el.addEventListener(FORWARD_FOCUSED, onForwardEvent);
    el.addEventListener(TOGGLE_MESSAGE, onToggle);
    el.addEventListener(FRAME_FOCUS, onFrameFocus);
    el.addEventListener(MESSAGE_ACTION, onAction);
    return () => {
      el.removeEventListener(OPEN_MESSAGE_MENU, onOpen);
      el.removeEventListener(REPLY_FOCUSED, onReplyEvent);
      el.removeEventListener(FORWARD_FOCUSED, onForwardEvent);
      el.removeEventListener(TOGGLE_MESSAGE, onToggle);
      el.removeEventListener(FRAME_FOCUS, onFrameFocus);
      el.removeEventListener(MESSAGE_ACTION, onAction);
    };
  }, [message, onForward, onReply, onViewRaw, who.name, htmlAvailable, queued, scheduled]);

  useEffect(() => {
    const root = bubbleRef.current;
    if (!root || previewCap == null) {
      setBodyOverflows(false);
      return;
    }
    const measure = () => {
      if (!root.isConnected) return;
      const frame = richLayout
        ? root.querySelector<HTMLElement>(".bubble-rich-mail")
        : root.querySelector<HTMLElement>(".message-clamp");
      if (!frame) {
        setBodyOverflows(false);
        return;
      }
      // The cap is on the frame. Read the inner body so a clamped frame does not report its own cap.
      const content = frame.querySelector<HTMLElement>(".bubble-body") ?? frame;
      const height = content.scrollHeight;
      if (height <= 0) return;
      const next = height > previewCap + 16;
      setBodyOverflows((prev) => (prev === next ? prev : next));
    };
    measure();
    const idle = window.requestIdleCallback(measure, { timeout: 1200 });
    return () => window.cancelIdleCallback(idle);
  }, [previewCap, message.id, message.body, message.htmlBody, visibleBody, richLayout]);

  const onBubbleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    const el = bubbleRef.current;
    if (!el) return;

    const plain =
      !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.repeat;

    const canToggle = event.currentTarget.hasAttribute("data-message-expand");
    if (
      canToggle &&
      !event.repeat &&
      ((event.key === "Enter" && plain) || eventMatchesShortcut(event, "toggleMessage"))
    ) {
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.dispatchEvent(new CustomEvent(TOGGLE_MESSAGE));
      return;
    }

    if (eventMatchesShortcut(event, "openMessageMenu") && !event.repeat) {
      event.preventDefault();
      event.stopPropagation();
      const point = messageMenuPoint(el);
      openMenu(point.x, point.y, el);
      return;
    }

    if (
      event.key === "ContextMenu" ||
      eventMatchesShortcut(event, "openContextMenu")
    ) {
      event.preventDefault();
      event.stopPropagation();
      const point = messageMenuPoint(el);
      openMenu(point.x, point.y, el);
      return;
    }

    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      focusMessageByDelta(event.key === "ArrowDown" ? 1 : -1);
      return;
    }

    if ((event.key === "Home" || event.key === "End") && plain) {
      event.preventDefault();
      event.stopPropagation();
      const bubbles = visibleMessageBubbles();
      const target = event.key === "Home" ? bubbles[0] : bubbles[bubbles.length - 1];
      if (target) focusMessageBubble(target);
      return;
    }

    if ((event.key === "Escape" && plain) || eventMatchesShortcut(event, "backToThreadList")) {
      event.preventDefault();
      event.stopPropagation();
      rememberSurfaceFocus(el);
      if (prefs.layoutMode === "single") {
        actions().backToMailboxList();
        window.requestAnimationFrame(() => focusSelectedListRow());
        return;
      }
      if (!focusSelectedListRow()) el.blur();
    }
  };

  const expandable = previewCap != null && bodyOverflows && !supportTicket;
  const clamped = expandable && !bodyOpen;

  if (esignView.hide || supportView.hide) return null;

  return (
    <div
      className={[
        "bubble-row",
        outgoing ? "is-out" : "is-in",
        scheduled ? "is-scheduled" : "",
        sendPhase === "undo" ? "is-undo-send" : "",
        sendPhase === "sending" ? "is-sending" : "",
        sendPhase === "sent" ? "is-just-sent" : "",
        ghostReplaced ? "is-ghost-replaced" : "",
        grouped && !esign ? "is-grouped" : "",
        supportTicket ? "is-support" : "",
        compact ? "is-compact" : "",
        `is-run-${runStyle}`,
        `is-role-${runRole}`,
      ]
        .filter(Boolean)
        .join(" ")}
      data-message-id={sentMessageRenderKey(message.id)}
      data-motion-row={motionKey}
      onContextMenu={(event) => {
        const hit = event.target;
        if (hit instanceof Element && hit.closest("input, textarea, [data-z8l-menu]")) return;
        event.preventDefault();
        event.stopPropagation();
        openMenu(event.clientX, event.clientY, bubbleRef.current);
      }}
    >
      <div className="bubble-avatar">
        {showAvatar ? (
          <div
            className="bubble-avatar-face"
            ref={avatarRef}
            data-person-opener=""
            data-person-surface="thread"
            data-person-email={who.email}
            data-person-self={outgoing ? "1" : "0"}
            data-person-files={String(personFiles.length)}
          >
            <Avatar
              person={who}
              size={compact ? 22 : 28}
              onClick={openProfile}
              title={outgoing ? "You" : `Profile · ${who.name}`}
              logo={
                (liveCard?.kind === "notes" ? notesVendorLogo(liveCard.source) : null) ??
                senderProductLogo(who.email)
              }
            />
          </div>
        ) : null}
        {showRail ? <div className="bubble-spine" aria-hidden="true" /> : null}
        {showingProfile && profileAnchor ? (
          <PersonProfilePopover
            person={who}
            isSelf={outgoing}
            align={outgoing ? "end" : "start"}
            anchor={profileAnchor}
            files={personFiles}
            returnFocus={returnFocus}
            onClose={() => setShowingProfile(false)}
          />
        ) : null}
      </div>
      <div className="bubble-col">
        {!supportTicket && (showName || showTime || scheduled || hasHiddenRepeats) ? (
          <div className="bubble-meta">
            {showName ? (
              renaming && !outgoing ? (
                <input
                  className="name-rename"
                  value={nameDraft}
                  autoFocus
                  onChange={(e) => setNameDraft(e.target.value)}
                  onBlur={() => {
                    actions().renamePerson(message.from, nameDraft);
                    setRenaming(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      actions().renamePerson(message.from, nameDraft);
                      setRenaming(false);
                    }
                    if (e.key === "Escape") setRenaming(false);
                  }}
                />
              ) : (
                <RecipientName
                  message={message}
                  people={state.people}
                  account={state.account}
                  google={state.google}
                  outgoing={outgoing}
                  label={bubbleSenderLabel(outgoing, who.name)}
                  onClick={openProfile}
                  onDoubleClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    if (outgoing) return;
                    setShowingProfile(false);
                    setNameDraft(who.name);
                    setRenaming(true);
                  }}
                >
                  <HighlightedText text={bubbleSenderLabel(outgoing, who.name)} terms={searchTerms} />
                </RecipientName>
              )
            ) : null}
            {showTime ? (
              scheduled ? (
                <time className="bubble-scheduled-time" dateTime={message.scheduledAt ?? message.sentAt}>
                  <Icon name="snooze" size={11} />
                  {scheduleLabel ?? "Scheduled · not sent yet"}
                </time>
              ) : (
                <time>{messageTime(message.sentAt)}</time>
              )
            ) : null}
            {scheduled && !queued ? (
              <button
                type="button"
                className="bubble-unsend"
                onClick={() => actions().cancelScheduled(message.id)}
              >
                Cancel send
              </button>
            ) : null}
            <HiddenRepeatsButton message={message} />
          </div>
        ) : null}
        {unsendShown || sendPhase === "sending" || sendPhase === "sent" ? (
          <div
            className={unsendLeaving ? "bubble-send-slot is-leaving" : "bubble-send-slot"}
          >
            {unsendShown ? (
              <>
                <span
                  className={unsendLeaving ? "bubble-undo-track is-leaving" : "bubble-undo-track"}
                  aria-hidden
                >
                  <span
                    className="bubble-undo-hairline"
                    style={{
                      animationDuration: `${SEND_UNDO_MS}ms`,
                      animationDelay: `${undoHairlineDelayMs(undoUntil)}ms`,
                    }}
                  />
                </span>
                <button
                  type="button"
                  className={unsendLeaving ? "bubble-unsend is-leaving" : "bubble-unsend"}
                  disabled={unsendLeaving}
                  onClick={() => actions().unsend(queuedIDForMessage(message.id, state.undoSendIDs) ?? message.id)}
                >
                  Unsend
                </button>
              </>
            ) : null}
            {sendPhase === "sending" ? (
              <span className="bubble-send-status" role="status">
                Sending
              </span>
            ) : null}
            {sendPhase === "sent" ? (
              <span className="bubble-send-status is-sent" role="status">
                <Check size={11} strokeWidth={2.2} aria-hidden />
                Sent
              </span>
            ) : null}
          </div>
        ) : null}
        {esign ? (
          <SignatureCard notice={esign} />
        ) : message.invite ? (
          <MessageInviteCard message={message} threadMessages={threadMessages} />
        ) : invitePlan.card === "pending" ? (
          <PendingInviteCard />
        ) : liveCard && !(richLayout && extractedDocumentCard(liveCard)) ? (
          <MessageSmartCardBlock message={{ ...message, smartCard: liveCard }} />
        ) : null}
        <div
          ref={bubbleRef}
          tabIndex={-1}
          data-message-focus=""
          data-raw-opener=""
          data-raw-html={htmlAvailable ? "1" : "0"}
          role="group"
          aria-busy={Boolean(message.isPartial) || htmlPending}
          aria-label={`Message from ${bubbleSenderLabel(outgoing, who.name)}`}
          className={[
            "bubble",
            richLayout ? "is-rich-mail" : "",
            filling ? "is-filling" : "",
            clamped ? "is-clamped" : "",
            keyTarget ? "is-message-target" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          data-message-expand={expandable ? (bodyOpen ? "open" : "closed") : undefined}
          aria-expanded={expandable ? bodyOpen : undefined}
          onKeyDown={onBubbleKeyDown}
          onClick={(event) => {
            if (!clamped) return;
            const hit = event.target;
            if (hit instanceof Element && hit.closest("a, button, input, textarea, [data-inline-img]")) return;
            threadMotionRuntime()?.recordExpandToggle(event.currentTarget);
            setBodyOpen(true);
          }}
          onFocus={() => setKeyTarget(true)}
          onBlur={(event) => {
            const el = event.currentTarget;
            const next = event.relatedTarget;
            if (next instanceof Node && el.contains(next)) return;
            if (next instanceof Element && next.closest("[data-z8l-menu]")) return;
            requestAnimationFrame(() => {
              const active = document.activeElement;
              if (active instanceof Node && el.contains(active)) return;
              if (active instanceof Element && active.closest("[data-z8l-menu]")) return;
              if (document.activeElement === el) return;
              setKeyTarget(false);
            });
          }}
        >
          {otpCode && !supportTicket ? <OtpCopy code={otpCode} size="thread" /> : null}
          {supportTicket ? (
            <SupportTicketView ticket={supportTicket} selfName={state.account?.displayName} selfPerson={accountAvatarPerson(state.account, state.google, state.people) ?? undefined}>
              <MessageBody
                message={{
                  ...message,
                  body: visibleBody,
                  htmlBody: message.htmlBody,
                  rawHtmlBody: message.rawHtmlBody,
                }}
                findQuery={findQuery}
                findHit={findHit}
                hideSignature={!isSigHit}
                senderName={who.name}
                knownSignature={who.signatureText}
                exactSignature={Boolean(who.signatureLocked)}
                clamped={false}
              />
            </SupportTicketView>
          ) : reviewNotice ? (
            <ReviewNoticeCard
              notice={reviewNotice}
              onVote={(id) => {
                actions().sendReviewKeyword(message.conversationID, message.from, REVIEW_REPLY_KEYWORDS[id]);
              }}
            />
          ) : esign || templateCoversBody ? null : (
            <MessageBody
              message={bubbleMessage}
              findQuery={findQuery}
              findHit={findHit}
              hideSignature={bodyHints.hideSignature}
              senderName={bodyHints.senderName}
              knownSignature={bodyHints.knownSignature}
              exactSignature={bodyHints.exactSignature}
              clamped={clamped}
              richLayout={richLayout}
              onHtmlPending={setHtmlPending}
            />
          )}
          {richLayout && fullHtml ? (
            <button
              ref={htmlOpenerRef}
              type="button"
              className="ghost-chip rich-mail-original"
              data-html-opener=""
              onClick={(event) => {
                event.stopPropagation();
                setHtmlPreviewOpen(true);
              }}
            >
              View original
            </button>
          ) : null}
          {filling ? (
            <div className="bubble-loading" role="status">
              <span className="imessage-dots" aria-hidden>
                <i />
                <i />
                <i />
              </span>
              Loading the rest
            </div>
          ) : null}
          {expandable && (clamped || !isLatest) ? (
            <button
              type="button"
              className="bubble-more"
              aria-expanded={bodyOpen}
              onClick={(event) => {
                event.stopPropagation();
                threadMotionRuntime()?.recordExpandToggle(event.currentTarget);
                setBodyOpen((open) => !open);
              }}
            >
              {bodyOpen ? "Show less" : richLayout ? "Show full email" : "Show more"}
            </button>
          ) : null}
          <AttachmentList message={shownFiles} />
          <HiddenInviteFileNote message={message} />
          {quietTime && !supportTicket && !unsendShown && sendPhase !== "sending" && sendPhase !== "sent" ? (
            <time className="bubble-hover-time" dateTime={message.sentAt}>
              {messageTime(message.sentAt)}
            </time>
          ) : null}
        </div>
        {!esign && !supportTicket ? (
          <DriveLinkPreviews body={visibleBody} html={fullHtml} />
        ) : null}
        <MessageReactionChips
          chips={reactionChips}
          pendingKeyFor={(emoji) =>
            getPendingReactions().find(
              (item) => item.messageID === message.id && item.emoji === emoji && item.state === "pending",
            )?.key ?? null
          }
          onReact={react}
        />
        {htmlPreviewOpen && richLayout && fullHtml ? (
          <HtmlPreviewModal
            html={fullHtml}
            title={subject}
            returnFocus={htmlOpenerRef.current}
            onClose={() => setHtmlPreviewOpen(false)}
            onMarkSignature={(text) => actions().lockSignature(message.from, text, message.conversationID, message.id)}
            reviewReply={{ conversationID: message.conversationID, to: message.from }}
          />
        ) : null}
      </div>
      {htmlAvailable ? (
        <button
          type="button"
          className="icon-btn bubble-html-open"
          title="View HTML"
          aria-label="View HTML"
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation();
            onViewRaw(message, "html", bubbleRef.current);
          }}
        >
          <FileCode size={14} strokeWidth={1.75} />
        </button>
      ) : null}
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} returnTo={menu.returnTo} onClose={close}>
          <MessageReactionRow
            blockedReason={reactionBlock ? REACTION_BLOCK_COPY[reactionBlock] : null}
            selected={reactionChips.filter((chip) => chip.mine).map((chip) => chip.emoji)}
            onPick={(emoji) => {
              react(emoji);
              const target = bubbleRef.current;
              close();
              if (target) restoreContextMenuFocus(target);
            }}
          />
          <MenuDivider />
          <MenuItem
            icon={<Reply size={14} strokeWidth={1.75} />}
            onClick={() => {
              onReply(message, "reply");
              close();
            }}
          >
            Reply
          </MenuItem>
          <MenuItem
            icon={<ReplyAll size={14} strokeWidth={1.75} />}
            onClick={() => {
              onReply(message, "replyAll");
              close();
            }}
          >
            Reply all
          </MenuItem>
          <MenuSubmenu label="Forward" icon={<Forward size={14} strokeWidth={1.75} />}>
            <MenuItem
              icon={<Forward size={14} strokeWidth={1.75} />}
              onClick={() => {
                onForward(message, "latest");
                close();
              }}
            >
              Latest message
            </MenuItem>
            <MenuItem
              icon={<Forward size={14} strokeWidth={1.75} />}
              onClick={() => {
                onForward(message, "thread");
                close();
              }}
            >
              Entire thread
            </MenuItem>
          </MenuSubmenu>
          <MenuDivider />
          <MenuSubmenu label="Copy" icon={<Copy size={14} strokeWidth={1.75} />}>
            <MenuItem
              icon={<Copy size={14} strokeWidth={1.75} />}
              onClick={() => {
                void navigator.clipboard.writeText(copyMessageText(who.name, message));
                const target = bubbleRef.current;
                close();
                if (target) restoreContextMenuFocus(target);
              }}
            >
              Copy message
            </MenuItem>
            <MenuItem
              icon={<Quote size={14} strokeWidth={1.75} />}
              onClick={() => {
                void navigator.clipboard.writeText(quotedLines(plainBody(message)));
                const target = bubbleRef.current;
                close();
                if (target) restoreContextMenuFocus(target);
              }}
            >
              Copy as quote
            </MenuItem>
            <MenuDivider />
            <BubbleCopyLinks
              message={message}
              threadMessages={threadMessages}
              onDone={() => {
                const target = bubbleRef.current;
                close();
                if (target) restoreContextMenuFocus(target);
              }}
            />
            <MenuDivider />
            <MenuItem
              icon={<Hash size={14} strokeWidth={1.75} />}
              onClick={() => {
                void navigator.clipboard.writeText(message.id);
                const target = bubbleRef.current;
                close();
                if (target) restoreContextMenuFocus(target);
              }}
            >
              Copy database ID
            </MenuItem>
          </MenuSubmenu>
          <MenuDivider />
          <PluginMenuItems conversationId={message.conversationID} restore={bubbleRef.current} onClose={close} />
          <MenuDivider />
          <MenuItem
            icon={<FileCode size={14} strokeWidth={1.75} />}
            disabled={!htmlAvailable}
            onClick={() => {
              if (!htmlAvailable) return;
              onViewRaw(message, "html", bubbleRef.current);
              close();
            }}
          >
            View HTML
          </MenuItem>
          <ParserFlagMenuItems onPick={flagParsingIssue} />
          <MenuDivider />
          {scheduled ? (
            <MenuItem
              icon={<Icon name="snooze" size={14} />}
              onClick={() => {
                actions().cancelScheduled(message.id);
                close();
              }}
            >
              Cancel scheduled send
            </MenuItem>
          ) : null}
          <MenuItem
            danger
            icon={<Icon name="trash" size={14} />}
            onClick={() => {
              actions().deleteMessage(message);
              close();
            }}
          >
            Delete message
          </MenuItem>
        </ContextMenu>
      ) : null}
    </div>
  );
}

function MessageBody({
  message,
  findQuery,
  findHit,
  hideSignature,
  senderName,
  knownSignature,
  exactSignature,
  clamped = false,
  richLayout = false,
  onHtmlPending,
}: {
  message: Message;
  findQuery: string;
  findHit: ThreadFindHit | null;
  hideSignature?: boolean;
  senderName?: string;
  knownSignature?: string;
  exactSignature?: boolean;
  clamped?: boolean;
  richLayout?: boolean;
  onHtmlPending?: (pending: boolean) => void;
}) {
  const fade = clamped ? <div className="bubble-clamp-fade" /> : null;
  const searchTerms = useSearchTerms();
  const wrapClass = richLayout ? "bubble-rich-mail" : "message-clamp";
  if (richLayout) {
    const full = fullHtmlBody(message);
    if (full) {
      return (
        <div className="bubble-rich-mail">
          <RawHtmlViewer
            html={full}
            variant="inline"
            onPendingChange={onHtmlPending}
            reviewReply={{ conversationID: message.conversationID, to: message.from }}
          />
          {fade}
        </div>
      );
    }
  }
  const bodyHints = { hideSignature, senderName, knownSignature, exactSignature };
  const safe = messageBubbleHtml(message, bodyHints);
  if (safe) {
    return (
      <div className={wrapClass}>
        <HtmlBody
          html={safe}
          findQuery={findQuery}
          findHit={findHit}
          messageID={message.id}
          terms={searchTerms}
          senderName={senderName ?? message.from}
          sentAt={message.sentAt}
        />
        {fade}
      </div>
    );
  }
  const plain = messageBubblePlain(message, bodyHints);
  if (!plain) {
    if (message.reaction?.emoji) return null;
    if (!forwardedNotesForMessage(message).length) return null;
    const name = senderName?.trim() || "Someone";
    return <p className="forward-only-note">{name} forwarded this thread.</p>;
  }
  const bodyHit = findHit?.field === "body" && findHit.messageID === message.id ? findHit : null;
  const parts = findQuery.trim()
    ? highlightPlain(plain, findQuery, bodyHit, "body", message.id)
    : splitHighlight(plain, searchTerms).map((part) => ({
        kind: part.mark ? ("mark" as const) : ("text" as const),
        value: part.value,
        current: false,
      }));
  return (
    <div className={wrapClass}>
      <div className="bubble-body is-plain">
        <p>
          <LinkedParts parts={parts} />
        </p>
      </div>
      {fade}
    </div>
  );
}

function makeLinearNote(event: { target: EventTarget | null; preventDefault(): void; stopPropagation(): void }): boolean {
  const link = linkElement(event.target)?.closest("a.z8l-linear-make");
  if (!(link instanceof HTMLAnchorElement)) return false;
  event.preventDefault();
  event.stopPropagation();
  if (link.dataset.phase === "saving") return true;
  const title = link.getAttribute("data-linear-title")?.trim() || "Meeting note";
  const detail = link.getAttribute("data-linear-detail")?.trim() || title;
  const assignee = link.getAttribute("data-linear-assignee")?.trim() || detail.match(/^\[([^\]]+)\]/)?.[1]?.trim();
  const description = [assignee ? `Assignee: ${assignee}` : "", detail].filter(Boolean).join("\n\n");
  link.dataset.phase = "saving";
  link.textContent = "Opening";
  void (async () => {
    try {
      const open = desktopAPI()?.linearOpenDraft;
      if (!open) throw new Error("Linear needs the Electron app.");
      await open({ title, description, teamId: getLinear().defaultTeamId });
      link.dataset.phase = "";
      link.textContent = "Linear";
    } catch {
      link.dataset.phase = "";
      link.textContent = "Retry";
    }
  })();
  return true;
}

function linkElement(target: EventTarget | null): Element | null {
  if (target instanceof Element) return target;
  if (target instanceof Node) return target.parentElement;
  return null;
}

/** Looks good, Hold, and Send now send the vote in this thread. They do not open a compose. */
function sendReviewButton(event: {
  target: EventTarget | null;
  preventDefault(): void;
  stopPropagation(): void;
}, messageID: string): boolean {
  const link = linkElement(event.target)?.closest("a");
  if (!link) return false;
  const action = link.getAttribute("data-action");
  const mail = mailtoFromLinkClick(event.target);
  const label = (link.textContent ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  const fromLabel =
    label === "looks good" ? REVIEW_REPLY_KEYWORDS.looks_good
    : label === "hold" ? REVIEW_REPLY_KEYWORDS.hold
    : label === "send now" ? REVIEW_REPLY_KEYWORDS.send_now
    : null;
  const fromMail = mail ? reviewVoteKeyword(mail.subject, mail.body) : null;
  const keyword =
    (action === "looks_good" ? REVIEW_REPLY_KEYWORDS.looks_good : null) ||
    (action === "hold" ? REVIEW_REPLY_KEYWORDS.hold : null) ||
    (action === "send_now" ? REVIEW_REPLY_KEYWORDS.send_now : null) ||
    fromMail ||
    (fromLabel && messageIsReview(messageID) ? fromLabel : null);
  if (!keyword) return false;
  const to = mail?.to || messageFromAddress(messageID);
  const conversationID = conversationForMessage(messageID);
  if (!to || !conversationID) return false;
  event.preventDefault();
  event.stopPropagation();
  actions().sendReviewKeyword(conversationID, to, keyword);
  return true;
}

function messageIsReview(messageID: string): boolean {
  const state = getState();
  for (const [id, list] of Object.entries(state.messages)) {
    const message = list.find((item) => item.id === messageID);
    if (!message) continue;
    const subject = state.conversations.find((item) => item.id === id)?.subject ?? "";
    return /\[review\b/i.test(`${subject}\n${message.body}`) || /review window/i.test(message.body);
  }
  return false;
}

function conversationForMessage(messageID: string): string | null {
  const state = getState();
  for (const [id, list] of Object.entries(state.messages)) {
    if (list.some((item) => item.id === messageID)) return id;
  }
  return null;
}

function messageFromAddress(messageID: string): string | null {
  const state = getState();
  for (const list of Object.values(state.messages)) {
    const message = list.find((item) => item.id === messageID);
    if (message?.from.includes("@")) return message.from;
  }
  return null;
}

/** A mailto link in a message opens a new compose. */
function openComposeForMailto(event: {
  target: EventTarget | null;
  preventDefault(): void;
  stopPropagation(): void;
}): boolean {
  const mail = mailtoFromLinkClick(event.target);
  if (!mail) return false;
  event.preventDefault();
  event.stopPropagation();
  actions().beginCompose({ to: mail.to, toEmails: [mail.to] });
  return true;
}

function LinkedParts({
  parts,
}: {
  parts: { kind: "text" | "mark"; value: string; current: boolean }[];
}) {
  return parts.map((part, i) => {
    const segments = linkSegments(part.value);
    const nodes = segments.map((segment, j) =>
      segment.href ? (
        <a
          key={j}
          href={segment.href}
          target="_blank"
          rel="noreferrer noopener"
          onClick={(event) => {
            openComposeForMailto(event);
          }}
        >
          {segment.text}
        </a>
      ) : (
        <span key={j}>{segment.text}</span>
      ),
    );
    if (part.kind === "mark") {
      return (
        <mark key={i} className={part.current ? "thread-find is-current" : "thread-find"}>
          {nodes}
        </mark>
      );
    }
    return <span key={i}>{nodes}</span>;
  });
}

const ForwardNotesReady = createContext(true);

const ForwardedNotes = memo(ForwardedNotesView);
function ForwardedNotesView({
  message,
  people,
  compact,
  findQuery,
  findHit,
}: {
  message: Message;
  people: Record<string, Person>;
  compact?: boolean;
  findQuery: string;
  findHit: ThreadFindHit | null;
}) {
  const notesReady = useContext(ForwardNotesReady);
  const notes = useMemo(
    () => (notesReady && !message.reaction?.emoji ? forwardedNotesForMessage(message) : []),
    [notesReady, message],
  );
  if (!notes.length) return null;
  return (
    <div className="forward-run">
      <div className="forward-run-rule" role="separator">
        <Forward size={12} />
        <span>Forwarded</span>
      </div>
      {notes.map((note, index) => (
        <ForwardedBubble
          key={`${message.id}:fwd:${index}`}
          note={note}
          noteIndex={index}
          source={message}
          people={people}
          compact={compact}
          findQuery={findQuery}
          findHit={findHit}
        />
      ))}
      <div className="forward-run-rule is-end" role="separator">
        <span>End of forwarded</span>
      </div>
    </div>
  );
}

function ForwardedBubble({
  note,
  noteIndex,
  source,
  people,
  compact,
  findQuery,
  findHit,
}: {
  note: ForwardedNote;
  noteIndex: number;
  source: Message;
  people: Record<string, Person>;
  compact?: boolean;
  findQuery: string;
  findHit: ThreadFindHit | null;
}) {
  const searchTerms = useSearchTerms();
  const bubbleRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; returnTo: HTMLElement | null } | null>(null);
  const [rawSection, setRawSection] = useState<RawSection | null>(null);
  const known = note.email ? personForEmail(people, note.email) : undefined;
  const person: Person = known ?? {
    name: note.name,
    email: note.email,
    initials: initialsFrom(note.name),
    color: "gray",
  };
  const name = known?.name || note.name;
  const plain = editorPlainText(note.html);
  const sentAt = forwardedIso(note.sent) || source.sentAt;
  const closeMenu = () => setMenu(null);
  const finish = () => {
    const target = bubbleRef.current;
    closeMenu();
    if (target) restoreContextMenuFocus(target);
  };
  const flagParsingIssue = async (category: ParserFlagCategory, noteText?: string) => {
    const snapshot = captureForwardedParserFlagSnapshot({
      source,
      note,
      noteIndex,
    });
    if (parserFlagNeedsNote(category)) {
      let failure: string | null = null;
      const ok = await commitParserFlag(snapshot, category, noteText, {
        onError: (message) => {
          failure = message;
        },
      });
      if (ok) closeMenu();
      return ok ? null : (failure ?? "Couldn't save the flag.");
    }
    closeMenu();
    void commitParserFlag(snapshot, category, null);
    return null;
  };
  return (
    <div
      className={compact ? "bubble-row is-in is-compact is-forwarded" : "bubble-row is-in is-forwarded"}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setMenu({ x: event.clientX, y: event.clientY, returnTo: bubbleRef.current });
      }}
    >
      <div className="bubble-avatar">
        <Avatar person={{ ...person, name }} size={compact ? 22 : 28} title={note.email || name} />
      </div>
      <div className="bubble-col">
        <div className="bubble-meta">
          <strong className="bubble-name">
            <HighlightedText text={name} terms={searchTerms} />
          </strong>
          {note.sent ? <time>{forwardedWhen(note.sent)}</time> : null}
        </div>
        <div
          ref={bubbleRef}
          tabIndex={-1}
          className="bubble"
          role="group"
          aria-label={`Forwarded message from ${name}`}
        >
          {note.signatureOnly ? (
            <p className="forward-only-note">{name} forwarded this thread.</p>
          ) : (
            <HtmlBody
              html={note.html}
              findQuery={findQuery}
              findHit={findHit}
              messageID={source.id}
              terms={searchTerms}
              senderName={name}
            />
          )}
        </div>
      </div>
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} returnTo={menu.returnTo} onClose={closeMenu}>
          <MenuSubmenu label="Copy" icon={<Copy size={14} strokeWidth={1.75} />}>
            <MenuItem
              icon={<Copy size={14} strokeWidth={1.75} />}
              onClick={() => {
                void navigator.clipboard.writeText(formatCopiedMessage(name, sentAt, plain));
                finish();
              }}
            >
              Copy message
            </MenuItem>
            <MenuItem
              icon={<Quote size={14} strokeWidth={1.75} />}
              onClick={() => {
                void navigator.clipboard.writeText(quotedLines(plain));
                finish();
              }}
            >
              Copy as quote
            </MenuItem>
          </MenuSubmenu>
          <MenuDivider />
          <MenuItem
            icon={<FileCode size={14} strokeWidth={1.75} />}
            disabled={!note.html}
            onClick={() => {
              if (!note.html) return;
              setRawSection("html");
              closeMenu();
            }}
          >
            View HTML
          </MenuItem>
          <ParserFlagMenuItems onPick={flagParsingIssue} />
        </ContextMenu>
      ) : null}
      {rawSection ? (
        <ForwardedRawSheet
          note={note}
          source={source}
          plain={plain}
          sentAt={sentAt}
          section={rawSection}
          returnFocus={bubbleRef.current}
          onSection={setRawSection}
          onClose={() => setRawSection(null)}
        />
      ) : null}
    </div>
  );
}

function ForwardedRawSheet({
  note,
  source,
  plain,
  sentAt,
  section,
  returnFocus,
  onSection,
  onClose,
}: {
  note: ForwardedNote;
  source: Message;
  plain: string;
  sentAt: string;
  section: RawSection;
  returnFocus: HTMLElement | null;
  onSection: (section: RawSection) => void;
  onClose: () => void;
}) {
  const state = getState();
  const conversation = state.conversations.find((item) => item.id === source.conversationID);
  if (!conversation) return null;
  const from = note.email || note.name;
  const message: Message = {
    id: `${source.id}:fwd`,
    conversationID: source.conversationID,
    from,
    fromName: note.name,
    sentAt,
    body: plain,
    recipientEmails: [],
    attachments: [],
    htmlBody: note.html,
    rawHtmlBody: note.html,
  };
  const people = {
    ...state.people,
    [from.toLowerCase()]: { ...(state.people[from.toLowerCase()] ?? {}), name: note.name },
  };
  return (
    <RawMessageSheet
      state={{ people }}
      conversation={{ ...conversation, subject: note.subject || conversation.subject }}
      message={message}
      section={section}
      focusKey={section}
      returnFocus={returnFocus}
      onSection={onSection}
      onClose={onClose}
    />
  );
}

function forwardedIso(sent: string): string {
  const time = parseForwardedSent(sent);
  return Number.isNaN(time) ? "" : new Date(time).toISOString();
}

function forwardedWhen(sent: string): string {
  const iso = forwardedIso(sent);
  if (!iso) return sent.trim();
  const date = new Date(iso);
  const clock = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (date.toDateString() === new Date().toDateString()) return clock;
  const day = date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `${day}, ${clock}`;
}

function HtmlBody({
  html,
  findQuery,
  findHit,
  messageID,
  terms,
  senderName,
  sentAt,
}: {
  html: string;
  findQuery: string;
  findHit: ThreadFindHit | null;
  messageID: string;
  terms: readonly string[];
  senderName: string;
  sentAt?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const linear = useLinear();
  const [fullTable, setFullTable] = useState<string | null>(null);
  const viewer = useInlineImageZoom(ref, html, senderName, sentAt);
  // A stable object: React resets innerHTML when this prop changes identity, which would drop the
  // inline image wrappers (and find marks) on every unrelated re-render, even mid-click.
  const markup = useMemo(() => ({ __html: html }), [html]);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    if (findQuery.trim()) {
      const hit = findHit?.field === "body" && findHit.messageID === messageID ? findHit : null;
      highlightHtmlRoot(root, findQuery, hit, "body", messageID);
      return;
    }
    highlightHtmlTerms(root, terms);
  }, [html, findQuery, findHit, messageID, terms]);
  return (
    <>
      <div
        ref={ref}
        className={linear.configured ? "bubble-body is-html is-linear" : "bubble-body is-html"}
        dangerouslySetInnerHTML={markup}
        onClick={(event) => {
          if (makeLinearNote(event)) return;
          if (sendReviewButton(event, messageID)) return;
          if (openComposeForMailto(event)) return;
          const target = event.target;
          if (!(target instanceof Element)) return;
          const button = target.closest("[data-z8l-grid-full]");
          if (!button || !ref.current?.contains(button)) return;
          const table = button.parentElement?.querySelector("table.z8l-grid");
          if (!table) return;
          event.preventDefault();
          event.stopPropagation();
          setFullTable(table.outerHTML);
        }}
      />
      {viewer}
      {fullTable ? <GridFullScreen html={fullTable} onClose={() => setFullTable(null)} /> : null}
    </>
  );
}

function plainBody(message: Message): string {
  const rawHtml = message.htmlBody?.trim() || (looksLikeHtml(message.body) ? message.body : "");
  if (rawHtml) return editorPlainText(emailHtmlForBubble(rawHtml));
  return decodeHtmlEntities(message.body).trim();
}

function quotedBodyFrom(messages: Message[], email: string | null, selfEmail?: string): string | null {
  const self = selfEmail?.toLowerCase();
  const message = email
    ? [...messages].reverse().find((item) => item.from.toLowerCase() === email.toLowerCase())
    : [...messages].reverse().find((item) => item.from.toLowerCase() !== self);
  if (!message) return null;
  const html = message.htmlBody?.trim();
  if (html) return html;
  const plain = decodeHtmlEntities(message.body).trim();
  return plain || null;
}

function senderPerson(state: ThreadPaneState): Person | null {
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

function replyPlaceholder(others: Person[]): string {
  return replyPlaceholderText(others);
}

export type RawSection = "headers" | "plain" | "mime" | "html";

function replyAround(
  selfEmail: string | undefined,
  conversationID: string,
  message: Message,
  mode: "reply" | "replyAll",
) {
  const { to, cc } =
    mode === "reply" ? replyFromMessage(message, selfEmail) : replyAllFromMessage(message, selfEmail);
  actions().setReplyAddressing(conversationID, { to, cc, bcc: [] });
  allowReplyFieldFocus();
  requestAnimationFrame(() => document.querySelector<HTMLElement>(".composer-editor")?.focus());
}

function pickForwardMessages(
  conversationID: string,
  scope: "message" | "latest" | "thread",
  message?: Message,
): Message[] {
  const all = (getState().messages[conversationID] ?? []).filter((item) => !item.isDraft);
  if (scope === "thread") return all;
  if (scope === "latest") return all.slice(-1);
  if (message) {
    const match = all.find((item) => item.id === message.id) ?? message;
    return [match];
  }
  return all.slice(-1);
}

const QUIET_FORWARD = () => undefined;
const ForwardMessages = memo(ForwardMessagesView);
function ForwardMessagesView({
  parentID,
  sourceIDs,
  childID,
  state,
  compact,
  runStyle,
  findQuery,
  findHit,
  onReply,
  onViewRaw,
}: {
  parentID: string;
  sourceIDs: string[];
  childID: string | null;
  state: ThreadPaneState;
  compact: boolean;
  runStyle: ThreadRunStyle;
  findQuery: string;
  findHit: ThreadFindHit | null;
  onReply: (message: Message, mode: "reply" | "replyAll") => void;
  onViewRaw: (message: Message, section: RawSection, returnTo?: HTMLElement | null) => void;
}) {
  const byID = new Map((state.messages[parentID] ?? []).map((message) => [message.id, message]));
  const source = sourceIDs.flatMap((id) => {
    const message = byID.get(id);
    return message ? [message] : [];
  });
  const seen = new Set<string>();
  const threadIDs = forwardThreadIDs(state.conversations, parentID, sourceIDs);
  if (childID && !threadIDs.includes(childID)) threadIDs.push(childID);
  // A reaction stays a chip on its message. The quoted history inside the reaction mail is not a forward.
  const notes = visibleThreadMessages(threadIDs.flatMap((id) => state.messages[id] ?? [])).filter((message) => {
      if (message.isDraft && !message.scheduledAt) return false;
      if (seen.has(message.id)) return false;
      seen.add(message.id);
      return true;
    })
    .sort((a, b) => (a.sentAt < b.sentAt ? -1 : a.sentAt > b.sentAt ? 1 : 0));
  return (
    <>
      {source.map((message) => (
        <Fragment key={sentMessageRenderKey(message.id)}>
          <ForwardedNotes
            message={message}
            people={state.people}
            compact={compact}
            findQuery={findQuery}
            findHit={findHit}
          />
          <Bubble
            message={message}
            person={personForEmail(state.people, message.from)}
            threadMessages={source}
            outgoing={isOwnMessage(message, selfEmailSet(state.account))}
            queued={Boolean(queuedIDForMessage(message.id, state.undoSendIDs))}
            grouped={false}
            runRole="solo"
            runStyle={runStyle}
            findQuery={findQuery}
            findHit={findHit}
            compact={compact}
            forcePeeled
            subject={conversationSubject(state, message.conversationID)}
            onReply={onReply}
            onForward={QUIET_FORWARD}
            onViewRaw={onViewRaw}
            state={state}
          />
        </Fragment>
      ))}
      {notes.map((message) => (
        <Bubble
          key={sentMessageRenderKey(message.id)}
          message={message}
          person={personForEmail(state.people, message.from)}
          threadMessages={notes}
          outgoing={isOwnMessage(message, selfEmailSet(state.account))}
            queued={Boolean(queuedIDForMessage(message.id, state.undoSendIDs))}
          grouped={false}
          runRole="solo"
          runStyle={runStyle}
          findQuery={findQuery}
          findHit={findHit}
          compact={compact}
          forcePeeled
          subject={conversationSubject(state, message.conversationID)}
          onReply={onReply}
          onForward={QUIET_FORWARD}
          onViewRaw={onViewRaw}
          state={state}
        />
      ))}
    </>
  );
}

function copySenderName(state: ThreadPaneState, message: Message): string {
  const person = state.people[message.from.toLowerCase()] ?? state.people[message.from];
  if (state.account && isOwnMessage(message, selfEmailSet(state.account)) && !person?.name.trim()) {
    return state.account.displayName;
  }
  return bubbleName(message, person).trim() || message.from;
}

function copyVisibleBody(message: Message): string {
  return splitSignature(plainBody(message), message.signatureBody).body.trim();
}

function copyMessageText(name: string, message: Message) {
  return formatCopiedMessage(name, message.sentAt, copyVisibleBody(message));
}

function quotedLines(text: string) {
  return text
    .split("\n")
    .map((line) => (line.startsWith(">") ? line : `> ${line}`))
    .join("\n");
}

function fullHtmlBody(message: Message) {
  const html = message.rawHtmlBody?.trim() || message.htmlBody?.trim();
  if (html) return html;
  if (looksLikeHtml(message.body)) return message.body;
  return "";
}

function conversationSubject(state: ThreadPaneState, conversationID: string) {
  return state.conversations.find((item) => item.id === conversationID)?.subject ?? "";
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const RAW_SECTION_TITLE: Record<RawSection, string> = {
  headers: "Headers",
  plain: "Plain body",
  mime: "Full MIME",
  html: "Rendered HTML",
};

function rawSheetChips(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>("[data-raw-item]")).filter((el) => {
    if ("disabled" in el && (el as HTMLButtonElement).disabled) return false;
    return el.offsetParent !== null;
  });
}

function rawSectionChips(root: HTMLElement | null): HTMLElement[] {
  return rawSheetChips(root).filter((el) => el.dataset.rawKey !== "close");
}

function isRawSection(value: string | undefined): value is RawSection {
  return value === "headers" || value === "plain" || value === "mime" || value === "html";
}

function orderedMessages(messages: Message[]): Message[] {
  return [...messages].sort((a, b) => a.sentAt.localeCompare(b.sentAt) || a.id.localeCompare(b.id));
}

function rawDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "long", timeStyle: "medium" });
}

function headerBlockText(groups: [string, string][][]): string {
  return groups.map((rows) => rows.map(([label, value]) => `${label}: ${value}`).join("\n")).join("\n\n");
}

function RawHeadersPopover({ groups }: { groups: [string, string][][] }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <div className="raw-headers-anchor">
      <button
        type="button"
        className="ghost-chip raw-headers-trigger"
        data-raw-item=""
        data-raw-key="header-list"
      >
        Headers
      </button>
      <div className="raw-headers-popover" role="region" aria-label="Headers">
        <div className="raw-headers-popover-card">
        <div className="raw-headers-popover-bar">
          <button
            type="button"
            className="ghost-chip"
            data-raw-item=""
            data-raw-key="copy-headers"
            onClick={() => {
              void navigator.clipboard.writeText(headerBlockText(groups));
              setCopied(true);
              window.clearTimeout(timer.current);
              timer.current = window.setTimeout(() => setCopied(false), 1200);
            }}
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
        <div className="raw-thread">
          {groups.map((rows, index) => (
            <dl key={index} className="raw-headers">
              {rows.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          ))}
        </div>
        </div>
      </div>
    </div>
  );
}

function messageHeaderRows(
  message: Message,
  subject: string,
  people: Record<string, { name?: string }>,
): [string, string][] {
  const name = people[message.from.toLowerCase()]?.name ?? message.from;
  return [
    ["From", `${name} <${message.from}>`],
    ["To", message.recipientEmails.join(", ")],
    ["Date", rawDate(message.sentAt)],
    ["Subject", subject],
    ["Message-ID", message.gmailMessageID ?? ""],
  ].filter((row): row is [string, string] => row[1].trim().length > 0);
}

function messagePlain(message: Message): string {
  return [message.body, (message.quotedBody ?? "").trim()].filter(Boolean).join("\n\n");
}

function htmlFragment(html: string): string {
  if (!/<\s*(html|body)\b/i.test(html)) return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const styles = [...doc.head.querySelectorAll("style")].map((node) => node.outerHTML).join("");
  return styles + (doc.body?.innerHTML ?? html);
}

function threadPlain(messages: Message[], people: Record<string, { name?: string }>): string {
  return orderedMessages(messages)
    .map((message) => {
      const name = people[message.from.toLowerCase()]?.name ?? message.from;
      return `${name} <${message.from}>\n${rawDate(message.sentAt)}\n\n${messagePlain(message)}`;
    })
    .join("\n\n——\n\n");
}

function threadHtml(messages: Message[], people: Record<string, { name?: string }>): string {
  const ordered = orderedMessages(messages);
  if (!ordered.some((message) => fullHtmlBody(message))) return "";
  return ordered
    .map((message) => {
      const name = people[message.from.toLowerCase()]?.name ?? message.from;
      const html = fullHtmlBody(message);
      const body = html
        ? htmlFragment(html)
        : `<pre style="margin:0;white-space:pre-wrap;font:13px ui-monospace,monospace">${escapeHtml(messagePlain(message))}</pre>`;
      return `<section class="z8l-thread-msg"><p class="z8l-thread-kicker">${escapeHtml(name)} · ${escapeHtml(rawDate(message.sentAt))}</p><div>${body}</div></section>`;
    })
    .join("");
}

export function RawMessageSheet({
  state,
  conversation,
  message,
  messages,
  section,
  focusKey,
  returnFocus,
  onSection,
  onClose,
}: {
  state: { people: Record<string, { name?: string }> };
  conversation: Conversation;
  message?: Message;
  /** Whole thread, oldest first. Omit to show one message. */
  messages?: Message[];
  section: RawSection;
  /** Chip to focus on open. Falls back to the visible section. */
  focusKey?: string | null;
  /** Opener that receives focus and the presence ring after Escape or Close. */
  returnFocus?: HTMLElement | null;
  onSection: (section: RawSection) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const returnFocusRef = useRef(returnFocus ?? null);
  returnFocusRef.current = returnFocus ?? null;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onSectionRef = useRef(onSection);
  onSectionRef.current = onSection;
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const thread = messages != null;
  const headerGroups = thread
    ? orderedMessages(messages).map((item) => messageHeaderRows(item, conversation.subject, state.people))
    : message
      ? [messageHeaderRows(message, conversation.subject, state.people)]
      : [];
  const plain = thread ? threadPlain(messages, state.people) : message ? messagePlain(message) : "";
  const html = thread ? threadHtml(messages, state.people) : message ? fullHtmlBody(message) : "";

  const close = (restore: boolean) => {
    const target = restore ? (returnFocusRef.current ?? restoreRef.current) : null;
    onCloseRef.current();
    if (target) restoreContextMenuFocus(target);
  };

  const focusChip = (chip: HTMLElement | null, sectionToo: boolean) => {
    if (!chip) return;
    chip.focus({ preventScroll: true });
    const key = chip.dataset.rawKey ?? "";
    setSelectedKey(key || null);
    if (sectionToo && isRawSection(key)) onSectionRef.current(key);
  };

  useLayoutEffect(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || active === dialogRef.current || dialogRef.current?.contains(active)) return;
    restoreRef.current = active;
  }, []);

  useLayoutEffect(() => {
    const chips = rawSheetChips(dialogRef.current);
    const wanted = focusKey || section;
    const match =
      chips.find((el) => el.dataset.rawKey === wanted) ??
      chips.find((el) => el.dataset.rawKey === "close") ??
      chips[0] ??
      dialogRef.current;
    match?.focus({ preventScroll: true });
    if (match instanceof HTMLElement && match.dataset.rawKey) setSelectedKey(match.dataset.rawKey);
    const id = window.requestAnimationFrame(() => {
      if (match && document.activeElement !== match) match.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === "Process") return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close(true);
        return;
      }
      if (event.key !== "Tab") return;
      event.preventDefault();
      event.stopPropagation();
      const chips = rawSheetChips(dialogRef.current);
      if (!chips.length) {
        dialogRef.current?.focus({ preventScroll: true });
        return;
      }
      const target = event.target instanceof HTMLElement ? event.target : null;
      const active = target ? chips.indexOf(target) : -1;
      const next = chips[stepPersonItem(chips.length, active, "Tab", event.shiftKey)];
      next?.focus({ preventScroll: true });
      if (next?.dataset.rawKey) setSelectedKey(next.dataset.rawKey);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target?.tagName === "IFRAME" || target?.closest("iframe")) return;

    if (event.key === "Enter" && target === dialogRef.current) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }

    if (
      event.key === "ArrowDown" ||
      event.key === "ArrowUp" ||
      event.key === "ArrowRight" ||
      event.key === "ArrowLeft" ||
      event.key === "Home" ||
      event.key === "End"
    ) {
      const sections = rawSectionChips(dialogRef.current);
      if (!sections.length) return;
      event.preventDefault();
      event.stopPropagation();
      const active = target ? sections.indexOf(target) : -1;
      focusChip(sections[stepPersonItem(sections.length, active, event.key)] ?? null, true);
    }
  };

  const chipClass = (key: string, current = false) =>
    [
      key === "close" ? "attach-preview-chip" : "ghost-chip raw-section-chip",
      current ? "is-current" : "",
      selectedKey === key ? "is-selected" : "",
    ]
      .filter(Boolean)
      .join(" ");

  const htmlFrame = section === "html" && Boolean(html);

  return createPortal(
    <div className="attach-preview-overlay" role="presentation" onMouseDown={() => close(true)}>
      <div
        ref={dialogRef}
        className="attach-preview-card raw-preview-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="raw-preview-title"
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={onDialogKeyDown}
      >
        <header className="attach-preview-header">
          <div className="attach-preview-heading">
            <span className="attach-preview-kicker">{thread ? "Whole thread" : "View raw"}</span>
            <strong id="raw-preview-title">{section === "html" ? "HTML" : RAW_SECTION_TITLE[section]}</strong>
          </div>
          {section === "html" && headerGroups.length > 0 ? <RawHeadersPopover groups={headerGroups} /> : null}
          <button
            className={chipClass("close")}
            type="button"
            data-raw-item=""
            data-raw-key="close"
            onClick={() => close(true)}
            onFocus={() => setSelectedKey("close")}
            onPointerEnter={() => setSelectedKey("close")}
          >
            Close
          </button>
        </header>
        <div className={htmlFrame ? "attach-preview-body html-preview-body" : "attach-preview-body raw-preview-body"}>
          {section === "headers" ? (
            <div className="raw-thread">
              {headerGroups.map((rows, index) => (
                <dl key={index} className="raw-headers">
                  {rows.map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              ))}
            </div>
          ) : null}
          {section === "plain" ? <pre>{plain}</pre> : null}
          {section === "mime" && message ? <pre>{message.body}</pre> : null}
          {section === "html" && html ? (
            <RawHtmlViewer
              html={html}
              variant="fill"
              reviewReply={message ? { conversationID: message.conversationID, to: message.from } : undefined}
              onMarkSignature={
                message
                  ? (text) => actions().lockSignature(message.from, text, message.conversationID, message.id)
                  : undefined
              }
            />
          ) : null}
          {section === "html" && !html ? <p className="raw-preview-empty">This message has no HTML part.</p> : null}
        </div>
        <footer className="attach-preview-footer">
        </footer>
      </div>
    </div>,
    document.body,
  );
}
