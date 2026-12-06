import { memo, useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { useAppPrefs } from "../appPrefs";
import { messageUsesRichPreview } from "../emailHtml";
import { actions, useAppPick, type AppState } from "../store";
import { htmlPreview } from "../uiPreview";
import { applyLayoutVars, isMultiLayout, zoneKey, type ThreadLayout } from "../threadLayout";
import { setSplitDropTarget, useSplitDrag } from "../threadSplitDrag";
import { useWorkspaceFind } from "../workspaceFind";
import { formatShortcut, getBinding, useShortcutBindings } from "../shortcuts";
import { ComposeNew } from "./ComposeNew";
import { EmptyIllustration } from "./empty-art/EmptyArt";
import { Thread } from "./Thread";
import { ThreadSplitHandle } from "./ThreadSplitHandle";
import { ThreadSplitOverlay } from "./ThreadSplitOverlay";
import type { Conversation } from "../types";

const WORKSPACE_KEYS = [
  "threadLayout",
  "selectedID",
  "conversations",
  "composing",
  "uiPreview",
  "messages",
  "google",
  "dataMode",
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

  const needsAccount = state.dataMode === "real" && !state.google && !state.uiPreview;
  const empty = <ReadingEmpty needsAccount={needsAccount} />;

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
      ) : multi ? (
        <LayoutPanes
          selectedID={state.selectedID}
          layout={layout!}
          panes={panes}
          workspaceRef={workspaceRef}
        />
      ) : conversation ? (
        <Thread
          key={conversation.id}
          conversation={conversation}
          active
          dataPaneId={conversation.id}
        />
      ) : (
        empty
      )}
      <ThreadSplitOverlay />
    </section>
  );
});

function ReadingEmpty({ needsAccount }: { needsAccount: boolean }) {
  useShortcutBindings();
  const composeKey = formatShortcut(getBinding("newMessage"));
  return (
    <section className="thread-pane empty-thread">
      <div className="reading-empty empty-state">
        <EmptyIllustration name={needsAccount ? "connect-google" : "nothing-selected"} />
        <h2>{needsAccount ? "Connect Google" : "Nothing open"}</h2>
        <p className="reading-empty-lead">
          {needsAccount
            ? "Sign in and the thread you pick shows up here."
            : "Pick a conversation from the list, or start a new one."}
        </p>
        {needsAccount ? (
          <button className="primary-chip" type="button" onClick={() => actions().openSettings("accounts")}>
            Open Accounts
          </button>
        ) : (
          <button className="primary-chip reading-empty-compose" type="button" onClick={() => actions().beginCompose()}>
            New message
            <kbd>{composeKey}</kbd>
          </button>
        )}
      </div>
    </section>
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
    <Thread
      key={conversation.id}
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
