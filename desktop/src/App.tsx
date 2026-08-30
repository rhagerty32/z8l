import { useEffect } from "react";
import { ComposeNew } from "./components/ComposeNew";
import { ConversationList } from "./components/ConversationList";
import { Settings } from "./components/Settings";
import { SettingsSidebar } from "./components/SettingsSidebar";
import { Sidebar } from "./components/Sidebar";
import { Thread } from "./components/Thread";
import { SidebarInset, SidebarProvider } from "./components/ui/sidebar";
import { eventMatchesShortcut, isRecordingShortcut, isTypingTarget } from "./shortcuts";
import { actions, useAppState } from "./store";

export function App() {
  const state = useAppState();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isRecordingShortcut()) return;

      const target = e.target as HTMLElement | null;
      const typing = isTypingTarget(target);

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

      if (typing) return;

      if (eventMatchesShortcut(e, "newMessage")) {
        e.preventDefault();
        actions().beginCompose();
        return;
      }
      if (eventMatchesShortcut(e, "focusSearch")) {
        e.preventDefault();
        document.querySelector<HTMLInputElement>(".search input")?.focus();
        return;
      }

      if (state.settingsOpen) return;

      if (eventMatchesShortcut(e, "nextConversation")) {
        e.preventDefault();
        actions().selectRelative(1);
      } else if (eventMatchesShortcut(e, "previousConversation")) {
        e.preventDefault();
        actions().selectRelative(-1);
      } else if (eventMatchesShortcut(e, "archive")) {
        if (state.selectedID) actions().archive(state.selectedID);
      } else if (eventMatchesShortcut(e, "focusReply")) {
        e.preventDefault();
        document.querySelector<HTMLElement>(".composer-editor")?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state.account, state.selectedID, state.composing, state.settingsOpen]);

  const conversation = state.conversations.find((c) => c.id === state.selectedID) ?? null;

  return (
    <div className={state.settingsOpen ? "shell settings-mode" : "shell"}>
      {state.settingsOpen ? (
        <>
          <SettingsSidebar state={state} />
          <Settings state={state} />
        </>
      ) : (
        <SidebarProvider>
          <Sidebar state={state} />
          <SidebarInset className="mail-main">
            <ConversationList state={state} />
            {state.composing ? (
              <ComposeNew state={state} />
            ) : conversation ? (
              <Thread state={state} conversation={conversation} />
            ) : (
              <section className="thread-pane empty-thread">
                <strong>Select a conversation</strong>
                <span>
                  {state.dataMode === "real" && !state.google
                    ? "Connect Google in Settings → Accounts to load your mail."
                    : "Pick a thread, or press ⌘N for a new message."}
                </span>
              </section>
            )}
          </SidebarInset>
        </SidebarProvider>
      )}
    </div>
  );
}
