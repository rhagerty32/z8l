import { useEffect, useState, type CSSProperties } from "react";
import {
  applyDockBadge,
  setSidebarOpen,
  toggleConversationList,
  toggleInspector,
  useAppPrefs,
} from "./appPrefs";
import { ComposeNew } from "./components/ComposeNew";
import { CommandPalette } from "./components/CommandPalette";
import { ConversationList } from "./components/ConversationList";
import { Settings } from "./components/Settings";
import { SettingsSidebar } from "./components/SettingsSidebar";
import { Sidebar } from "./components/Sidebar";
import { Thread } from "./components/Thread";
import { ThreadInspector } from "./components/ThreadInspector";
import { SidebarInset, SidebarProvider } from "./components/ui/sidebar";
import { eventMatchesBinding, eventMatchesShortcut, isRecordingShortcut, isTypingTarget } from "./shortcuts";
import { navForInboxShortcut } from "./inboxSort";
import { actions, unreadCount, useAppState } from "./store";
import { refreshSlackStatus } from "./slackStore";
import { useTailscaleIdentitySync } from "./tailscaleStore";

export function App() {
  const state = useAppState();
  const prefs = useAppPrefs();
  const [paletteOpen, setPaletteOpen] = useState(false);
  useTailscaleIdentitySync(state.account?.email ?? "", state.account?.displayName ?? "");

  useEffect(() => {
    void refreshSlackStatus();
  }, []);

  useEffect(() => {
    applyDockBadge(unreadCount(state, { kind: "unread" }));
  }, [state.conversations, prefs.dockUnreadBadge]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isRecordingShortcut()) return;

      const target = e.target as HTMLElement | null;
      const typing = isTypingTarget(target);

      if (eventMatchesShortcut(e, "focusSearch")) {
        e.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }

      if (paletteOpen) {
        if (eventMatchesShortcut(e, "cancel")) {
          e.preventDefault();
          setPaletteOpen(false);
        }
        return;
      }

      if (eventMatchesShortcut(e, "openSettings")) {
        e.preventDefault();
        actions().openSettings();
        return;
      }

      if (eventMatchesShortcut(e, "cancel")) {
        if (state.settingsOpen) {
          e.preventDefault();
          actions().closeSettings();
          return;
        }
        if (state.composing) {
          e.preventDefault();
          actions().cancelCompose();
          return;
        }
        if (typing) target?.blur();
        return;
      }

      if (eventMatchesShortcut(e, "attachFile")) {
        e.preventDefault();
        document.querySelector<HTMLInputElement>(".composer-attach-input")?.click();
        return;
      }

      if (typing) return;

      if (eventMatchesShortcut(e, "newMessage")) {
        e.preventDefault();
        actions().beginCompose();
        return;
      }

      if (state.settingsOpen) return;

      if (eventMatchesShortcut(e, "toggleInspector")) {
        e.preventDefault();
        toggleInspector();
        return;
      }
      if (eventMatchesShortcut(e, "toggleConversationList")) {
        e.preventDefault();
        toggleConversationList();
        return;
      }
      if (eventMatchesShortcut(e, "refresh")) {
        e.preventDefault();
        void actions().resync();
        return;
      }
      if (eventMatchesShortcut(e, "goSent") && prefs.legacySentMailbox) {
        e.preventDefault();
        actions().selectNav({ kind: "mailbox", mailbox: "sent" });
        return;
      }
      if (eventMatchesShortcut(e, "navUnread")) {
        e.preventDefault();
        actions().selectNav({ kind: "unread" });
        return;
      }
      if (eventMatchesShortcut(e, "navWaiting")) {
        if (!prefs.waitingEnabled) return;
        e.preventDefault();
        actions().selectNav({ kind: "waiting" });
        return;
      }
      if (eventMatchesShortcut(e, "navPrimary")) {
        e.preventDefault();
        actions().selectNav(navForInboxShortcut("primary", prefs.inboxSortMode));
        return;
      }
      if (eventMatchesShortcut(e, "navSocial")) {
        e.preventDefault();
        actions().selectNav(navForInboxShortcut("social", prefs.inboxSortMode));
        return;
      }
      if (eventMatchesShortcut(e, "navPromotions")) {
        e.preventDefault();
        actions().selectNav(navForInboxShortcut("promotions", prefs.inboxSortMode));
        return;
      }
      if (eventMatchesShortcut(e, "navUpdates")) {
        e.preventDefault();
        actions().selectNav(navForInboxShortcut("updates", prefs.inboxSortMode));
        return;
      }
      if (eventMatchesShortcut(e, "navForums")) {
        e.preventDefault();
        actions().selectNav(navForInboxShortcut("forums", prefs.inboxSortMode));
        return;
      }
      if (eventMatchesShortcut(e, "navDrafts")) {
        e.preventDefault();
        actions().selectNav({ kind: "mailbox", mailbox: "drafts" });
        return;
      }
      if (eventMatchesShortcut(e, "navSpam")) {
        e.preventDefault();
        actions().selectNav({ kind: "mailbox", mailbox: "spam" });
        return;
      }
      if (eventMatchesShortcut(e, "navArchive")) {
        e.preventDefault();
        actions().selectNav({ kind: "mailbox", mailbox: "archive" });
        return;
      }
      if (eventMatchesShortcut(e, "navTrash")) {
        e.preventDefault();
        actions().selectNav({ kind: "mailbox", mailbox: "trash" });
        return;
      }

      for (const [labelID, binding] of Object.entries(state.labelHotkeys)) {
        if (eventMatchesBinding(e, binding)) {
          e.preventDefault();
          actions().toggleUserLabel(labelID, state.selectedID);
          return;
        }
      }

      if (eventMatchesShortcut(e, "nextConversation")) {
        e.preventDefault();
        actions().selectRelative(1);
      } else if (eventMatchesShortcut(e, "previousConversation")) {
        e.preventDefault();
        actions().selectRelative(-1);
      } else if (eventMatchesShortcut(e, "archive")) {
        if (state.selectedID) {
          e.preventDefault();
          actions().archive(state.selectedID);
        }
      } else if (eventMatchesShortcut(e, "dismissWaiting")) {
        if (prefs.waitingEnabled && state.selectedID) {
          e.preventDefault();
          actions().toggleWaitingDismiss(state.selectedID);
        }
      } else if (eventMatchesShortcut(e, "spam")) {
        if (state.selectedID) {
          e.preventDefault();
          const mailbox = state.conversations.find((c) => c.id === state.selectedID)?.mailbox;
          if (mailbox === "trash") return;
          actions().setSpam(state.selectedID, mailbox !== "spam");
        }
      } else if (eventMatchesShortcut(e, "markUnread")) {
        if (state.selectedID) actions().markUnread(state.selectedID);
      } else if (eventMatchesShortcut(e, "replyAll")) {
        if (state.selectedID) {
          e.preventDefault();
          actions().applyReplyMode(state.selectedID, "replyAll");
          document.querySelector<HTMLElement>(".composer-editor")?.focus();
        }
      } else if (eventMatchesShortcut(e, "focusReply")) {
        e.preventDefault();
        if (state.selectedID) actions().applyReplyMode(state.selectedID, "reply");
        document.querySelector<HTMLElement>(".composer-editor")?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    state.account,
    state.selectedID,
    state.composing,
    state.settingsOpen,
    state.labelHotkeys,
    prefs.legacySentMailbox,
    prefs.inboxSortMode,
    prefs.waitingEnabled,
    paletteOpen,
  ]);

  const conversation = state.conversations.find((c) => c.id === state.selectedID) ?? null;
  const inspectorOpen = prefs.inspectorOpen && !state.settingsOpen;
  const listOpen = prefs.conversationListOpen;
  const mailMainClass = [
    "mail-main",
    inspectorOpen ? "is-inspector-open" : "",
    listOpen ? "" : "is-list-closed",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      {state.uiPreview ? (
        <div className="ui-preview-banner" role="status">
          UI preview — sample mail only. No Google sign-in or Gmail traffic.
        </div>
      ) : null}
      <div className={state.settingsOpen ? "shell settings-mode" : "shell"}>
        {state.settingsOpen ? (
          <>
            <SettingsSidebar state={state} />
            <Settings state={state} />
          </>
        ) : (
          <SidebarProvider
            open={prefs.sidebarOpen}
            onOpenChange={setSidebarOpen}
            style={{ "--sidebar-width": `${prefs.sidebarWidth}px` } as CSSProperties}
          >
            <Sidebar state={state} />
            <SidebarInset className={mailMainClass}>
              {listOpen ? <ConversationList state={state} onSearch={() => setPaletteOpen(true)} /> : null}
              {state.composing ? (
                <ComposeNew state={state} />
              ) : conversation ? (
                <Thread key={conversation.id} state={state} conversation={conversation} />
              ) : (
                <section className="thread-pane empty-thread">
                  <strong>Select a conversation</strong>
                  <span>
                    {state.uiPreview
                      ? "Pick a thread, or press ⌘N for a new message."
                      : state.dataMode === "real" && !state.google
                        ? "Connect Google in Settings → Accounts to load your mail."
                        : "Pick a thread, or press ⌘N for a new message."}
                  </span>
                </section>
              )}
              {inspectorOpen ? <ThreadInspector state={state} conversation={conversation} /> : null}
            </SidebarInset>
          </SidebarProvider>
        )}
      </div>
      {paletteOpen ? <CommandPalette state={state} onClose={() => setPaletteOpen(false)} /> : null}
    </>
  );
}
