import { MessageSquare } from "lucide-react";
import { patchAppPrefs, useAppPrefs } from "../appPrefs";
import { ROW_QUICK_ACTIONS, assignRowQuick, type RowQuickAction, type RowQuickSlots } from "../rowQuickActions";
import type { Conversation } from "../types";
import { GeneralSection } from "./SettingsGeneral";
import { ReviewFieldMenu } from "./ReviewBar";
import { resolveQuick } from "./RowQuickActions";

/** Sample row for the live preview. Unread, so Read / unread would show “Mark as read”. */
const SAMPLE: Conversation = {
  id: "quick-preview",
  accountID: "",
  mailbox: "inbox",
  subject: "Hotel Alba quote: March offsite",
  participantEmails: [],
  lastMessageAt: new Date().toISOString(),
  unread: true,
  localTitle: null,
  pinnedAt: null,
} as unknown as Conversation;

function optionIcon(id: RowQuickAction) {
  if (id === "none") return <span className="quick-none-glyph" aria-hidden="true" />;
  return resolveQuick(id, { ...SAMPLE, unread: id === "read" ? true : SAMPLE.unread }, null)?.icon;
}

export function SettingsRowQuick() {
  const prefs = useAppPrefs();
  const slots = prefs.rowQuickActions;
  const set = (slot: keyof RowQuickSlots, id: string) =>
    patchAppPrefs({ rowQuickActions: assignRowQuick(slots, slot, id as RowQuickAction) });
  const options = ROW_QUICK_ACTIONS.map((o) => ({ id: o.id, label: o.title, icon: optionIcon(o.id) }));
  return (
    <GeneralSection kicker="Hover actions" note="Two small buttons in a thread’s left gutter when you point at it. Pick what each one does.">
      <div className="quick-settings">
        <QuickPreview slots={slots} />
        <div className="quick-pickers">
          {(["top", "bottom"] as const).map((slot) => (
            <div className="quick-picker-row" key={slot} data-quick-slot={slot}>
              <span className="quick-slot-label">
                <span className={`quick-slot-glyph is-${slot}`} aria-hidden="true">
                  <i />
                  <i />
                </span>
                {slot === "top" ? "Top" : "Bottom"}
              </span>
              <ReviewFieldMenu
                className="is-settings is-quick"
                label={slot === "top" ? "Top hover action" : "Bottom hover action"}
                showLabel={false}
                value={slots[slot]}
                options={options}
                onChange={(id) => set(slot, id)}
              />
            </div>
          ))}
        </div>
      </div>
    </GeneralSection>
  );
}

/** Real row markup and classes, frozen in its hover state. Changes as the pickers change. */
function QuickPreview({ slots }: { slots: RowQuickSlots }) {
  const top = resolveQuick(slots.top, SAMPLE, null);
  const bottom = resolveQuick(slots.bottom, SAMPLE, null);
  return (
    <div className="quick-preview" aria-hidden="true">
      <div className="conv-row is-unread is-quick-preview">
        <span className="unread-dot" />
        <div className="conv-quick">
          <span className={top ? `conv-quick-btn${top.tone ? " is-danger" : ""}` : "conv-quick-btn is-empty"}>{top?.icon}</span>
          <span className={bottom ? `conv-quick-btn${bottom.tone ? " is-danger" : ""}` : "conv-quick-btn is-empty"}>{bottom?.icon}</span>
        </div>
        <div className="conv-copy">
          <div className="conv-top">
            <span className="conv-sender">Marco Bellini</span>
            <span className="conv-top-end">
              <span className="conv-top-meta">
                <span className="conv-time">9:42 AM</span>
              </span>
            </span>
          </div>
          <div className="conv-detail">
            <span className="conv-title">Hotel Alba quote: March offsite</span>
            <span className="conv-glyphs">
              <span className="conv-count">
                <MessageSquare size={11} strokeWidth={1.75} aria-hidden="true" />3
              </span>
            </span>
          </div>
        </div>
      </div>
      <div className="conv-row is-quick-preview is-quick-preview-ghost">
        <span className="unread-dot is-off" />
        <div className="conv-copy">
          <div className="conv-top">
            <span className="conv-sender">Priya Raman</span>
            <span className="conv-top-end">
              <span className="conv-top-meta">
                <span className="conv-time">8:15 AM</span>
              </span>
            </span>
          </div>
          <div className="conv-detail">
            <span className="conv-title">Packaging dielines, round 2</span>
          </div>
        </div>
      </div>
    </div>
  );
}
