import { memo, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useAppPrefs } from "../appPrefs";
import { messageUsesRichPreview } from "../emailHtml";
import { actions, useAppPick, type AppState } from "../store";
import { authErrorCopy, syncErrorKind } from "../syncError";
import { htmlPreview } from "../uiPreview";
import { applyLayoutVars, isMultiLayout, zoneKey, type ThreadLayout } from "../threadLayout";
import { setSplitDropTarget, useSplitDrag } from "../threadSplitDrag";
import { useWorkspaceFind } from "../workspaceFind";
import { ComposeNew } from "./ComposeNew";
import { ContactPage } from "./lazyViews";
import { EmptyIllustration } from "./empty-art/EmptyArt";
import { Thread } from "./Thread";
import { ThreadSplitHandle } from "./ThreadSplitHandle";
import { ThreadSplitOverlay } from "./ThreadSplitOverlay";
import { threadPaneMode, threadTextReady } from "../threadWarm";
import type { Conversation } from "../types";

const WORKSPACE_KEYS = [
  "contactPageEmail",
  "threadLayout",
  "selectedID",
  "conversations",
  "composing",
  "uiPreview",
  "messages",
  "google",
  "syncLabel",
  "firstSync",
  "authError",
] as const;

function richHtmlConversationID(state: Pick<AppState, "conversations" | "messages">): string | null {
  for (const conversation of state.conversations) {
    const messages = state.messages[conversation.id] ?? [];
    if (messages.some((message) => messageUsesRichPreview(message, conversation.subject))) return conversation.id;
  }
  return null;
}

export const ThreadWorkspace = memo(function ThreadWorkspace() {
  const state = useAppPick(WORKSPACE_KEYS);
  const prefs = useAppPrefs();
  const drag = useSplitDrag();
  const workspaceRef = useRef<HTMLElement>(null);
  const layout = state.threadLayout;
  const conversation = state.conversations.find((item) => item.id === state.selectedID) ?? null;
  const panes = paneConversations(state, layout);
  const multi = Boolean(layout && panes.length >= 2 && panes.length === layout.ids.length);
  const dropEnabled = !state.composing && Boolean(conversation || multi);
  const preview = dropEnabled && drag.active ? drag.zone : null;
  const kind = layout?.kind ?? "single";
  const stack = layout?.stack ?? "top";
  const find = useWorkspaceFind();
  const htmlSeed = useRef(htmlPreview()).current;
  const htmlRouted = useRef(false);

  useLayoutEffect(() => {
    if (htmlSeed.mode === "off" || htmlRouted.current) return;
    const id = richHtmlConversationID(state);
    if (!id || id === state.selectedID) {
      htmlRouted.current = Boolean(id);
      return;
    }
    htmlRouted.current = true;
    actions().openConversation(id);
  }, [htmlSeed, state]);

  useEffect(() => {
    const id = find.current?.conversationID;
    if (!id || id === state.selectedID) return;
    actions().focusPane(id);
  }, [find.current?.conversationID, find.index, state.selectedID]);

  useLayoutEffect(() => {
    const el = workspaceRef.current;
    applyLayoutVars(
      kind === "single" ? "row" : kind,
      {
        col0: prefs.threadSplitRatio,
        col1: prefs.threadSplitCol1,
        row: prefs.threadSplitRow,
      },
      el?.clientWidth ?? window.innerWidth,
      el?.clientHeight ?? window.innerHeight,
    );
  }, [prefs.threadSplitRatio, prefs.threadSplitCol1, prefs.threadSplitRow, kind, multi]);

  useEffect(() => {
    const el = workspaceRef.current;
    setSplitDropTarget(el);
    return () => setSplitDropTarget(null);
  }, []);

  useEffect(() => {
    if (!layout) return;
    for (const id of layout.ids) {
      if (!state.conversations.some((item) => item.id === id)) actions().removeFromSplit(id);
    }
  }, [layout, state.conversations]);

  const empty = <ReadingEmpty />;

  return (
    <section
      ref={workspaceRef}
      className={[
        "thread-workspace",
        multi ? "is-split" : "",
        multi ? `is-${kind}` : "",
        kind === "stack" ? `is-stack-${stack}` : "",
        preview ? "is-previewing" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-preview={preview ? zoneKey(preview) : "none"}
      data-kind={kind}
      data-drop={dropEnabled ? "on" : "off"}
    >
      {state.composing ? (
        <ComposeNew />
      ) : state.contactPageEmail ? (
        <ContactPage email={state.contactPageEmail} />
      ) : multi ? (
        <LayoutPanes
          selectedID={state.selectedID}
          layout={layout!}
          panes={panes}
          workspaceRef={workspaceRef}
        />
      ) : conversation ? (
        <HeldThread conversation={conversation} active dataPaneId={conversation.id} />
      ) : (
        empty
      )}
      <ThreadSplitOverlay />
    </section>
  );
});

/** What the empty reading pane says. Signed out never gets here: the signed-out screen replaces the whole window. */
function ReadingEmpty() {
  const state = useAppPick(WORKSPACE_KEYS);
  const live = Boolean(state.google) && !state.uiPreview;
  if (live && state.authError && state.conversations.length === 0) {
    return <FirstSyncError authError={state.authError} />;
  }
  if (live && state.firstSync && state.syncLabel) {
    return (
      <section className="thread-pane empty-thread">
        <div className="reading-empty empty-state">
          <EmptyIllustration name="syncing" />
          <h2>Syncing your mail</h2>
          <p className="reading-empty-lead">Conversations show up here as they load.</p>
        </div>
      </section>
    );
  }
  return (
    <section className="thread-pane empty-thread">
      <div className="reading-empty empty-state">
        <EmptyIllustration name="nothing-selected" />
        <h2>Nothing open</h2>
        <p className="reading-empty-lead">Pick a conversation from the list, or start a new one.</p>
        <button className="primary-chip reading-empty-compose" type="button" onClick={() => actions().beginCompose()}>
          New message
        </button>
      </div>
    </section>
  );
}

/** The first pull of a new account failed and nothing has loaded: one card with the way forward (Brynn's Figma). */
function FirstSyncError({ authError }: { authError: string }) {
  const [details, setDetails] = useState(false);
  const kind = syncErrorKind(authError);
  const expired = kind === "expired";
  const offline = kind === "offline";
  const title = expired ? "Google sign-in expired" : "Couldn’t load your mail";
  const lead = expired
    ? "Sign in with Google again to finish loading your mail."
    : offline
      ? "z8l couldn’t reach Gmail. Check your internet connection, then try again."
      : "z8l couldn’t finish loading your mail. Try again in a moment.";
  return (
    <section className="thread-pane empty-thread">
      <div className="reading-empty empty-state first-sync-error" data-first-sync-error="">
        <EmptyIllustration name={expired ? "auth-expired" : "refresh-error"} />
        <h2>{title}</h2>
        <p className="reading-empty-lead">{lead}</p>
        <div className="first-sync-error-actions">
          <button
            className="primary-chip"
            type="button"
            onClick={() => void (expired ? actions().connectGoogle() : actions().resync())}
          >
            {expired ? "Sign in again" : "Retry"}
          </button>
          <button className="first-sync-error-secondary" type="button" onClick={() => void actions().disconnectGoogle()}>
            Use a different account
          </button>
        </div>
        <button
          className="first-sync-error-link"
          type="button"
          aria-expanded={details}
          onClick={() => setDetails((open) => !open)}
        >
          {details ? "Hide details" : "View details"}
        </button>
        {details ? (
          <p className="first-sync-error-details">
            {authErrorCopy(authError).code
              ? `Error code: ${authErrorCopy(authError).code}`
              : authErrorCopy(authError).detail}
          </p>
        ) : null}
      </div>
    </section>
  );
}

const THREAD_HOLD_MS = 2500;

/**
 * Switch to the new thread at once. A skeleton stands in until the text is local,
 * then the messages replace it with no fade.
 */
function HeldThread({
  conversation,
  active,
  onActivate,
  canDragPane,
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
  const messages = useAppPick(["messages"]).messages[conversation.id];
  const ready = threadTextReady(messages, conversation);
  const [gaveUpID, setGaveUpID] = useState<string | null>(null);
  useEffect(() => {
    if (ready) return;
    const timer = window.setTimeout(() => setGaveUpID(conversation.id), THREAD_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [conversation.id, ready]);
  const pending = threadPaneMode(ready, gaveUpID === conversation.id) === "skeleton";
  return (
    <Thread
      conversation={conversation}
      active={active}
      onActivate={onActivate}
      canDragPane={canDragPane}
      dataPaneId={dataPaneId}
      slot={slot}
      restIndex={restIndex}
      bodyPending={pending}
    />
  );
}

function LayoutPanes({
  selectedID,
  layout,
  panes,
  workspaceRef,
}: {
  selectedID: string | null;
  layout: ThreadLayout;
  panes: Conversation[];
  workspaceRef: RefObject<HTMLElement | null>;
}) {
  const drag = useSplitDrag();
  const rest = drag.active && drag.conversationID ? layout.ids.filter((id) => id !== drag.conversationID) : [];
  const renderPane = (conversation: Conversation, slot: string) => (
    <HeldThread
      key={slot}
      conversation={conversation}
      active={selectedID === conversation.id}
      canDragPane
      dataPaneId={conversation.id}
      slot={slot}
      restIndex={rest.length ? rest.indexOf(conversation.id) : undefined}
      onActivate={() => actions().focusPane(conversation.id)}
    />
  );

  if (layout.kind === "row") {
    return (
      <>
        {renderPane(panes[0], "a")}
        <ThreadSplitHandle axis="col" index={0} workspaceRef={workspaceRef} />
        {renderPane(panes[1], "b")}
      </>
    );
  }

  if (layout.kind === "row3") {
    return (
      <>
        {renderPane(panes[0], "a")}
        <ThreadSplitHandle axis="col" index={0} workspaceRef={workspaceRef} />
        {renderPane(panes[1], "b")}
        <ThreadSplitHandle axis="col" index={1} workspaceRef={workspaceRef} />
        {renderPane(panes[2], "c")}
      </>
    );
  }

  if (layout.kind === "stack") {
    const pair = (
      <>
        {renderPane(panes[1], "b")}
        <ThreadSplitHandle axis="col" index={0} workspaceRef={workspaceRef} area="v" />
        {renderPane(panes[2], "c")}
      </>
    );
    const full = renderPane(panes[0], "a");
    const row = <ThreadSplitHandle axis="row" index={0} workspaceRef={workspaceRef} area="h" />;
    return layout.stack === "bottom" ? (
      <>
        {pair}
        {row}
        {full}
      </>
    ) : (
      <>
        {full}
        {row}
        {pair}
      </>
    );
  }

  return (
    <>
      {renderPane(panes[0], "a")}
      <ThreadSplitHandle axis="col" index={0} workspaceRef={workspaceRef} area="v" />
      {renderPane(panes[1], "b")}
      <ThreadSplitHandle axis="row" index={0} workspaceRef={workspaceRef} area="h" />
      {renderPane(panes[2], "c")}
      {renderPane(panes[3], "d")}
    </>
  );
}

function paneConversations(state: Pick<AppState, "conversations">, layout: ThreadLayout | null): Conversation[] {
  if (!isMultiLayout(layout) || !layout) return [];
  return layout.ids
    .map((id) => state.conversations.find((item) => item.id === id) ?? null)
    .filter((item): item is Conversation => Boolean(item));
}
