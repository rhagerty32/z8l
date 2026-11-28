import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { desktopAPI } from "../desktopApi";
import { UnsubscribeBar } from "./UnsubscribeBar";
import { CopyLinkItems } from "./CopyLinkItems";
import { emailHtmlForBubble, looksLikeHtml, messageUsesRichPreview } from "../emailHtml";
import { peelEmail } from "../emailPeel";
import { decodeHtmlEntities } from "../htmlEntities.ts";
import { HtmlPreviewModal, RawHtmlViewer } from "./RawHtmlViewer";
import { editorPlainText } from "../editorSettings";
import { conversationTitle, dateSeparator, messageTime, personForEmail, scheduledSendLabel, snippet } from "../format";
import { beginSplitDrag, listCardRect, useSplitDrag } from "../threadSplitDrag";
import { Icon } from "../icons";
import { stepPersonItem } from "../personPopoverNav";
import { initialsFrom } from "../person";
import { patchAppPrefs, previewBodyCap, useAppPrefs } from "../appPrefs";
import { isJevClassifiable, useJevMessageUi, useThreadJev } from "../useThreadJev";
import { reportTailscaleTyping, typerLabel, useThreadTypers } from "../tailscaleStore";
import { typingKeysForThread } from "../threadFingerprint";
import { assembleReply, buildDraftPrompt } from "../replyDraft";
import { Copy, FileCode, Forward, Link2, Quote, Reply, ReplyAll } from "lucide-react";
import { headerMenuPoint, registerHeaderConversationMenu, THREAD_COMMAND, type ThreadCommand } from "../conversationActions";
import { openThreadPicker } from "../threadPicker";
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
import {
  eventMatchesShortcut,
  formatShortcutLabel,
  getBinding,
  isRecordingShortcut,
  isTypingTarget,
  useShortcutBindings,
  type ShortcutBinding,
} from "../shortcuts";
import { ShortcutKeys } from "./ShortcutHint";
import {
  formatCopiedMessage,
  formatCopiedTranscript,
  messageIdsTouchingSelection,
  selectNodeContents,
  selectionIsInsideMessageText,
  selectionTouchesNode,
} from "../threadCopy";
import { actions, getState, type AppState } from "../store";
import { copyMessageLink } from "../copyLinks";
import {
  highlightHtmlRoot,
  highlightPlain,
  type ThreadFindHit,
} from "../threadFind";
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
  peelHtmlSignature,
  presentTimeline,
  quoteMeta,
  splitSignature,
  type PresentedItem,
  type RunRole,
  type SenderDigestItem,
  type ThreadQuoteStyle,
  type ThreadRunStyle,
} from "../threadDisplay";
import type { Conversation, Message, Person } from "../types";
import {
  attachPreview,
  attachPreviewOpener,
  htmlPreview,
  htmlPreviewOpener,
  personPreview,
  personPreviewOpener,
  rawPreview,
  rawPreviewFocusKey,
  rawPreviewOpener,
  rawPreviewSection,
} from "../uiPreview";
import { AttachmentList, ThreadAttachmentRail, filesInMessages } from "./AttachmentViews";
import { Avatar, AvatarStack } from "./Avatar";
import { PersonProfilePopover, profileAnchorRect } from "./PersonProfilePopover";
import { Composer, scheduleHelpFor } from "./Composer";
import { ConversationActionsMenu } from "./ConversationActionsMenu";
import { ShortcutHint } from "./ShortcutHint";
import { GrokBotHeaderButton } from "./GrokBotSend";
import { ReviewDetail } from "./ReviewSurfaces";
import { SlackHeaderButton } from "./SlackSend";
import { ContextMenu, MenuDivider, MenuItem, MenuSubmenu, contextMenuReturnTarget, restoreContextMenuFocus } from "./ContextMenu";
import { inferReplyMode, replyAddressing, uniquedEmails } from "./RecipientEditor";
import { useWorkspaceFind } from "../workspaceFind";

export function Thread({
  state,
  conversation,
  active = true,
  onActivate,
  canDragPane = false,
  dataPaneId,
  slot,
  restIndex,
}: {
  state: AppState;
  conversation: Conversation;
  active?: boolean;
  onActivate?: () => void;
  canDragPane?: boolean;
  dataPaneId?: string;
  slot?: string;
  restIndex?: number;
}) {
  const prefs = useAppPrefs();
  useShortcutBindings();
  const splitDrag = useSplitDrag();
  const splitSource = canDragPane && splitDrag.active && splitDrag.conversationID === conversation.id;
  const selfEmails = new Set(state.account ? [state.account.email.toLowerCase()] : []);
  const title = conversationTitle(conversation, state.people, selfEmails);
  const others = conversation.participantEmails
    .filter((e) => !selfEmails.has(e.toLowerCase()))
    .map((e) => personForEmail(state.people, e) ?? state.people[e.toLowerCase()] ?? state.people[e])
    .filter((p): p is Person => Boolean(p));
  const messages = state.messages[conversation.id] ?? [];
  const jev = useThreadJev({
    conversation,
    messages,
    selfEmail: state.account?.email ?? null,
    subject: conversation.subject,
    enabled: prefs.jevEnabled,
    mode: prefs.threadUnreadOrder,
    settingsOpen: state.settingsOpen,
  });
  const classifyLatest = useRef(jev.classifyMessage);
  classifyLatest.current = jev.classifyMessage;
  const classifyMessage = useCallback((message: Message) => {
    classifyLatest.current(message);
  }, []);
  const draft = state.draftByThread[conversation.id] ?? "";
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
  const workspaceFind = useWorkspaceFind(state);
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
  const [renamingTitle, setRenamingTitle] = useState(false);
  const [rawView, setRawView] = useState<{
    message: Message;
    section: RawSection;
    returnTo: HTMLElement | null;
  } | null>(null);
  const [threadView, setThreadView] = useState<"messages" | "files">("messages");
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const linkBtnRef = useRef<HTMLButtonElement>(null);
  const [linkMenu, setLinkMenu] = useState<{ x: number; y: number; returnTo: HTMLElement | null } | null>(null);
  useEffect(() => {
    registerHeaderConversationMenu(conversation.id, (anchor, seed) => {
      const point = headerMenuPoint(anchor);
      setHeaderMenu({ x: point.x, y: point.y, returnTo: anchor, submenu: seed?.submenu ?? null });
    });
    return () => {
      registerHeaderConversationMenu(conversation.id, null);
    };
  }, [conversation.id]);
  useEffect(() => {
    if (!active) return;
    const onCommand = (event: Event) => {
      const name = (event as CustomEvent<ThreadCommand>).detail;
      if (name === "rename") {
        setRenamingTitle(true);
        return;
      }
      if (name === "reset-title") {
        actions().renameConversation(conversation.id, null);
        return;
      }
      if (name === "toggle-files") {
        setThreadView((view) => (view === "files" ? "messages" : "files"));
        return;
      }
      if (name === "grok") {
        document.querySelector<HTMLButtonElement>(".thread-pane:not(.is-inactive) [data-grok-opener]")?.click();
        return;
      }
      if (name === "slack") {
        document.querySelector<HTMLButtonElement>(".thread-pane:not(.is-inactive) [data-slack-opener]")?.click();
      }
    };
    window.addEventListener(THREAD_COMMAND, onCommand as EventListener);
    return () => window.removeEventListener(THREAD_COMMAND, onCommand as EventListener);
  }, [active, conversation.id]);
  const threadFiles = useMemo(() => filesInMessages(messages), [messages]);

  const names = useMemo(
    () => namesFromPeople(state.people, selfEmails),
    [state.people, state.account?.email],
  );
  const items = useMemo(() => timelineItems(jev.messages, names), [jev.messages, names]);
  const presented = useMemo(
    () => presentTimeline(items, digestMinCount(prefs.threadRunStyle, prefs.threadAutoDigest)),
    [items, prefs.threadRunStyle, prefs.threadAutoDigest],
  );
  const currentHit =
    workspaceFind.current?.conversationID === conversation.id ? workspaceFind.current : null;
  const stickToBottom = useRef(true);
  const openedThreadID = useRef(conversation.id);
  const findOpenRef = useRef(findOpen);
  findOpenRef.current = findOpen;
  if (openedThreadID.current !== conversation.id) {
    openedThreadID.current = conversation.id;
    stickToBottom.current = true;
  }

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || findOpenRef.current) return;
    scrollThreadToEnd(el);
  }, [conversation.id]);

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

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onScroll = () => {
      stickToBottom.current = threadScrolledToEnd(el);
      noteThreadScrolling();
    };
    const onWheel = () => {
      noteThreadScrolling();
    };
    const pinIfStuck = () => {
      if (findOpenRef.current || !stickToBottom.current) return;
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
    if (!active) {
      reportTailscaleTyping([], false);
      return;
    }
    const typing = editorPlainText(draft).length > 0 && typingKeys.length > 0;
    reportTailscaleTyping(typingKeys, typing);
  }, [active, conversation.id, draft, typingKeys]);

  useEffect(() => {
    return () => reportTailscaleTyping([], false);
  }, [conversation.id]);

  useEffect(() => {
    setSuggestedHTML(null);
    setSuggesting(false);
    setDismissed(false);
    setDraftError(null);
    setExpandedBranchIDs(new Set());
    setExpandedDigestIDs(new Set());
    setRenamingTitle(false);
    setThreadView("messages");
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
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (isRecordingShortcut()) return;
      const inList = e.target instanceof Element && Boolean(e.target.closest(".list-pane"));
      if (
        eventMatchesShortcut(e, "selectThread") &&
        !inList &&
        !isTypingTarget(e.target) &&
        !document.querySelector(".command-palette") &&
        scroller.current
      ) {
        e.preventDefault();
        selectNodeContents(scroller.current);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active, messages, state.people, state.account]);

  useEffect(() => {
    if (!active || !state.draftReplyAvailable || dismissed) return;
    if (editorPlainText(draft)) return;
    const last = messages.at(-1);
    if (!last || selfEmails.has(last.from.toLowerCase())) {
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
    !editorPlainText(draft) &&
    Boolean(messages.at(-1) && !selfEmails.has(messages.at(-1)!.from.toLowerCase())) &&
    (suggesting || Boolean(suggestedHTML));

  const runDraft = async () => {
    if (drafting) return;
    setDrafting(true);
    setDraftError(null);
    try {
      const html = await generateReply(state, conversation, messages, draft);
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

  const toggleDigest = (id: string) => {
    setExpandedDigestIDs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const findQueryActive = findOpen ? findQuery : "";
  const room = uniquedEmails(others.map((person) => person.email));
  const lastOther = [...messages].reverse().find((message) => !selfEmails.has(message.from.toLowerCase()));
  const storedTo = state.replyToEmailsByThread[conversation.id];
  const addressingCustomized = Object.hasOwn(state.replyToEmailsByThread, conversation.id);
  const addressing = addressingCustomized
    ? {
        to: uniquedEmails(storedTo ?? []),
        cc: uniquedEmails(state.replyCcByThread?.[conversation.id] ?? []),
        bcc: uniquedEmails(state.replyBccByThread?.[conversation.id] ?? []),
      }
    : replyAddressing({ mode: "replyAll", room, primary: lastOther?.from ?? room[0] });
  const replyMode = addressingCustomized ? inferReplyMode(addressing, room) : "replyAll";

  const jevContext = useMemo(
    () => ({
      classifyMessage,
      configured: jev.configured,
      enabled: prefs.jevEnabled,
    }),
    [classifyMessage, jev.configured, prefs.jevEnabled],
  );

  return (
    <ThreadJevContext.Provider value={jevContext}>
    <section
      className={[
        active ? "thread-pane" : "thread-pane is-inactive",
        splitSource ? "is-split-source" : "",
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
    >
      <header
        className="thread-header"
        onContextMenu={(e) => {
          e.preventDefault();
          setHeaderMenu({
            x: e.clientX,
            y: e.clientY,
            returnTo: contextMenuReturnTarget(e.currentTarget) ?? moreBtnRef.current,
          });
        }}
      >
        <div className="thread-heading">
          <span className="thread-kicker">Conversation</span>
          <h2>
            {conversation.forkParentID ? <Icon name="fork" size={14} /> : null}
            {renamingTitle ? (
              <ThreadTitleRename conversation={conversation} displayTitle={title} onDone={() => setRenamingTitle(false)} />
            ) : (
              <span
                className={canDragPane ? "thread-subject-handle" : undefined}
                title={canDragPane ? "Drag to move this pane. Double-click to rename." : "Double-click to rename"}
                onPointerDown={(event) => {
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
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  setRenamingTitle(true);
                }}
              >
                {title}
              </span>
            )}
          </h2>
          <div className="thread-people">
            <AvatarStack people={others} />
            <span>{others.map((p) => p.name).join(", ") || "Just you"}</span>
          </div>
        </div>
        <div className="thread-actions">
          <ThreadJevOrder
            count={jev.unreadCount}
            classifiableCount={jev.classifiableCount}
            mode={prefs.threadUnreadOrder}
            enabled={prefs.jevEnabled}
            configured={jev.configured}
            reordered={jev.reordered}
          />
          <button
            className={threadView === "files" ? "icon-btn is-on" : "icon-btn"}
            type="button"
            title={threadView === "files" ? "Show messages" : "Show attachments"}
            aria-pressed={threadView === "files"}
            onClick={() => setThreadView((view) => (view === "files" ? "messages" : "files"))}
          >
            <Icon name="frame" />
          </button>
          <GrokBotHeaderButton conversation={conversation} />
          <SlackHeaderButton conversation={conversation} messages={messages} state={state} />
          <ShortcutHint label="Copy link" binding={getBinding("copyThreadLink")} placement="bottom">
            <button
              ref={linkBtnRef}
              className={linkMenu ? "icon-btn is-on" : "icon-btn"}
              type="button"
              data-thread-action="copy-link"
              title={`Copy link (${formatShortcutLabel(getBinding("copyThreadLink"))} copies the thread link)`}
              aria-label="Copy link"
              aria-haspopup="menu"
              aria-expanded={Boolean(linkMenu)}
              onClick={(event) => {
                event.stopPropagation();
                const button = linkBtnRef.current;
                if (!button) return;
                const point = headerMenuPoint(button);
                setLinkMenu((open) => (open ? null : { ...point, returnTo: button }));
              }}
            >
              <Link2 size={16} strokeWidth={1.75} />
            </button>
          </ShortcutHint>
          <ShortcutHint label="Conversation actions" binding={getBinding("openConversationMenu")} placement="bottom">
            <button
              ref={moreBtnRef}
              className={headerMenu ? "icon-btn thread-more is-on" : "icon-btn thread-more"}
              type="button"
              data-thread-action="more"
              title={
                formatShortcutLabel(getBinding("openConversationMenu"))
                  ? `Conversation actions (${formatShortcutLabel(getBinding("openConversationMenu"))})`
                  : "Conversation actions"
              }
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
          </ShortcutHint>
        </div>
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
          {presented.map((item) => (
            <TimelineRow
              key={item.id}
              item={item}
              state={state}
              expandedBranchIDs={expandedBranchIDs}
              expandedDigestIDs={expandedDigestIDs}
              findQuery={findQueryActive}
              findHit={findOpen ? currentHit : null}
              runStyle={prefs.threadRunStyle}
              quoteStyle={prefs.threadQuoteStyle}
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
      </div>
      {draftError ? <div className="draft-reply-error">{draftError}</div> : null}
      <Composer
        placeholder={replyPlaceholder(others)}
        value={draft}
        onChange={(value) => actions().setThreadDraft(conversation.id, value)}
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
        onReplyModeChange={(mode) => actions().applyReplyMode(conversation.id, mode)}
        dock="reply"
        canDiscard={Boolean(
          editorPlainText(draft) ||
            state.draftAttachmentsByThread[conversation.id]?.length ||
            state.pendingLabelsByThread[conversation.id]?.length ||
            addressingCustomized,
        )}
        onDiscard={() => actions().clearReplyDraft(conversation.id)}
        sending={(state.messages[conversation.id] ?? []).some((message) => state.queuedSendIDs.includes(message.id))}
        noticeKey={conversation.id}
      />
      {linkMenu ? (
        <ContextMenu x={linkMenu.x} y={linkMenu.y} returnTo={linkMenu.returnTo} onClose={() => setLinkMenu(null)}>
          <CopyLinkItems
            conversation={conversation}
            messages={messages}
            message={null}
            onDone={() => setLinkMenu(null)}
          />
        </ContextMenu>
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
            onRename={() => setRenamingTitle(true)}
            onOpenPicker={(kind) => {
              const anchor = headerMenu.returnTo ?? moreBtnRef.current;
              if (anchor) openThreadPicker(kind, conversation.id, anchor);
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
    </section>
    </ThreadJevContext.Provider>
  );
}

const JEV_HOVER_CLASSIFY_MS = 250;
const JEV_SCROLL_IDLE_MS = 140;

const hoverPauseListeners = new Set<() => void>();
const hoverResumeListeners = new Set<() => void>();
let threadScrolling = false;
let threadScrollIdle = 0;

function noteThreadScrolling() {
  if (!threadScrolling) {
    threadScrolling = true;
    document.documentElement.classList.add("is-thread-scrolling");
    hoverPauseListeners.forEach((listener) => listener());
  }
  window.clearTimeout(threadScrollIdle);
  threadScrollIdle = window.setTimeout(() => {
    threadScrolling = false;
    document.documentElement.classList.remove("is-thread-scrolling");
    hoverResumeListeners.forEach((listener) => listener());
  }, JEV_SCROLL_IDLE_MS);
}

const ThreadJevContext = createContext<{
  classifyMessage: (message: Message) => void;
  configured: boolean | null;
  enabled: boolean;
}>({
  classifyMessage: () => {},
  configured: null,
  enabled: false,
});

/** Play tone-enter only when a tone appears or the tone value changes — not on every render. */
function useToneEnter(tone: string | undefined) {
  const shown = useRef<string | undefined>(undefined);
  const [enter, setEnter] = useState(false);

  useLayoutEffect(() => {
    if (!tone) {
      shown.current = undefined;
      setEnter(false);
      return;
    }
    if (shown.current === tone) {
      setEnter(false);
      return;
    }
    setEnter(true);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const id = window.setTimeout(() => {
      shown.current = tone;
      setEnter(false);
    }, reduce ? 180 : 280);
    return () => window.clearTimeout(id);
  }, [tone]);

  return enter;
}

const ORDER_LEFT: ShortcutBinding = { key: "arrowleft" };
const ORDER_RIGHT: ShortcutBinding = { key: "arrowright" };

function ThreadJevOrder({
  count,
  classifiableCount,
  mode,
  enabled,
  configured,
  reordered,
}: {
  count: number;
  classifiableCount: number;
  mode: "prioritized" | "chronological";
  enabled: boolean;
  configured: boolean | null;
  reordered: boolean;
}) {
  const groupRef = useRef<HTMLDivElement>(null);

  const setMode = useCallback((next: "prioritized" | "chronological") => {
    patchAppPrefs({ threadUnreadOrder: next });
  }, []);

  const onOrderKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        const pane = groupRef.current?.closest(".thread-pane");
        const scroll = pane?.querySelector<HTMLElement>(".thread-scroll");
        if (scroll) {
          if (!scroll.hasAttribute("tabindex")) scroll.tabIndex = -1;
          scroll.focus();
        }
        return;
      }
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next: "prioritized" | "chronological" =
        event.key === "Home" || event.key === "ArrowLeft" ? "prioritized" : "chronological";
      setMode(next);
      requestAnimationFrame(() => {
        const btn = groupRef.current?.querySelector<HTMLButtonElement>(
          `button[data-jev-order="${next}"]`,
        );
        btn?.focus();
      });
    },
    [setMode],
  );

  if (!enabled) return null;
  if (configured == null) return null;
  if (!configured) {
    if (count < 1 && classifiableCount < 1) return null;
    return (
      <button
        type="button"
        className="jev-unconfigured"
        title="Add a Jev key in Settings → Plugins"
        onClick={() => actions().openSettings("integrations")}
      >
        <span className="jev-unconfigured-kicker">Jev</span>
        <span className="jev-unconfigured-title">Add API key</span>
      </button>
    );
  }
  if (count < 1) return null;
  return (
    <div className="thread-jev">
      <div
        ref={groupRef}
        className="pref-segment jev-order"
        role="radiogroup"
        aria-label="Unread order"
        onKeyDown={onOrderKeyDown}
      >
        <button
          type="button"
          role="radio"
          data-jev-order="prioritized"
          aria-checked={mode === "prioritized"}
          tabIndex={mode === "prioritized" ? 0 : -1}
          className={mode === "prioritized" ? "is-active" : undefined}
          onClick={() => setMode("prioritized")}
        >
          Prioritized
        </button>
        <button
          type="button"
          role="radio"
          data-jev-order="chronological"
          aria-checked={mode === "chronological"}
          tabIndex={mode === "chronological" ? 0 : -1}
          className={mode === "chronological" ? "is-active" : undefined}
          onClick={() => setMode("chronological")}
        >
          Chronological
        </button>
      </div>
      <span className="thread-jev-keys" aria-hidden>
        <ShortcutKeys binding={ORDER_LEFT} />
        <ShortcutKeys binding={ORDER_RIGHT} />
      </span>
      {reordered ? <span className="thread-jev-note">Priority order</span> : null}
      <span className="sr-only">Use arrow keys to switch order. Press Escape to leave.</span>
    </div>
  );
}

function scrollThreadToEnd(el: HTMLElement) {
  el.scrollTop = el.scrollHeight;
}

function threadScrolledToEnd(el: HTMLElement) {
  return el.scrollHeight - el.clientHeight - el.scrollTop <= 40;
}

function personForTyper(state: AppState, typer: { email: string; name: string }): Person {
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
  state,
  expandedBranchIDs,
  expandedDigestIDs,
  findQuery,
  findHit,
  runStyle,
  quoteStyle,
  compact,
  onToggle,
  onToggleDigest,
  onFork,
  onReply,
  onForward,
  onViewRaw,
}: {
  item: PresentedItem;
  state: AppState;
  expandedBranchIDs: Set<string>;
  expandedDigestIDs: Set<string>;
  findQuery: string;
  findHit: ThreadFindHit | null;
  runStyle: ThreadRunStyle;
  quoteStyle: ThreadQuoteStyle;
  compact: boolean;
  onToggle: (run: BranchRun) => void;
  onToggleDigest: (id: string) => void;
  onFork?: (run: BranchRun) => void;
  onReply: (message: Message, mode: "reply" | "replyAll") => void;
  onForward: (message: Message) => void;
  onViewRaw: (message: Message, section: RawSection, returnTo?: HTMLElement | null) => void;
}) {
  if (item.kind === "date") {
    return <div className="date-sep">{dateSeparator(item.date)}</div>;
  }
  if (item.kind === "event") {
    return <SystemEvent email={item.event.personEmail} people={state.people} compact={compact} />;
  }
  if (item.kind === "senderDigest") {
    return (
      <SenderDigest
        item={item}
        state={state}
        expanded={expandedDigestIDs.has(item.id)}
        findQuery={findQuery}
        findHit={findHit}
        runStyle={runStyle === "digest" ? "spine" : runStyle}
        quoteStyle={quoteStyle}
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
      <Bubble
        message={item.message}
        person={personForEmail(state.people, item.message.from)}
        threadMessages={state.messages[item.message.conversationID] ?? []}
        outgoing={item.message.from.toLowerCase() === state.account?.email.toLowerCase()}
        queued={state.queuedSendIDs.includes(item.message.id)}
        grouped={item.grouped}
        runRole={runRole}
        runStyle={runStyle}
        quoteStyle={quoteStyle}
        findQuery={findQuery}
        findHit={findHit}
        compact={compact}
        subject={conversationSubject(state, item.message.conversationID)}
        onReply={onReply}
        onForward={onForward}
        onViewRaw={onViewRaw}
      />
    );
  }
  return (
    <div className="branch-cluster">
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
                  <Bubble
                    key={message.id}
                    message={message}
                    person={personForEmail(state.people, message.from)}
                    threadMessages={state.messages[message.conversationID] ?? []}
                    outgoing={message.from.toLowerCase() === state.account?.email.toLowerCase()}
                    queued={state.queuedSendIDs.includes(message.id)}
                    grouped={content.entry.grouped}
                    runRole={runRoleInSequence(
                      branchMessages,
                      branchMessages.findIndex((item) => item.id === message.id),
                    )}
                    runStyle={runStyle === "digest" ? "spine" : runStyle}
                    quoteStyle={quoteStyle}
                    findQuery={findQuery}
                    findHit={findHit}
                    compact
                    subject={conversationSubject(state, message.conversationID)}
                    onReply={onReply}
                    onForward={onForward}
                    onViewRaw={onViewRaw}
                  />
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
  state,
  expanded,
  findQuery,
  findHit,
  runStyle,
  quoteStyle,
  compact,
  onToggle,
  onReply,
  onForward,
  onViewRaw,
}: {
  item: SenderDigestItem;
  state: AppState;
  expanded: boolean;
  findQuery: string;
  findHit: ThreadFindHit | null;
  runStyle: ThreadRunStyle;
  quoteStyle: ThreadQuoteStyle;
  compact: boolean;
  onToggle: () => void;
  onReply: (message: Message, mode: "reply" | "replyAll") => void;
  onForward: (message: Message) => void;
  onViewRaw: (message: Message, section: RawSection, returnTo?: HTMLElement | null) => void;
}) {
  const person = personForEmail(state.people, item.from);
  const name = person?.name ?? item.from;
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
    <div className="sender-digest">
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
          {name} · {item.messages.length} messages
        </span>
        <span className="sender-digest-time">{range}</span>
        <Icon name={expanded ? "chevronDown" : "chevronRight"} size={12} />
      </button>
      {!expanded && previews ? <p className="sender-digest-peek">{previews}</p> : null}
      {expanded
        ? item.messages.map((message, index) => (
            <Bubble
              key={message.id}
              message={message}
              person={person}
              threadMessages={item.messages}
              outgoing={message.from.toLowerCase() === state.account?.email.toLowerCase()}
              queued={state.queuedSendIDs.includes(message.id)}
              grouped
              runRole={item.runRoles[index] ?? (index === 0 ? "first" : index === item.messages.length - 1 ? "last" : "middle")}
              runStyle={runStyle === "digest" ? "spine" : runStyle}
              quoteStyle={quoteStyle}
              findQuery={findQuery}
              findHit={findHit}
              subject={conversationSubject(state, message.conversationID)}
              compact={compact}
              onReply={onReply}
              onForward={onForward}
              onViewRaw={onViewRaw}
            />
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
}: {
  email: string;
  people: Record<string, Person>;
  compact?: boolean;
}) {
  const name = people[email.toLowerCase()]?.name ?? people[email]?.name ?? email;
  return <div className={compact ? "system-event is-compact" : "system-event"}>{name} was added</div>;
}

async function generateReply(
  state: AppState,
  conversation: Conversation,
  messages: Message[],
  notes: string,
) {
  const built = buildDraftPrompt({
    subject: conversation.subject,
    messages,
    people: state.people,
    selfEmails: new Set(state.account ? [state.account.email.toLowerCase()] : []),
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
  const conversation = getState().conversations.find((item) => item.id === message.conversationID);
  if (!conversation) return null;
  return <CopyLinkItems conversation={conversation} messages={threadMessages} message={message} onDone={onDone} />;
}

function Bubble({
  message,
  person,
  threadMessages,
  outgoing,
  queued,
  grouped,
  runRole,
  runStyle,
  quoteStyle,
  findQuery,
  findHit,
  compact,
  subject,
  onReply,
  onForward,
  onViewRaw,
}: {
  message: Message;
  person: Person | undefined;
  threadMessages: Message[];
  outgoing: boolean;
  queued?: boolean;
  grouped: boolean;
  runRole: RunRole;
  runStyle: ThreadRunStyle;
  quoteStyle: ThreadQuoteStyle;
  findQuery: string;
  findHit: ThreadFindHit | null;
  compact?: boolean;
  subject?: string;
  onReply: (message: Message, mode: "reply" | "replyAll") => void;
  onForward: (message: Message) => void;
  onViewRaw: (message: Message, section: RawSection, returnTo?: HTMLElement | null) => void;
}) {
  const who: Person = person ?? {
    name: message.from,
    email: message.from,
    initials: "?",
    color: "gray",
  };
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(who.name);
  const [showingQuote, setShowingQuote] = useState(false);
  const [showingProfile, setShowingProfile] = useState(false);
  const [profileAnchor, setProfileAnchor] = useState<DOMRect | null>(null);
  const [returnFocus, setReturnFocus] = useState<HTMLElement | null>(null);
  const avatarRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; returnTo: HTMLElement | null } | null>(null);
  const [keyTarget, setKeyTarget] = useState(false);
  const isLatest = threadMessages.at(-1)?.id === message.id;
  const [bodyOpen, setBodyOpen] = useState(isLatest);
  const [bodyOverflows, setBodyOverflows] = useState(false);
  const [htmlPreviewOpen, setHtmlPreviewOpen] = useState(false);
  const htmlOpenerRef = useRef<HTMLButtonElement>(null);
  const htmlSource = message.htmlBody?.trim() || (looksLikeHtml(message.body) ? message.body : "");
  const peeled = useMemo(
    () =>
      peelEmail(htmlSource || message.body, {
        senderName: who.name,
        senderEmail: message.from,
        knownSignature: who.signatureText,
      }),
    [htmlSource, message.body, message.from, who.name, who.signatureText],
  );
  const quoted = decodeHtmlEntities((message.quotedBody ?? "").trim()) || peeled.quotedText;
  const { body: visibleBody } = splitSignature(message.body, message.signatureBody, who.signatureText);
  const isQuotedHit = findHit?.messageID === message.id && findHit.field === "quoted";
  const isSigHit = findHit?.messageID === message.id && findHit.field === "signature";
  const fullHtml = fullHtmlBody(message);
  const htmlAvailable = Boolean(fullHtml);
  const richLayout = useMemo(() => messageUsesRichPreview(message, subject), [message, subject]);
  const showName = !grouped;
  const showTime = true;
  const scheduled = Boolean(message.scheduledAt || message.isDraft);
  const showRail = runStyle === "spine" && (grouped || runRole === "first");
  const showAvatar = !grouped;
  const prefs = useAppPrefs();
  const previewCap = previewBodyCap(prefs.messagePreviewLength);
  const jev = useContext(ThreadJevContext);
  const { chip: jevChip, classifying } = useJevMessageUi(message, jev.enabled);
  const toneEnter = useToneEnter(jevChip?.tone);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);

  const clearHoverClassify = useCallback(() => {
    if (hoverTimer.current == null) return;
    clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
  }, []);

  const startHoverClassify = useCallback(() => {
    if (threadScrolling) return;
    if (!jev.enabled || jev.configured !== true) return;
    if (!isJevClassifiable(message) || message.isDraft || classifying || jevChip) return;
    if (hoverTimer.current != null) return;
    hoverTimer.current = setTimeout(() => {
      hoverTimer.current = null;
      if (threadScrolling) return;
      jev.classifyMessage(message);
    }, JEV_HOVER_CLASSIFY_MS);
  }, [classifying, jev, jevChip, message]);

  const onBubblePointerEnter = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "touch") return;
    startHoverClassify();
  };

  const onBubblePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "touch") return;
    startHoverClassify();
  };

  useEffect(() => {
    clearHoverClassify();
    return () => clearHoverClassify();
  }, [clearHoverClassify, message.id]);

  useEffect(() => {
    hoverPauseListeners.add(clearHoverClassify);
    const onResume = () => {
      if (!bubbleRef.current?.matches(":hover")) return;
      startHoverClassify();
    };
    hoverResumeListeners.add(onResume);
    return () => {
      hoverPauseListeners.delete(clearHoverClassify);
      hoverResumeListeners.delete(onResume);
    };
  }, [clearHoverClassify, startHoverClassify]);

  const personFiles = filesInMessages(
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

  useEffect(() => {
    if (isQuotedHit) setShowingQuote(true);
  }, [isQuotedHit, findHit?.occurrence]);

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
      if (el.hasAttribute("data-message-expand")) {
        setBodyOpen((open) => !open);
        return;
      }
      const quote = el.querySelector<HTMLElement>("[data-quote-toggle]");
      if (!quote) return;
      quote.click();
      focusMessageBubble(el);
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
  }, [previewCap, message.id, message.body, message.htmlBody, visibleBody, showingQuote, richLayout]);

  const onBubbleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    const el = bubbleRef.current;
    if (!el) return;

    const plain =
      !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.repeat;

    const canToggle =
      event.currentTarget.hasAttribute("data-message-expand") ||
      Boolean(event.currentTarget.querySelector("[data-quote-toggle]"));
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
      eventMatchesShortcut(event, "openContextMenu") ||
      (event.key === "F10" && event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey)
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
                  {bubbleSenderLabel(outgoing, who.name)}
                </strong>
              )
            ) : null}
            {prefs.jevToneStyle === "chip" && (jevChip || classifying) ? (
              <span
                className={[
                  "tone-chip",
                  jevChip && toneEnter ? "tone-enter" : "",
                  !jevChip ? "is-pending" : "",
                  jevChip?.high ? "is-high" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                data-tone={jevChip?.tone}
                data-high={jevChip?.high ? "" : undefined}
                aria-label={jevChip ? `${jevChip.label}${jevChip.high ? ", high priority" : ""}` : "Classifying tone"}
              >
                {jevChip ? jevChip.label : "Classifying"}
              </span>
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
          </div>
        ) : null}
        <div
          ref={bubbleRef}
          tabIndex={-1}
          data-message-focus=""
          data-raw-opener=""
          data-raw-html={htmlAvailable ? "1" : "0"}
          role="group"
          aria-label={`Message from ${bubbleSenderLabel(outgoing, who.name)}`}
          className={[
            "bubble",
            richLayout ? "is-rich-mail" : "",
            clamped ? "is-clamped" : "",
            keyTarget ? "is-message-target" : "",
            prefs.jevToneStyle === "gradient" && jevChip && toneEnter ? "tone-enter" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          data-message-expand={expandable ? (bodyOpen ? "open" : "closed") : undefined}
          aria-expanded={expandable ? bodyOpen : undefined}
          data-tone={
            prefs.jevToneStyle === "gradient" && jevChip
              ? jevChip.tone
              : prefs.jevToneStyle === "gradient" && classifying
                ? "neutral"
                : undefined
          }
          data-jev-pending={prefs.jevToneStyle === "gradient" && classifying && !jevChip ? "" : undefined}
          data-jev-high={jevChip?.high ? "" : undefined}
          onPointerEnter={onBubblePointerEnter}
          onPointerMove={onBubblePointerMove}
          onPointerLeave={clearHoverClassify}
          onPointerCancel={clearHoverClassify}
          onKeyDown={onBubbleKeyDown}
          onClick={(event) => {
            if (!clamped) return;
            const hit = event.target;
            if (hit instanceof Element && hit.closest("a, button, input, textarea")) return;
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
          <MessageBody
            message={{ ...message, body: visibleBody }}
            findQuery={findQuery}
            findHit={findHit}
            hideSignature={!isSigHit}
            richLayout={richLayout}
            senderName={who.name}
            knownSignature={who.signatureText}
            clamped={clamped}
          />
          <QuoteChrome
            quoted={quoted}
            style={quoteStyle}
            quoteOpen={showingQuote}
            onQuote={() => setShowingQuote((open) => !open)}
            message={message}
            findQuery={findQuery}
            findHit={findHit}
          />
          <AttachmentList message={message} />
        </div>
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
          <MenuItem
            icon={<Reply size={14} strokeWidth={1.75} />}
            shortcut={getBinding("focusReply")}
            onClick={() => {
              onReply(message, "reply");
              close();
            }}
          >
            Reply
          </MenuItem>
          <MenuItem
            icon={<ReplyAll size={14} strokeWidth={1.75} />}
            shortcut={getBinding("replyAll")}
            onClick={() => {
              onReply(message, "replyAll");
              close();
            }}
          >
            Reply all
          </MenuItem>
          <MenuItem
            icon={<Forward size={14} strokeWidth={1.75} />}
            shortcut={getBinding("forwardMessage")}
            onClick={() => {
              onForward(message);
              close();
            }}
          >
            Forward
          </MenuItem>
          <MenuDivider />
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
          <MenuSubmenu label="View raw" icon={<FileCode size={14} strokeWidth={1.75} />}>
            <div className="menu-kicker">Raw</div>
            <MenuItem onClick={() => { onViewRaw(message, "headers", bubbleRef.current); close(); }}>
              Headers
            </MenuItem>
            <MenuItem onClick={() => { onViewRaw(message, "plain", bubbleRef.current); close(); }}>
              Plain body
            </MenuItem>
            <MenuItem onClick={() => { onViewRaw(message, "mime", bubbleRef.current); close(); }}>
              Full MIME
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

function QuoteChrome({
  quoted,
  style,
  quoteOpen,
  onQuote,
  message,
  findQuery,
  findHit,
}: {
  quoted: string;
  style: ThreadQuoteStyle;
  quoteOpen: boolean;
  onQuote: () => void;
  message: Message;
  findQuery: string;
  findHit: ThreadFindHit | null;
}) {
  const meta = quoteMeta(quoted);
  if (style === "none") {
    if (findHit?.field === "quoted" && quoted) {
      return <QuotedBody message={message} findQuery={findQuery} findHit={findHit} />;
    }
    return null;
  }
  if (!quoted) return null;

  if (style === "chips") {
    return (
      <div className="quote-block">
        <div className="quote-chips">
          <button
            type="button"
            className={quoteOpen ? "quote-chip is-on" : "quote-chip"}
            data-quote-toggle=""
            aria-expanded={quoteOpen}
            onClick={onQuote}
          >
            {quoteOpen ? "Quoted" : `Quoted · ${meta.lines}`}
          </button>
        </div>
        {quoteOpen ? <QuotedBody message={message} findQuery={findQuery} findHit={findHit} /> : null}
      </div>
    );
  }

  if (style === "peek") {
    return (
      <div className="quote-block">
        <button type="button" className="quote-toggle" data-quote-toggle="" aria-expanded={quoteOpen} onClick={onQuote}>
          <Icon name={quoteOpen ? "chevronDown" : "chevronRight"} size={12} />
          {quoteOpen ? "Hide quote" : `${meta.peek} · ${meta.lines} lines`}
        </button>
        {quoteOpen ? <QuotedBody message={message} findQuery={findQuery} findHit={findHit} /> : null}
      </div>
    );
  }

  return (
    <div className="quote-block">
      <button type="button" className="quote-toggle" data-quote-toggle="" aria-expanded={quoteOpen} onClick={onQuote}>
        <Icon name={quoteOpen ? "chevronDown" : "chevronRight"} size={12} />
        {quoteOpen ? "Hide quoted text" : "Show quoted text"}
      </button>
      {quoteOpen ? <QuotedBody message={message} findQuery={findQuery} findHit={findHit} /> : null}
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
}: {
  message: Message;
  findQuery: string;
  findHit: ThreadFindHit | null;
  hideSignature?: boolean;
  richLayout?: boolean;
  senderName?: string;
  knownSignature?: string;
  clamped?: boolean;
}) {
  const fade = clamped ? <div className="bubble-clamp-fade" /> : null;
  if (richLayout) {
    const full = fullHtmlBody(message);
    if (full) {
      return (
        <div className="bubble-rich-mail">
          <RawHtmlViewer html={full} variant="inline" />
          {fade}
        </div>
      );
    }
  }
  let rawHtml = message.htmlBody?.trim() || (looksLikeHtml(message.body) ? message.body : "");
  if (rawHtml && hideSignature) rawHtml = peelHtmlSignature(rawHtml).visible;
  const safe = rawHtml
    ? emailHtmlForBubble(rawHtml, {
        senderName,
        senderEmail: message.from,
        knownSignature,
        peelSignature: hideSignature,
      })
    : "";
  if (safe) {
    return (
      <div className="message-clamp">
        <HtmlBody html={safe} findQuery={findQuery} findHit={findHit} messageID={message.id} />
        {fade}
      </div>
    );
  }
  const plain = peelEmail(looksLikeHtml(message.body) ? editorPlainText(message.body) : message.body, {
    senderName,
    senderEmail: message.from,
    knownSignature,
    peelSignature: hideSignature,
  }).visibleText.trim();
  if (!plain) return null;
  const bodyHit = findHit?.field === "body" && findHit.messageID === message.id ? findHit : null;
  const parts = highlightPlain(plain, findQuery, bodyHit, "body", message.id);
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

function HtmlBody({
  html,
  findQuery,
  findHit,
  messageID,
}: {
  html: string;
  findQuery: string;
  findHit: ThreadFindHit | null;
  messageID: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const hit = findHit?.field === "body" && findHit.messageID === messageID ? findHit : null;
    highlightHtmlRoot(root, findQuery, hit, "body", messageID);
  }, [html, findQuery, findHit, messageID]);
  return <div ref={ref} className="bubble-body is-html" dangerouslySetInnerHTML={{ __html: html }} />;
}

function QuotedBody({
  message,
  findQuery,
  findHit,
}: {
  message: Message;
  findQuery: string;
  findHit: ThreadFindHit | null;
}) {
  const quoted = decodeHtmlEntities((message.quotedBody ?? "").trim());
  if (!quoted) return null;
  const quotedHit = findHit?.field === "quoted" && findHit.messageID === message.id ? findHit : null;
  const parts = highlightPlain(quoted, findQuery, quotedHit, "quoted", message.id);
  return (
    <div className="bubble-quote">
      <p>
        <LinkedParts parts={parts} />
      </p>
    </div>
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

function senderPerson(state: AppState): Person | null {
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

type RawSection = "headers" | "plain" | "mime" | "html";

function replyAround(
  state: AppState,
  conversation: Conversation,
  message: Message,
  mode: "reply" | "replyAll",
  items: TimelineItem[],
) {
  const self = state.account?.email.toLowerCase();
  const isSelf = (email: string) => email.toLowerCase() === self;
  const messagePeople = uniquedEmails([message.from, ...message.recipientEmails]);
  const run = runContaining(message.id, items);
  const branchRoom = run ? [...run.key.emails] : [];
  const roomSource = branchRoom.length === 0 ? [...conversation.participantEmails, ...messagePeople] : branchRoom;
  const room = uniquedEmails(roomSource).filter((email) => !isSelf(email));
  const messageOthers = messagePeople.filter((email) => !isSelf(email));
  const primary = !isSelf(message.from) ? message.from.toLowerCase() : (messageOthers[0] ?? room[0]);
  let to: string[];
  let cc: string[] = [];
  if (mode === "reply") {
    const targets = messageOthers.length ? messageOthers : room;
    to = primary && targets.includes(primary) ? [primary] : targets;
  } else if (primary) {
    to = [primary];
    cc = room.filter((email) => email !== primary);
  } else {
    to = room;
  }
  actions().setReplyAddressing(conversation.id, { to, cc, bcc: [] });
  requestAnimationFrame(() => document.querySelector<HTMLElement>(".composer-editor")?.focus());
}

function forwardMessage(state: AppState, conversation: Conversation, message: Message) {
  const name = state.people[message.from.toLowerCase()]?.name ?? message.from;
  const date = new Date(message.sentAt).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" });
  const to = message.recipientEmails.join(", ");
  const bodyText = plainBody(message);
  const html = [
    "<p></p>",
    "<p>---------- Forwarded message ---------</p>",
    `<p>From: ${escapeHtml(`${name} <${message.from}>`)}</p>`,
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

function copySenderName(state: AppState, message: Message): string {
  const person = state.people[message.from.toLowerCase()] ?? state.people[message.from];
  if (person?.name.trim()) return person.name.trim();
  if (state.account && message.from.toLowerCase() === state.account.email.toLowerCase()) {
    return state.account.displayName;
  }
  return message.from;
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

function conversationSubject(state: AppState, conversationID: string) {
  return state.conversations.find((item) => item.id === conversationID)?.subject ?? "";
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function ThreadTitleRename({
  conversation,
  displayTitle,
  onDone,
}: {
  conversation: Conversation;
  displayTitle: string;
  onDone: () => void;
}) {
  const [draft, setDraft] = useState(conversation.localTitle?.trim() || displayTitle);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const commit = () => {
    actions().renameConversation(conversation.id, draft);
    onDone();
  };
  return (
    <input
      ref={ref}
      className="name-rename"
      value={draft}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") commit();
        if (e.key === "Escape") onDone();
      }}
    />
  );
}

const RAW_LEFT: ShortcutBinding = { key: "arrowleft" };
const RAW_RIGHT: ShortcutBinding = { key: "arrowright" };
const RAW_TAB: ShortcutBinding = { key: "tab" };
const RAW_ENTER: ShortcutBinding = { key: "enter" };
const RAW_ESCAPE: ShortcutBinding = { key: "escape" };

const RAW_SECTIONS: { key: RawSection; label: string }[] = [
  { key: "headers", label: "Headers" },
  { key: "plain", label: "Plain" },
  { key: "mime", label: "MIME" },
  { key: "html", label: "HTML" },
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

function RawMessageSheet({
  state,
  conversation,
  message,
  section,
  focusKey,
  returnFocus,
  onSection,
  onClose,
}: {
  state: AppState;
  conversation: Conversation;
  message: Message;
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
  const name = state.people[message.from.toLowerCase()]?.name ?? message.from;
  const headers = [
    ["From", `${name} <${message.from}>`],
    ["To", message.recipientEmails.join(", ")],
    ["Date", new Date(message.sentAt).toLocaleString(undefined, { dateStyle: "long", timeStyle: "medium" })],
    ["Subject", conversation.subject],
    ["Message-ID", message.gmailMessageID ?? ""],
  ].filter((row) => row[1].trim());
  const plain = [message.body, (message.quotedBody ?? "").trim()].filter(Boolean).join("\n\n");
  const html = fullHtmlBody(message);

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
      "attach-preview-chip",
      key === "close" ? "" : "raw-section-chip",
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
            <span className="attach-preview-kicker">View raw</span>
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
            <ShortcutKeys binding={RAW_ESCAPE} />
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
            <dl className="raw-headers">
              {headers.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {section === "plain" ? <pre>{plain}</pre> : null}
          {section === "mime" ? <pre>{message.body}</pre> : null}
          {section === "html" && html ? <RawHtmlViewer html={html} /> : null}
          {section === "html" && !html ? <p className="raw-preview-empty">This message has no HTML part.</p> : null}
        </div>
        <footer className="attach-preview-footer">
          <p className="attach-preview-hints">
            <span>
              <ShortcutKeys binding={RAW_LEFT} />
              <ShortcutKeys binding={RAW_RIGHT} />
              section
            </span>
            <span>
              <ShortcutKeys binding={RAW_TAB} />
              move
            </span>
            <span>
              <ShortcutKeys binding={RAW_ENTER} />
              select
            </span>
            <span>
              <ShortcutKeys binding={RAW_ESCAPE} />
              close
            </span>
          </p>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
