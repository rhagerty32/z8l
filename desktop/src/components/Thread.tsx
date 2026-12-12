import { SharedThreadBadge } from "./spaces/SharedLite";
import { inviteRowTitle } from "../invites/inviteFormat";
import { partialSnippetText } from "../partialSnippet";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useAttachmentDrop } from "../attachmentDrop";
import { AttachDropOverlay } from "./AttachDropOverlay";
import { createPortal } from "react-dom";
import { desktopAPI } from "../desktopApi";
import { UnsubscribeBar } from "./UnsubscribeBar";
import { CopyLinkItems } from "./CopyLinkItems";
import { emailHtmlForBubble, looksLikeHtml, messageBubbleHtml, messageBubblePlain, messageUsesRichPreview, parseForwardedThread, type ForwardedNote } from "../emailHtml";
import { decodeHtmlEntities } from "../htmlEntities.ts";
import { HtmlPreviewModal, RawHtmlViewer } from "./lazyViews";
import { editorPlainText } from "../editorSettings";
import { allowReplyFieldFocus } from "../replyFocus";
import { conversationTitle, dateSeparator, messageTime, personForEmail, scheduledSendLabel, snippet } from "../format";
import { beginSplitDrag, listCardRect, useSplitDrag } from "../threadSplitDrag";
import { Icon } from "../icons";
import { TodoToggle } from "./TodoToggle";
import { stepPersonItem } from "../personPopoverNav";
import { bubbleName, givenNameFrom, initialsFrom, isOwnMessage, selfEmailSet } from "../person";
import { previewBodyCap, useAppPrefs } from "../appPrefs";
import { richPreviewBodyCap } from "../htmlFrameSize";
import { reportTyping, typerLabel, useThreadTypers } from "../typingStore";
import { sharedTypingIds, typingKeysForThread } from "../threadFingerprint";
import { assembleReply, buildDraftPrompt } from "../replyDraft";
import { ArrowLeft, Check, Copy, FileCode, Forward, Quote, Reply, ReplyAll } from "lucide-react";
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
import { actions, getState, useAppPick, useAppStable, type StableState } from "../store";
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
  type TimelineItem,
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
  decideThreadOpenScrollTarget,
  elementOffsetInScroller,
  firstUnreadMessageId,
  scrollTopForFirstUnread,
  shouldPinThreadOnResize,
} from "../threadOpenScroll";
import type { Conversation, Message, Person } from "../types";
import { inviteBodyPlan } from "../invites/inviteBody";
import { isCalendarAttachment } from "../invites/inviteAttachments";
import { HiddenInviteFileNote, MessageInviteCard, PendingInviteCard } from "../invites/MessageInviteCard";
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
import { DedupeContext, clearPendingReveal, onRevealAttachment, pendingRevealFor, useThreadDedupe } from "../attachmentDedupeState";
import { Avatar, AvatarStack } from "./Avatar";
import { PersonProfilePopover, profileAnchorRect } from "./PersonProfilePopover";
import { Composer, scheduleHelpFor } from "./Composer";
import { getReplyDraft, replyDrafts, useReplyDraftExternal, useReplyDraftHasText } from "../replyDrafts";
import { ConversationActionsMenu } from "./ConversationActionsMenu";
import { GrokBotHeaderButton } from "./GrokBotSend";
import { ReviewDetail } from "./ReviewSurfaces";
import { SlackHeaderButton } from "./SlackHeaderButton";
import { ContextMenu, MenuDivider, MenuItem, MenuSubmenu, contextMenuReturnTarget, restoreContextMenuFocus } from "./ContextMenu";
import { MessageReactionChips, MessageReactionRow } from "./MessageReactions";
import { getPendingReactions, reactToMessage } from "../messageReactions";
import { useReactionChips } from "../reactionChips";
import {
  REACTION_BLOCK_COPY,
  reactionBlockFor,
  reactionRecipients,
  visibleThreadMessages,
  type ReactionViewer,
} from "../reactionRules";
import { pushActionToast } from "../actionToast";
import { inferReplyMode, replyAddressing, uniquedEmails } from "./RecipientEditor";
import { isHubSpotLoggingBccEmail } from "../hubspotStore";
import { replyAllFromMessage, replyFromMessage } from "../replyRecipients";
import { useWorkspaceFind } from "../workspaceFind";
import { useThreadMotion } from "../useThreadMotion";
import { NewMessagePill } from "./NewMessagePill";
import { loadThreadMotion, threadMotionRuntime } from "../threadMotionLoader";
import { useInlineImageZoom } from "./InlineImageZoom";

type ReplyComposerProps = Omit<ComponentProps<typeof Composer>, "value" | "onChange"> & { conversationId: string };

/**
 * The reply editor with its own text state. Keystrokes update this component and `replyDrafts`
 * (memory now, storage on a debounce); the rest of the app does not hear about them. Outside changes
 * (an AI draft, a restore after a failed send, a discard) arrive through `useReplyDraftExternal`.
 */
function ReplyComposer({ conversationId, ...props }: ReplyComposerProps) {
  const external = useReplyDraftExternal(conversationId);
  const [value, setValue] = useState(() => replyDrafts.get(conversationId));
  const [seenRev, setSeenRev] = useState(external.rev);
  if (seenRev !== external.rev) {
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
  return <Composer {...props} value={value} onChange={onChange} />;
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

export function Thread({
  conversation,
  active = true,
  onActivate,
  canDragPane = false,
  dataPaneId,
  slot,
  restIndex,
}: {
  conversation: Conversation;
  active?: boolean;
  onActivate?: () => void;
  canDragPane?: boolean;
  dataPaneId?: string;
  slot?: string;
  restIndex?: number;
}) {
  const state = useAppStable();
  const navState = useAppPick(["nav", "gmailLabels", "search"]);
  const searchQuery = navState.search;
  const prefs = useAppPrefs();
  useShortcutBindings();
  const splitDrag = useSplitDrag();
  const [attachLanded, setAttachLanded] = useState(false);
  const landedTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(landedTimer.current), []);
  const attachDrop = useAttachmentDrop(conversation.id, {
    files: true,
    onLanded: () => {
      setAttachLanded(true);
      window.clearTimeout(landedTimer.current);
      landedTimer.current = window.setTimeout(() => setAttachLanded(false), 320);
    },
  });
  const splitSource = canDragPane && splitDrag.active && splitDrag.conversationID === conversation.id;
  const selfEmails = selfEmailSet(state.account);
  // Invite threads read like the event ("Fees & Revenue Share · follow-up"), not "Invitation: … @ Thu …".
  const title = conversation.invite ? inviteRowTitle(conversation) : conversationTitle(conversation, state.people, selfEmails);
  const rename = useSyncExternalStore(subscribeRenameDialog, getRenameDialog, getRenameDialog);
  const renaming = rename?.id === conversation.id && rename.surface === "thread";
  const others = conversation.participantEmails
    .filter((e) => !selfEmails.has(e.toLowerCase()) && !isHubSpotLoggingBccEmail(e))
    .map((e) => personForEmail(state.people, e) ?? state.people[e.toLowerCase()] ?? state.people[e])
    .filter((p): p is Person => Boolean(p));
  const allMessages = state.messages[conversation.id] ?? [];
  // Reaction emails are chips on the message they react to, not bubbles of their own.
  // An unsent draft lives in the composer, including when it is the only message in the thread.
  const messages = useMemo(
    () => visibleThreadMessages(allMessages).filter((message) => !(message.isDraft && !message.scheduledAt)),
    [allMessages],
  );
  const draftHasText = useReplyDraftHasText(conversation.id);
  const typers = useThreadTypers(conversation, messages);
  const typingKeys = useMemo(
    () => typingKeysForThread(conversation, messages),
    [conversation.gmailThreadID, messages],
  );
  const scroller = useRef<HTMLDivElement>(null);
  const [suggestedHTML, setSuggestedHTML] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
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
  const dedupeValue = useMemo(
    () => ({
      index: dedupeIndex,
      firstName: (email: string) => givenNameFrom(personForEmail(state.people, email)?.name ?? email),
      label: (email: string) =>
        accountEmail === email.toLowerCase() ? "You" : (personForEmail(state.people, email)?.name ?? email),
    }),
    [dedupeIndex, state.people, accountEmail],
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
      el.scrollTop = 0;
      return;
    }
    if (messagesScrollTop.current !== null) {
      el.scrollTop = messagesScrollTop.current;
      messagesScrollTop.current = null;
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
      if (name === "grok") {
        document.querySelector<HTMLButtonElement>(
          ".thread-pane:not(.is-inactive) [data-grok-opener], #shell-thread-actions [data-grok-opener], .shell.is-pop [data-grok-opener]",
        )?.click();
        return;
      }
      if (name === "slack") {
        document.querySelector<HTMLButtonElement>(".thread-pane:not(.is-inactive) [data-slack-opener], .shell.is-pop [data-slack-opener]")?.click();
      }
    };
    window.addEventListener(THREAD_COMMAND, onCommand as EventListener);
    return () => window.removeEventListener(THREAD_COMMAND, onCommand as EventListener);
  }, [active, conversation.id, threadFiles.length]);

  const names = useMemo(
    () => namesFromPeople(state.people, selfEmails),
    [state.people, state.account?.email],
  );
  const items = useMemo(() => timelineItems(messages, names), [messages, names]);
  const presented = useMemo(
    () => presentTimeline(items, digestMinCount(prefs.threadRunStyle, prefs.threadAutoDigest)),
    [items, prefs.threadRunStyle, prefs.threadAutoDigest],
  );
  const currentHit =
    workspaceFind.current?.conversationID === conversation.id ? workspaceFind.current : null;
  const stickToBottom = useRef(true);
  const blockResizePin = useRef(false);
  const openScrollPending = useRef<{
    threadID: string;
    firstUnreadID: string | null;
    done: boolean;
  } | null>(null);
  const openedThreadID = useRef(conversation.id);
  const findOpenRef = useRef(findOpen);
  findOpenRef.current = findOpen;
  if (openedThreadID.current !== conversation.id) {
    openedThreadID.current = conversation.id;
    stickToBottom.current = true;
    const firstUnreadID = firstUnreadMessageId(messages, allMessages);
    openScrollPending.current = {
      threadID: conversation.id,
      firstUnreadID,
      done: false,
    };
    blockResizePin.current = firstUnreadID !== null;
  }
  const motion = useThreadMotion({
    threadID: conversation.id,
    presented,
    scroller,
    stickToBottom,
    findOpen,
    filesView: threadView === "files",
    isOwn: (message) => isOwnMessage(message, selfEmails),
  });

  const searchTerms = useMemo(() => {
    if (findOpen && findQuery.trim()) return EMPTY_SEARCH_TERMS;
    return searchHighlightTerms(searchQuery);
  }, [findOpen, findQuery, searchQuery]);

  useEffect(() => {
    void loadThreadMotion()
      .then((rt) => rt.installExpandMotion())
      .catch(() => {});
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
    if (!el || findOpenRef.current) return;
    if (personSeed.mode !== "off" && personSeed.surface === "thread") return;
    if (attachSeed.mode !== "off") return;
    if (htmlSeed.mode !== "off") return;
    if (rawSeed.mode !== "off" && rawSeed.mode !== "return") return;
    if (!pending || pending.threadID !== conversation.id) {
      scrollThreadToEnd(el);
      return;
    }
    if (pending.done) return;

    const firstUnreadID = pending.firstUnreadID;
    if (firstUnreadID) {
      const digest = digestContaining(firstUnreadID, presented);
      if (digest && !expandedDigestIDs.has(digest.id)) return;
      const branch = runContaining(firstUnreadID, items);
      if (branch && branch.entries.length >= 3 && !expandedBranchIDs.has(branch.id)) return;
    }

    pending.done = true;

    if (!firstUnreadID) {
      stickToBottom.current = true;
      blockResizePin.current = false;
      scrollThreadToEnd(el);
      return;
    }

    const messageEl = el.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(firstUnreadID)}"]`);
    if (!messageEl) {
      stickToBottom.current = true;
      blockResizePin.current = false;
      scrollThreadToEnd(el);
      return;
    }

    const scrollerBox = el.getBoundingClientRect();
    const messageBox = messageEl.getBoundingClientRect();
    const offsetTop = elementOffsetInScroller(scrollerBox.top, el.scrollTop, messageBox.top);
    const scrollTarget = decideThreadOpenScrollTarget(firstUnreadID, {
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      firstUnreadOffsetTop: offsetTop,
      firstUnreadHeight: messageEl.offsetHeight,
    });
    if (scrollTarget === "bottom") {
      stickToBottom.current = true;
      blockResizePin.current = false;
      scrollThreadToEnd(el);
      return;
    }

    stickToBottom.current = false;
    blockResizePin.current = true;
    el.scrollTop = scrollTopForFirstUnread(offsetTop);
  }, [
    conversation.id,
    expandedDigestIDs,
    expandedBranchIDs,
    presented,
    items,
    personSeed,
    attachSeed,
    htmlSeed,
    rawSeed,
  ]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onScroll = () => {
      const atEnd = threadScrolledToEnd(el);
      stickToBottom.current = atEnd;
      if (atEnd) blockResizePin.current = false;
      noteThreadScrolling();
    };
    const onWheel = () => {
      noteThreadScrolling();
    };
    const pinIfStuck = () => {
      if (
        !shouldPinThreadOnResize({
          stickToBottom: stickToBottom.current,
          blockResizePin: blockResizePin.current,
          findOpen: findOpenRef.current,
        })
      ) {
        return;
      }
      scrollThreadToEnd(el);
    };
    const inner = el.firstElementChild;
    const ro = new ResizeObserver(pinIfStuck);
    ro.observe(el);
    if (inner instanceof HTMLElement) ro.observe(inner);
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("load", pinIfStuck, true);
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("load", pinIfStuck, true);
      window.clearTimeout(threadScrollIdle);
      threadScrolling = false;
      document.documentElement.classList.remove("is-thread-scrolling");
    };
  }, [conversation.id]);

  useEffect(() => {
    if (!active) return;
    const ids = sharedTypingIds(typingKeys);
    reportTyping(ids, draftHasText && ids.length > 0, {
      email: state.account?.email ?? "",
      name: state.account?.displayName ?? "",
    });
  }, [active, conversation.id, draftHasText, typingKeys, state.account?.email, state.account?.displayName]);

  useEffect(() => {
    if (!active) return;
    return () => reportTyping([], false, { email: state.account?.email ?? "", name: state.account?.displayName ?? "" });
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
    if (!active || !state.draftReplyAvailable || dismissed) return;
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
    dismissed,
    active,
  ]);

  const showsSuggestion =
    active &&
    state.draftReplyAvailable &&
    !dismissed &&
    !draftHasText &&
    Boolean(messages.at(-1) && !isOwnMessage(messages.at(-1)!, selfEmails)) &&
    (suggesting || Boolean(suggestedHTML));

  const runDraft = async () => {
    if (drafting) return;
    setDrafting(true);
    setDraftError(null);
    try {
      const html = await generateReply(state, conversation, messages, getReplyDraft(conversation.id));
      actions().setThreadDraft(conversation.id, html);
      setDismissed(true);
    } catch (error) {
      setDraftError(error instanceof Error ? error.message : "Couldn’t draft a reply.");
    } finally {
      setDrafting(false);
    }
  };

  const toggleBranch = (run: BranchRun) => {
    if (run.entries.length < 3) return;
    setExpandedBranchIDs((prev) => {
      const next = new Set(prev);
      if (next.has(run.id)) next.delete(run.id);
      else next.add(run.id);
      return next;
    });
  };

  const openHeaderProfile = (person: Person, opener: HTMLElement) => {
    const cluster = opener.closest<HTMLElement>(".thread-people") ?? opener;
    const face =
      cluster.querySelector<HTMLElement>(`[data-person-email="${CSS.escape(person.email)}"]`) ?? opener;
    const rect = profileAnchorRect(face);
    if (!rect) return;
    setHeaderProfile({ person, anchor: rect, returnFocus: opener });
  };

  const toggleDigest = (id: string) => {
    setExpandedDigestIDs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  useLayoutEffect(() => {
    threadMotionRuntime()?.flushExpandMotion(scroller.current);
  }, [expandedBranchIDs, expandedDigestIDs]);
  const findQueryActive = findOpen ? findQuery : "";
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
  const replyMode = addressingCustomized ? inferReplyMode(addressing, room) : "replyAll";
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
      <GrokBotHeaderButton conversation={conversation} />
      <SlackHeaderButton conversation={conversation} messages={messages} state={state} />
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
    const card = listCardRect(conversation.id);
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
      },
      event.nativeEvent,
    );
  };

  return (
    <DedupeContext.Provider value={dedupeValue}>
    <SearchTermsProvider terms={searchTerms}>
    <section
      className={[
        active ? "thread-pane" : "thread-pane is-inactive",
        splitSource ? "is-split-source" : "",
        attachDrop.over ? "is-attach-drop" : "",
        attachLanded ? "is-attach-landed" : "",
      ]
        .filter(Boolean)
        .join(" ")}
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
        {prefs.layoutMode === "single" && active && !popThreadQuery() ? (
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
        <div className="thread-heading">
          <span
            className={canDragPane ? "thread-kicker thread-subject-handle" : "thread-kicker"}
            title={canDragPane ? "Drag to move this pane" : undefined}
            onPointerDown={startPaneDrag}
          >
            {conversation.invite && conversation.invite.state !== "reply" ? "Invitation" : "Conversation"}
          </span>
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
            <SharedThreadBadge conversationId={conversation.id} />
            {renaming ? null : <SubjectCopyButton text={title} />}
          </h2>
        </div>
        <div className="thread-people">
          {others.length === 0 ? (
            <span>Just you</span>
          ) : others.length === 1 ? (
            <button
              type="button"
              className="thread-people-btn"
              data-profile-toggle=""
              title={`Profile · ${others[0]!.name}`}
              onClick={(event) => openHeaderProfile(others[0]!, event.currentTarget)}
            >
              <AvatarStack people={others} />
              <span>
                <HighlightedText text={others[0]!.name} terms={searchTerms} />
              </span>
            </button>
          ) : (
            <>
              <AvatarStack
                people={others}
                onPersonClick={(person, event) => openHeaderProfile(person, event.currentTarget)}
              />
              <span className="thread-people-names">
                {others.map((person, index) => (
                  <button
                    key={person.email}
                    type="button"
                    className="thread-person-name"
                    data-profile-toggle=""
                    title={`Profile · ${person.name}`}
                    onClick={(event) => openHeaderProfile(person, event.currentTarget)}
                  >
                    {index > 0 ? ", " : null}
                    <HighlightedText text={person.name} terms={searchTerms} />
                  </button>
                ))}
              </span>
            </>
          )}
        </div>
        {popActionsSlot
          ? createPortal(threadActions, popActionsSlot)
          : chromeActionsSlot
            ? createPortal(threadActions, chromeActionsSlot)
            : threadActions}
      </header>
      <UnsubscribeBar conversation={conversation} messages={messages} state={state} />
      <div ref={scroller} className="thread-scroll">
        <div className="thread-scroll-inner">
          <ReviewDetail state={state} conversationId={conversation.id} />
          {threadView === "files" ? (
            <ThreadAttachmentRail
              files={threadFiles}
              senderName={(email) =>
                personForEmail(state.people, email)?.name ?? email
              }
            />
          ) : (
            <>
          {motion.entries.map((entry) => (
            <TimelineRow
              key={entry.key}
              item={entry.item}
              motionKey={entry.key}
              state={state}
              expandedBranchIDs={expandedBranchIDs}
              expandedDigestIDs={expandedDigestIDs}
              findQuery={findQueryActive}
              findHit={findOpen ? currentHit : null}
              runStyle={prefs.threadRunStyle}
              compact={prefs.threadDensity === "compact"}
              onToggle={toggleBranch}
              onToggleDigest={toggleDigest}
              onFork={conversation.forkParentID ? undefined : (run) => actions().forkBranch(run, conversation.id)}
              onReply={(message, mode) => replyAround(state, conversation, message, mode, items)}
              onForward={(message) => forwardMessage(state, conversation, message)}
              onViewRaw={(message, section, returnTo) =>
                setRawView({ message, section, returnTo: returnTo ?? null })
              }
            />
          ))}
          {typers.map((typer) => (
            <TypingBubble
              key={typer.email}
              compact={prefs.threadDensity === "compact"}
              person={personForTyper(state, typer)}
              label={typerLabel(typer)}
            />
          ))}
            </>
          )}
        </div>
        <NewMessagePill count={motion.pill} label={motion.pillLabel} onJump={motion.jumpToLatest} />
      </div>
      {draftError ? <div className="draft-reply-error">{draftError}</div> : null}
      <ReplyComposer
        conversationId={conversation.id}
        placeholder={replyPlaceholder(others)}
        onSend={() => actions().sendReply(conversation.id)}
        reviewKey={conversation.id}
        accountId={state.account?.email}
        onSendReviewed={() => actions().sendReviewedReply(conversation.id)}
        scheduleHelp={scheduleHelpFor(state)}
        onScheduleLater={(sendAt) => actions().scheduleReply(conversation.id, sendAt)}
        hubspotDraftId={conversation.id}
        onDraftReply={() => void runDraft()}
        isDraftingReply={drafting}
        draftReplyEnabled={state.draftReplyAvailable}
        draftReplyHelp={state.draftReplyHelp}
        suggestionHtml={showsSuggestion ? suggestedHTML : null}
        suggestionPending={showsSuggestion && suggesting}
        onAcceptSuggestion={() => {
          if (!suggestedHTML) return;
          actions().setThreadDraft(conversation.id, suggestedHTML);
          setDismissed(true);
        }}
        people={Object.values(state.people)}
        labels={state.gmailLabels}
        quotedBody={(email) => quotedBodyFrom(messages, email, state.account?.email)}
        mergeContext={{
          recipient: state.people[addressing.to[0] ?? ""] ?? others[0] ?? null,
          sender: senderPerson(state),
          subject: conversation.subject,
        }}
        pendingLabels={state.pendingLabelsByThread[conversation.id] ?? []}
        onPendingLabelsChange={(labels) => actions().setPendingLabels(conversation.id, labels)}
        pendingAttachments={state.draftAttachmentsByThread[conversation.id] ?? []}
        onPendingAttachmentsChange={(files) => actions().setDraftAttachments(conversation.id, files)}
        replyToEmails={state.replyToEmailsByThread[conversation.id]}
        onSolo={(person) =>
          actions().setReplyAddressing(conversation.id, { to: [person.email], cc: [], bcc: [] })
        }
        onReplyAll={() => actions().applyReplyMode(conversation.id, "replyAll")}
        addressing={addressing}
        onAddressingChange={(next) => actions().setReplyAddressing(conversation.id, next)}
        replyMode={replyMode}
        onReplyModeChange={(mode) => {
          if (mode === "forward") {
            const message = messages.at(-1);
            if (message) forwardMessage(state, conversation, message);
            return;
          }
          actions().applyReplyMode(conversation.id, mode);
        }}
        dock="reply"
        canDiscard={Boolean(
          draftHasText ||
            state.draftAttachmentsByThread[conversation.id]?.length ||
            state.pendingLabelsByThread[conversation.id]?.length ||
            addressingCustomized,
        )}
        onDiscard={() => actions().clearReplyDraft(conversation.id)}
        sending={(state.messages[conversation.id] ?? []).some((message) => state.queuedSendIDs.includes(message.id))}
        noticeKey={conversation.id}
      />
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
            state={state}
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
          />
        </ContextMenu>
      ) : null}
      {rawView ? (
        <RawMessageSheet
          state={state}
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
          state={state}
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
        />
      ) : null}
    </section>
    </SearchTermsProvider>
    </DedupeContext.Provider>
  );
}

const EMPTY_SEARCH_TERMS: readonly string[] = [];

const THREAD_SCROLL_IDLE_MS = 140;
let threadScrolling = false;
let threadScrollIdle = 0;

function noteThreadScrolling() {
  if (!threadScrolling) {
    threadScrolling = true;
    document.documentElement.classList.add("is-thread-scrolling");
  }
  window.clearTimeout(threadScrollIdle);
  threadScrollIdle = window.setTimeout(() => {
    threadScrolling = false;
    document.documentElement.classList.remove("is-thread-scrolling");
  }, THREAD_SCROLL_IDLE_MS);
}

function scrollThreadToEnd(el: HTMLElement) {
  el.scrollTop = el.scrollHeight;
}

function threadScrolledToEnd(el: HTMLElement) {
  return el.scrollHeight - el.clientHeight - el.scrollTop <= 40;
}

function personForTyper(state: StableState, typer: { email: string; name: string }): Person {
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

function TypingBubble({
  person,
  label,
  compact,
}: {
  person: Person;
  label: string;
  compact: boolean;
}) {
  return (
    <div className={compact ? "bubble-row is-in is-compact is-typing" : "bubble-row is-in is-typing"}>
      <div className="bubble-avatar">
        <Avatar person={person} size={compact ? 22 : 28} title={person.email} />
      </div>
      <div className="bubble-col">
        <div className="bubble-meta">
          <strong className="bubble-name">{label} is typing…</strong>
        </div>
        <div className="bubble is-typing" aria-label={`${label} is typing`}>
          <span className="imessage-dots" aria-hidden>
            <i />
            <i />
            <i />
          </span>
        </div>
      </div>
    </div>
  );
}

function TimelineRow({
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
}: {
  item: PresentedItem;
  motionKey?: string;
  state: StableState;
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
  onForward: (message: Message) => void;
  onViewRaw: (message: Message, section: RawSection, returnTo?: HTMLElement | null) => void;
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
        onToggle={() => onToggleDigest(item.id)}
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
        queued={state.queuedSendIDs.includes(item.message.id)}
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
                  <Fragment key={message.id}>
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
                    queued={state.queuedSendIDs.includes(message.id)}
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

function SenderDigest({
  item,
  motionKey,
  state,
  expanded,
  findQuery,
  findHit,
  runStyle,
  compact,
  onToggle,
  onReply,
  onForward,
  onViewRaw,
}: {
  item: SenderDigestItem;
  motionKey?: string;
  state: StableState;
  expanded: boolean;
  findQuery: string;
  findHit: ThreadFindHit | null;
  runStyle: ThreadRunStyle;
  compact: boolean;
  onToggle: () => void;
  onReply: (message: Message, mode: "reply" | "replyAll") => void;
  onForward: (message: Message) => void;
  onViewRaw: (message: Message, section: RawSection, returnTo?: HTMLElement | null) => void;
}) {
  const person = personForEmail(state.people, item.from);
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
        onClick={onToggle}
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
            <Fragment key={message.id}>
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
              queued={state.queuedSendIDs.includes(message.id)}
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
  state: StableState,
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

function Bubble({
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
  subject,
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
  subject?: string;
  onReply: (message: Message, mode: "reply" | "replyAll") => void;
  onForward: (message: Message) => void;
  onViewRaw: (message: Message, section: RawSection, returnTo?: HTMLElement | null) => void;
}) {
  // On a shared sender (a list, a notification service) the name comes from this message's own From header.
  const shownName = bubbleName(message, person);
  const who: Person = person
    ? shownName === person.name
      ? person
      : { ...person, name: shownName, initials: initialsFrom(shownName) }
    : {
        name: shownName,
        email: message.from,
        initials: initialsFrom(shownName),
        color: "gray",
      };
  const searchTerms = useSearchTerms();
  const [renaming, setRenaming] = useState(false);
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
    threadMotionRuntime()?.flushExpandMotion(bubbleRef.current?.closest<HTMLElement>(".thread-scroll") ?? null);
  }, [bodyOpen]);
  const [bodyOverflows, setBodyOverflows] = useState(false);
  const [htmlPreviewOpen, setHtmlPreviewOpen] = useState(false);
  const htmlOpenerRef = useRef<HTMLButtonElement>(null);
  const { body: visibleBody } = splitSignature(message.body, message.signatureBody, who.signatureText);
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
  const inviteNote = invitePlan.note;
  const inviteLike = invitePlan.card !== "none";
  const inviteCoversBody = inviteLike && inviteNote == null;
  const richLayout = useMemo(
    () => !message.invite && !holdForInvite && messageUsesRichPreview(message, subject),
    [message, subject, holdForInvite],
  );
  const shownFiles = useMemo(
    () =>
      invitePlan.hideCalendarFiles && !message.invite
        ? { ...message, attachments: message.attachments.filter((file) => !isCalendarAttachment(file)) }
        : message,
    [message, invitePlan.hideCalendarFiles],
  );
  const [htmlPending, setHtmlPending] = useState(false);
  const filling = useShowAfter(Boolean(message.isPartial) || htmlPending);
  const showName = !grouped;
  const showTime = true;
  const scheduled = Boolean(message.scheduledAt);
  const showRail = runStyle === "spine" && (grouped || runRole === "first");
  const showAvatar = !grouped;
  const prefs = useAppPrefs();
  const textPreviewCap = previewBodyCap(prefs.messagePreviewLength);
  const previewCap = richLayout ? richPreviewBodyCap(prefs.messagePreviewLength) : textPreviewCap;
  const bubbleRef = useRef<HTMLDivElement>(null);
  const reactionState = useAppStable();
  const reactionViewer = useMemo<ReactionViewer>(
    () => ({
      selfEmails: [reactionState.account?.email, ...(reactionState.account?.selfEmails ?? [])].filter(
        (email): email is string => Boolean(email),
      ),
    }),
    [reactionState.account],
  );
  const reactionNameFor = useCallback(
    (email: string, item: Message) =>
      reactionState.people[email.toLowerCase()]?.name || item.fromName || email.split("@")[0] || email,
    [reactionState.people],
  );
  const reactionThread = reactionState.messages[message.conversationID] ?? threadMessages;
  const reactionChips = useReactionChips(message, reactionThread, reactionViewer, reactionNameFor);
  const reactionBlock = reactionBlockFor(message, reactionThread, reactionViewer);
  const react = (emoji: string) => {
    const block = reactionBlockFor(message, reactionThread, reactionViewer, emoji);
    if (block) {
      pushActionToast({ verb: REACTION_BLOCK_COPY[block], undoable: false });
      return;
    }
    const recipients = reactionRecipients(message, reactionViewer);
    const conversation = reactionState.conversations.find((item) => item.id === message.conversationID);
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
  useHoldHeightOnFill(bubbleRef, Boolean(message.isPartial), message.id);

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
      if (action === "raw-headers") onViewRaw(message, "headers", target);
      if (action === "raw-plain") onViewRaw(message, "plain", target);
      if (action === "raw-mime") onViewRaw(message, "mime", target);
      if (action === "raw-html") {
        if (htmlAvailable) onViewRaw(message, "html", target);
        return;
      }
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

  useLayoutEffect(() => {
    const root = bubbleRef.current;
    const body = root?.querySelector<HTMLElement>(".message-clamp, .bubble-rich-mail");
    if (!root || !body || previewCap == null) {
      setBodyOverflows(false);
      return;
    }
    const measure = () => {
      if (root.classList.contains("is-clamped")) return;
      setBodyOverflows(body.scrollHeight > previewCap + 16);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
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

  const expandable = previewCap != null && bodyOverflows;
  const clamped = expandable && !bodyOpen;

  return (
    <div
      className={[
        "bubble-row",
        outgoing ? "is-out" : "is-in",
        scheduled ? "is-scheduled" : "",
        grouped ? "is-grouped" : "",
        compact ? "is-compact" : "",
        `is-run-${runStyle}`,
        `is-role-${runRole}`,
      ]
        .filter(Boolean)
        .join(" ")}
      data-message-id={message.id}
      data-motion-row={motionKey}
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
        {showName || showTime ? (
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
                <strong
                  className="bubble-name"
                  title={outgoing ? "You" : "Click for profile · Double-click to edit name"}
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
                </strong>
              )
            ) : null}
            {showTime ? (
              scheduled ? (
                <time className="bubble-scheduled-time" dateTime={message.scheduledAt ?? message.sentAt}>
                  <Icon name="snooze" size={11} />
                  {message.scheduledAt ? scheduledSendLabel(message.scheduledAt) : "Scheduled · not sent yet"}
                </time>
              ) : (
                <time>{messageTime(message.sentAt)}</time>
              )
            ) : null}
            {queued ? (
              <button type="button" className="bubble-unsend" onClick={() => actions().unsend(message.id)}>
                Unsend
              </button>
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
        {message.invite ? (
          <MessageInviteCard message={message} threadMessages={threadMessages} />
        ) : invitePlan.card === "pending" ? (
          <PendingInviteCard />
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
          onContextMenu={(e) => {
            e.preventDefault();
            openMenu(e.clientX, e.clientY, bubbleRef.current);
          }}
        >
          {richLayout ? (
            <div className="rich-mail-chrome">
              <button
                ref={htmlOpenerRef}
                type="button"
                className="icon-btn rich-mail-expand"
                data-html-opener=""
                title="Open larger"
                aria-label="Open larger preview"
                onClick={() => setHtmlPreviewOpen(true)}
              >
                <Icon name="expand" size={14} />
              </button>
            </div>
          ) : null}
          {inviteCoversBody ? null : (
            <MessageBody
              message={{
                ...message,
                body: message.isPartial ? partialSnippetText(visibleBody) : (inviteNote ?? visibleBody),
                htmlBody: invitePlan.plainOnly ? undefined : message.htmlBody,
                rawHtmlBody: invitePlan.plainOnly ? undefined : message.rawHtmlBody,
              }}
              findQuery={findQuery}
              findHit={findHit}
              hideSignature={!isSigHit}
              richLayout={richLayout}
              senderName={who.name}
              knownSignature={who.signatureText}
              clamped={clamped}
              onHtmlPending={setHtmlPending}
            />
          )}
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
                setBodyOpen((open) => !open);
              }}
            >
              {bodyOpen ? "Show less" : richLayout ? "Show full email" : "Show more"}
            </button>
          ) : null}
          <AttachmentList message={shownFiles} />
          <HiddenInviteFileNote message={message} />
        </div>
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
          />
        ) : null}
      </div>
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
          <MenuItem
            icon={<Forward size={14} strokeWidth={1.75} />}
            onClick={() => {
              onForward(message);
              close();
            }}
          >
            Forward
          </MenuItem>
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
          </MenuSubmenu>
          <MenuDivider />
          <MenuSubmenu label="View raw" icon={<FileCode size={14} strokeWidth={1.75} />}>
            <div className="menu-kicker">Raw</div>
            <MenuItem onClick={() => { onViewRaw(message, "headers", bubbleRef.current); close(); }}>
              Headers
            </MenuItem>
            <MenuItem onClick={() => { onViewRaw(message, "plain", bubbleRef.current); close(); }}>
              Plain body
            </MenuItem>
            <MenuItem
              disabled={!htmlAvailable}
              onClick={() => {
                if (!htmlAvailable) return;
                onViewRaw(message, "html", bubbleRef.current);
                close();
              }}
            >
              Rendered HTML
            </MenuItem>
          </MenuSubmenu>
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
  richLayout,
  senderName,
  knownSignature,
  clamped = false,
  onHtmlPending,
}: {
  message: Message;
  findQuery: string;
  findHit: ThreadFindHit | null;
  hideSignature?: boolean;
  richLayout?: boolean;
  senderName?: string;
  knownSignature?: string;
  clamped?: boolean;
  onHtmlPending?: (pending: boolean) => void;
}) {
  const fade = clamped ? <div className="bubble-clamp-fade" /> : null;
  const searchTerms = useSearchTerms();
  if (richLayout) {
    const full = fullHtmlBody(message);
    if (full) {
      return (
        <div className="bubble-rich-mail">
          <RawHtmlViewer html={full} variant="inline" onPendingChange={onHtmlPending} />
          {fade}
        </div>
      );
    }
  }
  const bodyHints = { hideSignature, senderName, knownSignature };
  const safe = messageBubbleHtml(message, bodyHints);
  if (safe) {
    return (
      <div className="message-clamp">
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
  if (!plain) return null;
  const bodyHit = findHit?.field === "body" && findHit.messageID === message.id ? findHit : null;
  const parts = findQuery.trim()
    ? highlightPlain(plain, findQuery, bodyHit, "body", message.id)
    : splitHighlight(plain, searchTerms).map((part) => ({
        kind: part.mark ? ("mark" as const) : ("text" as const),
        value: part.value,
        current: false,
      }));
  return (
    <div className="message-clamp">
      <div className="bubble-body is-plain">
        <p>
          <LinkedParts parts={parts} />
        </p>
      </div>
      {fade}
    </div>
  );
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
        <a key={j} href={segment.href} target="_blank" rel="noreferrer noopener">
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

function GridFullScreen({ html, onClose }: { html: string; onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    dialogRef.current?.focus();
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return createPortal(
    <div className="z8l-grid-overlay" role="presentation" onMouseDown={onClose}>
      <div
        ref={dialogRef}
        className="z8l-grid-stage"
        role="dialog"
        aria-modal="true"
        aria-label="Table"
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="z8l-grid-stage-bar">
          <button type="button" className="z8l-grid-full" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </header>
        <div className="z8l-grid-stage-scroll" dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    </div>,
    document.body,
  );
}

function ForwardedNotes({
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
  const notes = useMemo(
    () => parseForwardedThread(message.rawHtmlBody ?? ""),
    [message.rawHtmlBody],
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
  source,
  people,
  compact,
  findQuery,
  findHit,
}: {
  note: ForwardedNote;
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
          <HtmlBody
            html={note.html}
            findQuery={findQuery}
            findHit={findHit}
            messageID={source.id}
            terms={searchTerms}
            senderName={name}
          />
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
          <MenuSubmenu label="View raw" icon={<FileCode size={14} strokeWidth={1.75} />}>
            <div className="menu-kicker">Raw</div>
            <MenuItem
              onClick={() => {
                setRawSection("headers");
                closeMenu();
              }}
            >
              Headers
            </MenuItem>
            <MenuItem
              onClick={() => {
                setRawSection("plain");
                closeMenu();
              }}
            >
              Plain body
            </MenuItem>
            <MenuItem
              onClick={() => {
                setRawSection("html");
                closeMenu();
              }}
            >
              Rendered HTML
            </MenuItem>
          </MenuSubmenu>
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
  const cleaned = sent.replace(/^[A-Za-z]+,\s*/, "").trim();
  const time = Date.parse(cleaned);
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
        className="bubble-body is-html"
        dangerouslySetInnerHTML={markup}
        onClick={(event) => {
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

function senderPerson(state: StableState): Person | null {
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
  if (others.length === 0) return "Reply…";
  if (others.length === 1) return `Reply to ${others[0].name}…`;
  return `Reply to ${others[0].name} and ${others.length - 1} other${others.length === 2 ? "" : "s"}…`;
}

export type RawSection = "headers" | "plain" | "mime" | "html";

function replyAround(
  state: StableState,
  conversation: Conversation,
  message: Message,
  mode: "reply" | "replyAll",
  _items: TimelineItem[],
) {
  const selfEmail = state.account?.email;
  const { to, cc } =
    mode === "reply" ? replyFromMessage(message, selfEmail) : replyAllFromMessage(message, selfEmail);
  actions().setReplyAddressing(conversation.id, { to, cc, bcc: [] });
  allowReplyFieldFocus();
  requestAnimationFrame(() => document.querySelector<HTMLElement>(".composer-editor")?.focus());
}

function forwardMessage(state: StableState, conversation: Conversation, message: Message) {
  const name = bubbleName(message, state.people[message.from.toLowerCase()]);
  const date = new Date(message.sentAt).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" });
  const to = message.recipientEmails.join(", ");
  const bodyText = plainBody(message);
  const html = [
    "<p></p>",
    "<p>---------- Forwarded message ---------</p>",
    `<p>From: ${escapeHtml(message.from.includes("@") ? `${name} <${message.from}>` : name)}</p>`,
    `<p>Date: ${escapeHtml(date)}</p>`,
    `<p>Subject: ${escapeHtml(conversation.subject)}</p>`,
    `<p>To: ${escapeHtml(to)}</p>`,
    "<p></p>",
    `<p>${escapeHtml(bodyText).replaceAll("\n", "<br>")}</p>`,
  ].join("");
  actions().beginCompose({
    subject: forwardSubject(conversation.subject),
    body: html,
    attachments: message.attachments.map((file) => ({ ...file })),
    to: "",
    toEmails: [],
    cc: [],
    bcc: [],
  });
}

function forwardSubject(subject: string) {
  const trimmed = subject.trim();
  if (!trimmed) return "";
  const folded = trimmed.toLowerCase();
  if (folded.startsWith("fwd:") || folded.startsWith("fw:")) return trimmed;
  return `Fwd: ${trimmed}`;
}

function copySenderName(state: StableState, message: Message): string {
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

function conversationSubject(state: StableState, conversationID: string) {
  return state.conversations.find((item) => item.id === conversationID)?.subject ?? "";
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const RAW_SECTIONS: { key: RawSection; label: string }[] = [
  { key: "headers", label: "Headers" },
  { key: "plain", label: "Plain body" },
  { key: "html", label: "Rendered HTML" },
];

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
    const match = chips.find((el) => el.dataset.rawKey === wanted) ?? chips[0] ?? dialogRef.current;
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
            <strong id="raw-preview-title">{RAW_SECTION_TITLE[section]}</strong>
          </div>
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
        <div className="raw-section-row" role="tablist" aria-label="Raw section">
          {RAW_SECTIONS.map((item) => {
            const disabled = item.key === "html" && !html;
            return (
              <button
                key={item.key}
                className={chipClass(item.key, section === item.key)}
                type="button"
                role="tab"
                data-raw-item=""
                data-raw-key={item.key}
                aria-selected={section === item.key}
                disabled={disabled}
                onClick={() => onSection(item.key)}
                onFocus={() => setSelectedKey(item.key)}
                onPointerEnter={() => !disabled && setSelectedKey(item.key)}
              >
                {item.label}
              </button>
            );
          })}
        </div>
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
          {section === "html" && html ? <RawHtmlViewer html={html} /> : null}
          {section === "html" && !html ? <p className="raw-preview-empty">This message has no HTML part.</p> : null}
        </div>
        <footer className="attach-preview-footer">
        </footer>
      </div>
    </div>,
    document.body,
  );
}
