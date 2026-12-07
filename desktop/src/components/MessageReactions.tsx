import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../icons";
import {
  emojiLabel,
  emojiName,
  getPinnedReactions,
  placeEmojiPicker,
  quickReactions,
  searchEmoji,
  subscribePinnedReactions,
  togglePinnedReaction,
  type EmojiEntry,
} from "../reactionEmoji";
import { toggleMessageReaction, useMessageReactions } from "../messageReactions";

function AddEmojiIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
      <circle cx="9" cy="9" r="5.15" fill="none" stroke="currentColor" strokeWidth="1.35" />
      <circle cx="7.15" cy="8.05" r="0.7" fill="currentColor" />
      <circle cx="10.85" cy="8.05" r="0.7" fill="currentColor" />
      <path
        d="M6.7 10.55c.65.8 1.4 1.2 2.3 1.2s1.65-.4 2.3-1.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      <path d="M14.15 14.15v2.7M12.8 15.5h2.7" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
    </svg>
  );
}

function EmojiPicker({
  anchor,
  onPick,
}: {
  anchor: HTMLButtonElement;
  onPick: (emoji: string) => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [hover, setHover] = useState<EmojiEntry | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; ready: boolean }>({ left: 0, top: 0, ready: false });
  const pins = useSyncExternalStore(subscribePinnedReactions, getPinnedReactions, () => []);
  const groups = searchEmoji(query);
  const pinned = hover ? pins.includes(hover.emoji) : false;

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const place = () => {
      const menu = anchor.closest(".menu")?.getBoundingClientRect() ?? anchor.getBoundingClientRect();
      const box = panel.getBoundingClientRect();
      const next = placeEmojiPicker(menu, anchor.getBoundingClientRect().top, box.width, box.height, {
        width: window.innerWidth,
        height: window.innerHeight,
      });
      setPos({ ...next, ready: true });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [anchor, query]);

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  const pickFirst = () => {
    const first = groups[0]?.emojis[0];
    if (first) onPick(first.emoji);
  };

  return createPortal(
    <div
      ref={panelRef}
      className="react-picker"
      data-z8l-menu=""
      role="dialog"
      aria-label="Emoji"
      style={{ left: pos.left, top: pos.top, visibility: pos.ready ? "visible" : "hidden" }}
      onContextMenu={(event) => event.preventDefault()}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <label className="react-search">
        <Icon name="search" size={14} />
        <input
          ref={searchRef}
          value={query}
          placeholder="Search emoji"
          aria-label="Search emoji"
          onChange={(event) => {
            setQuery(event.target.value);
            setHover(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              pickFirst();
            }
          }}
        />
      </label>
      <div className="react-picker-scroll">
        {groups.length === 0 ? <p className="react-empty">No emoji</p> : null}
        {groups.map((group) => (
          <section key={group.id}>
            <h3 className="react-group">{group.label}</h3>
            <div className="react-grid">
              {group.emojis.map((entry) => (
                <button
                  key={entry.emoji}
                  type="button"
                  className={hover?.emoji === entry.emoji ? "react-cell is-hot" : "react-cell"}
                  aria-label={emojiLabel(entry.name)}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setHover(entry)}
                  onFocus={() => setHover(entry)}
                  onClick={() => onPick(entry.emoji)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    togglePinnedReaction(entry.emoji);
                  }}
                >
                  {entry.emoji}
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
      <div className="react-foot">
        <span className="react-foot-name">{hover ? emojiLabel(hover.name) : "Pick an emoji"}</span>
        <span>{hover && pinned ? "Right-click to unpin" : "Right-click to pin"}</span>
      </div>
    </div>,
    document.body,
  );
}

export function MessageReactionRow({
  onPick,
  selected = [],
}: {
  onPick: (emoji: string) => void;
  /** Emoji you already reacted with. Picking one again takes it off. */
  selected?: readonly string[];
}) {
  const moreRef = useRef<HTMLButtonElement>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const pins = useSyncExternalStore(subscribePinnedReactions, getPinnedReactions, () => []);
  const row = quickReactions(pins);

  return (
    <div className="react-row" role="group" aria-label="React">
      {row.map((emoji) => (
        <button
          key={emoji}
          type="button"
          className={selected.includes(emoji) ? "react-slot is-on" : "react-slot"}
          aria-label={selected.includes(emoji) ? `Remove ${emoji} reaction` : `React with ${emoji}`}
          aria-pressed={selected.includes(emoji)}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onPick(emoji)}
        >
          {emoji}
        </button>
      ))}
      <button
        ref={moreRef}
        type="button"
        className={pickerOpen ? "react-slot react-more is-open" : "react-slot react-more"}
        aria-label="Add emoji"
        aria-expanded={pickerOpen}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setPickerOpen((open) => !open)}
      >
        <AddEmojiIcon />
      </button>
      {pickerOpen && moreRef.current ? <EmojiPicker anchor={moreRef.current} onPick={onPick} /> : null}
    </div>
  );
}

function reactionLabel(emoji: string): string {
  const name = emojiName(emoji);
  return name ? emojiLabel(name) : emoji;
}

/** Your reactions under a message. Clicking a chip takes that reaction off. */
export function MessageReactionChips({ messageID }: { messageID: string }) {
  const reactions = useMessageReactions(messageID);
  if (!reactions.length) return null;
  return (
    <div className="bubble-reactions" role="group" aria-label="Reactions">
      {reactions.map((emoji) => (
        <button
          key={emoji}
          type="button"
          className="bubble-reaction"
          aria-pressed
          aria-label={`Remove ${reactionLabel(emoji)} reaction`}
          title={`You reacted ${reactionLabel(emoji)} · Click to remove`}
          onClick={(event) => {
            event.stopPropagation();
            void toggleMessageReaction(messageID, emoji);
          }}
        >
          <span className="bubble-reaction-emoji" aria-hidden>
            {emoji}
          </span>
        </button>
      ))}
    </div>
  );
}
