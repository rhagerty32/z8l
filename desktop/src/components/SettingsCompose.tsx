import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { MODIFIED_SEND_ACTIONS, patchAppPrefs, useAppPrefs } from "../appPrefs";
import { settingsFindId } from "../settingsKeyboard";
import type { AppState } from "../store";
import { ReviewFieldMenu } from "./ReviewBar";
import { AppleIntelligenceSetting, GeneralSection, ToggleRow } from "./SettingsGeneral";
import { SettingsSignature } from "./SettingsSignature";
import { SettingsSlash } from "./SettingsSlash";

type ComposePage = "signature" | "slash";

/**
 * Settings › Compose: everything about writing and sending — send shortcut,
 * @ mentions, Apple Intelligence, and the Signature / Slash command editors
 * as sub-pages (their editors are unchanged from their old tabs).
 */
export function SettingsCompose({ state }: { state: AppState }) {
  const prefs = useAppPrefs();
  const paneRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const scroll = useRef(0);
  const backRef = useRef<HTMLButtonElement>(null);
  const linkRefs = useRef(new Map<ComposePage, HTMLButtonElement>());
  const restoreLink = useRef<ComposePage | null>(null);
  const [page, setPage] = useState<ComposePage | null>(null);

  const openPage = (next: ComposePage) => {
    scroll.current = bodyRef.current?.scrollTop ?? scroll.current;
    setPage(next);
  };
  const closePage = () => {
    restoreLink.current = page;
    setPage(null);
  };

  useLayoutEffect(() => {
    if (page) {
      backRef.current?.focus({ preventScroll: true });
      return;
    }
    const list = restoreLink.current;
    if (list) {
      restoreLink.current = null;
      linkRefs.current.get(list)?.focus({ preventScroll: true });
    }
    if (bodyRef.current) bodyRef.current.scrollTop = scroll.current;
  }, [page]);

  // A settings search for signature/slash terms opens that editor so the
  // find highlight lands inside it; any other query returns to the list.
  useEffect(() => {
    const input = paneRef.current
      ?.closest(".settings-modal")
      ?.querySelector<HTMLInputElement>(".settings-modal-filter input");
    if (!input) return;
    const onInput = () => {
      const query = input.value.trim().toLowerCase();
      if (!query) return;
      if (/signature|sign-off|signoff/.test(query)) setPage("signature");
      else if (/slash|snippet/.test(query)) setPage("slash");
      else setPage(null);
    };
    input.addEventListener("input", onInput);
    return () => input.removeEventListener("input", onInput);
  }, []);

  useEffect(() => {
    if (!page) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === "Process") return;
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (!target || !paneRef.current?.contains(target)) return;
      // Nested editors own Escape while they are editing.
      if (paneRef.current.querySelector(".settings-slash.is-editing, .settings-signature.is-armed")) return;
      event.preventDefault();
      event.stopPropagation();
      closePage();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  if (page) {
    return (
      <div ref={paneRef} className="settings-general settings-compose is-subpage">
        <div className="settings-compose-back-row">
          <button ref={backRef} type="button" className="settings-page-back" onClick={closePage}>
            <ChevronLeft size={14} strokeWidth={1.75} aria-hidden />
            Compose
          </button>
        </div>
        {page === "signature" ? <SettingsSignature state={state} /> : <SettingsSlash />}
      </div>
    );
  }

  const linkRow = (target: ComposePage, title: string, detail: string, findLabel: string) => (
    <button
      type="button"
      className="general-mute-link"
      data-settings-find={settingsFindId(findLabel)}
      ref={(el) => {
        if (el) linkRefs.current.set(target, el);
        else linkRefs.current.delete(target);
      }}
      onClick={() => openPage(target)}
    >
      <span className="general-mute-link-copy">
        <strong>{title}</strong>
        <span>{detail}</span>
      </span>
      <ChevronRight size={14} strokeWidth={1.75} aria-hidden />
    </button>
  );

  return (
    <div ref={paneRef} className="settings-general settings-compose">
      <header className="settings-header">
        <div>
          <h2>Compose</h2>
          <p>Writing, sending, and Apple Intelligence.</p>
        </div>
      </header>
      <div ref={bodyRef} className="settings-body settings-general-body">
        <GeneralSection
          kicker="Send shortcut"
          note="⇧⌘↵ sends, then runs this action. ⌘↵ still sends the draft. The default is Send with review."
          extra={
            <ReviewFieldMenu
              className="is-settings"
              label="⇧⌘↵ also"
              showLabel={false}
              value={prefs.modifiedSend}
              options={MODIFIED_SEND_ACTIONS.map((option) => ({
                id: option.id,
                label: option.title,
                detail: option.detail,
              }))}
              onChange={(id) => {
                const choice = MODIFIED_SEND_ACTIONS.find((option) => option.id === id);
                if (choice) patchAppPrefs({ modifiedSend: choice.id });
              }}
            />
          }
        />

        <GeneralSection
          kicker="@ mentions"
          note="An @ name adds that person to Cc. With this on, deleting that name removes them from Cc. A person who was already on Cc stays."
        >
          <ToggleRow
            label="Remove from Cc when the @ name is deleted"
            on={prefs.mentionDropCc}
            onChange={(on) => patchAppPrefs({ mentionDropCc: on })}
          />
        </GeneralSection>

        <AppleIntelligenceSetting />

        <GeneralSection kicker="Signature and snippets" note="What gets inserted while you write.">
          <div className="general-mute-links">
            {linkRow("signature", "Signature", "Sign-offs for new messages, replies, and forwards", "Signature")}
            {linkRow("slash", "Slash commands", "Built-in commands and your own snippets", "Slash commands")}
          </div>
        </GeneralSection>
      </div>
    </div>
  );
}
