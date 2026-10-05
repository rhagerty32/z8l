import { useRef, useState } from "react";
import { useAppPrefs, type AppPrefs } from "../appPrefs";
import { messageTime } from "../format";
import { Icon } from "../icons";
import { applyingProfile, parseProfile } from "../personProfile";
import { bubbleSenderLabel, digestMinCount, quoteMeta, type RunRole, type ThreadQuoteStyle } from "../threadDisplay";
import type { Person } from "../types";
import { Avatar } from "./Avatar";
import { PersonProfilePopover, profileAnchorRect } from "./PersonProfilePopover";

const MAYA: Person = applyingProfile(
  {
    name: "Maya Chen",
    email: "maya@northline.co",
    initials: "MC",
    color: "blue",
  },
  parseProfile("Maya Chen\nDirector, Ops\nmaya@northline.co", "Maya Chen", "maya@northline.co"),
  "Maya Chen\nDirector, Ops\nmaya@northline.co",
);

const YOU: Person = {
  name: "You",
  email: "ryan@z8l.app",
  initials: "Y",
  color: "green",
};

type SampleMsg = {
  id: string;
  from: Person;
  outgoing: boolean;
  time: string;
  body: string;
  quoted?: string;
  signature?: string;
  long?: boolean;
};

const MAYA_RUN: SampleMsg[] = [
  {
    id: "p1",
    from: MAYA,
    outgoing: false,
    time: new Date(Date.now() - 36 * 60_000).toISOString(),
    body: "Can we lock the offsite rooms by Friday? I need a count for the hotel.",
  },
  {
    id: "p2",
    from: MAYA,
    outgoing: false,
    time: new Date(Date.now() - 34 * 60_000).toISOString(),
    body: "Hotel block is 40. If we slip past Friday they release the hold.",
    quoted: "On Mon, Ryan wrote:\n> let's decide next week\n>\n> earlier thread continues…",
    signature: "Maya Chen\nDirector, Ops\nmaya@northline.co",
  },
  {
    id: "p3",
    from: MAYA,
    outgoing: false,
    time: new Date(Date.now() - 30 * 60_000).toISOString(),
    body: "Looping finance on the deposit. No action needed unless the count changes.",
  },
  {
    id: "p4",
    from: MAYA,
    outgoing: false,
    time: new Date(Date.now() - 28 * 60_000).toISOString(),
    body: "Dietary sheet is in the drive. Priya already filled vegan + nut-free.",
  },
  {
    id: "p5",
    from: MAYA,
    outgoing: false,
    time: new Date(Date.now() - 22 * 60_000).toISOString(),
    long: true,
    body: [
      "Here’s the longer note so you can see message length.",
      "Lodge still has the west wing if we confirm today.",
      "Shuttle from the airport is $42 round trip if we book as a group.",
      "I can send invites after you pick Compact vs Comfortable.",
      "Rooms: 12 doubles, 8 queens, 2 accessible.",
      "Breakfast is included Friday only — Saturday is on us.",
      "Let me know if the count moves and I’ll update the hold.",
    ].join("\n"),
  },
];

const REPLY: SampleMsg = {
  id: "p6",
  from: YOU,
  outgoing: true,
  time: new Date(Date.now() - 8 * 60_000).toISOString(),
  body: "Count is locked. Send the invites.",
};

export function ThreadDisplayPreview() {
  const prefs = useAppPrefs();
  return <ThreadPreviewStage prefs={prefs} />;
}

function ThreadPreviewStage({ prefs }: { prefs: AppPrefs }) {
  const minDigest = digestMinCount(prefs.threadRunStyle, prefs.threadAutoDigest);
  const digest = MAYA_RUN.length >= minDigest;
  const [digestOpen, setDigestOpen] = useState(false);

  const runStyle = prefs.threadRunStyle === "digest" && digestOpen ? "spine" : prefs.threadRunStyle;

  return (
    <aside className="thread-settings-preview" aria-label="Thread display preview">
      <header className="thread-settings-preview-head">
        <strong>Preview</strong>
        <span>Q4 offsite · sample</span>
      </header>
      <div
        className="thread-settings-preview-thread"
        data-thread-run={runStyle}
        data-thread-density={prefs.threadDensity}
        data-thread-quote={prefs.threadQuoteStyle}
        data-msg-preview={prefs.messagePreviewLength}
      >
        <div className="date-sep">Today</div>
        {digest && !digestOpen ? (
          <div className="sender-digest">
            <button type="button" className="sender-digest-head" onClick={() => setDigestOpen(true)}>
              <Avatar person={MAYA} size={22} />
              <span className="sender-digest-title">Maya Chen · {MAYA_RUN.length} messages</span>
              <span className="sender-digest-time">
                {messageTime(MAYA_RUN[0]!.time)} – {messageTime(MAYA_RUN.at(-1)!.time)}
              </span>
              <Icon name="chevronRight" size={12} />
            </button>
            <p className="sender-digest-peek">
              {MAYA_RUN.map((msg) => msg.body.split("\n")[0]).slice(0, 3).join(" · ")}
            </p>
          </div>
        ) : null}
        {digest && digestOpen ? (
          <button type="button" className="sender-digest-head" onClick={() => setDigestOpen(false)}>
            <Avatar person={MAYA} size={22} />
            <span className="sender-digest-title">Maya Chen · {MAYA_RUN.length} messages</span>
            <span className="sender-digest-time">expanded</span>
            <Icon name="chevronDown" size={12} />
          </button>
        ) : null}
        {!digest || digestOpen
          ? MAYA_RUN.map((msg, index) => (
              <PreviewBubble
                key={msg.id}
                msg={msg}
                grouped={Boolean(digest && digestOpen) || index > 0}
                runRole={runRole(index, MAYA_RUN.length)}
                runStyle={runStyle === "digest" ? "spine" : runStyle}
                quoteStyle={prefs.threadQuoteStyle}
                compact={prefs.threadDensity === "compact"}
                previewLength={prefs.messagePreviewLength}
              />
            ))
          : null}
        <PreviewBubble
          msg={REPLY}
          grouped={false}
          runRole="solo"
          runStyle={runStyle === "digest" ? "spine" : runStyle}
          quoteStyle={prefs.threadQuoteStyle}
          compact={prefs.threadDensity === "compact"}
          previewLength={prefs.messagePreviewLength}
        />
      </div>
    </aside>
  );
}

function runRole(index: number, count: number): RunRole {
  if (count === 1) return "solo";
  if (index === 0) return "first";
  if (index === count - 1) return "last";
  return "middle";
}

function PreviewBubble({
  msg,
  grouped,
  runRole,
  runStyle,
  quoteStyle,
  compact,
  previewLength,
}: {
  msg: SampleMsg;
  grouped: boolean;
  runRole: RunRole;
  runStyle: AppPrefs["threadRunStyle"];
  quoteStyle: ThreadQuoteStyle;
  compact: boolean;
  previewLength: AppPrefs["messagePreviewLength"];
}) {
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [showingProfile, setShowingProfile] = useState(false);
  const [profileAnchor, setProfileAnchor] = useState<DOMRect | null>(null);
  const [returnFocus, setReturnFocus] = useState<HTMLElement | null>(null);
  const avatarRef = useRef<HTMLDivElement>(null);
  const showName = !grouped;
  const showTime = true;
  const showRail = runStyle === "spine" && (grouped || runRole === "first");
  const showAvatar = !grouped;
  const person = msg.from;
  const clamped = Boolean(msg.long) && previewLength !== "unlimited" && !expanded;
  const openProfile = (event?: { currentTarget: EventTarget | null }) => {
    const rect = profileAnchorRect(avatarRef.current);
    if (!rect) return;
    const from = event?.currentTarget;
    const opener =
      from instanceof HTMLElement && from.matches("button, [role='button']")
        ? from
        : avatarRef.current?.querySelector<HTMLElement>("button.avatar") ?? null;
    setReturnFocus(opener);
    setProfileAnchor(rect);
    setShowingProfile(true);
  };

  return (
    <div
      className={[
        "bubble-row",
        msg.outgoing ? "is-out" : "is-in",
        grouped ? "is-grouped" : "",
        compact ? "is-compact" : "",
        `is-run-${runStyle}`,
        `is-role-${runRole}`,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="bubble-avatar">
        {showAvatar ? (
          <div className="bubble-avatar-face" ref={avatarRef}>
            <Avatar
              person={person}
              size={compact ? 22 : 28}
              onClick={openProfile}
              title={msg.outgoing ? "You" : `Profile · ${person.name}`}
            />
          </div>
        ) : null}
        {showRail ? <div className="bubble-spine" aria-hidden="true" /> : null}
        {showingProfile && profileAnchor ? (
          <PersonProfilePopover
            person={person}
            isSelf={msg.outgoing}
            align={msg.outgoing ? "end" : "start"}
            anchor={profileAnchor}
            returnFocus={returnFocus}
            onClose={() => setShowingProfile(false)}
          />
        ) : null}
      </div>
      <div className="bubble-col">
        {showName || showTime ? (
          <div className="bubble-meta">
            {showName ? (
              <strong className="bubble-name" onClick={openProfile}>
                {bubbleSenderLabel(msg.outgoing, person.name)}
              </strong>
            ) : null}
            {showTime ? <time>{messageTime(msg.time)}</time> : null}
          </div>
        ) : null}
        <div
          className={clamped ? "bubble is-clamped" : "bubble"}
          role={msg.long ? "button" : undefined}
          tabIndex={msg.long ? 0 : undefined}
          onClick={() => {
            if (msg.long) setExpanded((open) => !open);
          }}
          onKeyDown={(e) => {
            if (msg.long && (e.key === "Enter" || e.key === " ")) {
              e.preventDefault();
              setExpanded((open) => !open);
            }
          }}
        >
          <div className="bubble-body is-plain">
            <p style={{ whiteSpace: "pre-wrap" }}>{msg.body}</p>
          </div>
          {clamped ? <div className="bubble-clamp-fade" /> : null}
          {quoteStyle === "none" ? null : (
            <PreviewQuote
              quoted={msg.quoted ?? ""}
              style={quoteStyle}
              quoteOpen={quoteOpen}
              onQuote={() => setQuoteOpen((open) => !open)}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function PreviewQuote({
  quoted,
  style,
  quoteOpen,
  onQuote,
}: {
  quoted: string;
  style: ThreadQuoteStyle;
  quoteOpen: boolean;
  onQuote: () => void;
}) {
  const meta = quoteMeta(quoted);
  if (!quoted) return null;

  if (style === "chips") {
    return (
      <div className="quote-block" onClick={(e) => e.stopPropagation()}>
        <div className="quote-chips">
          <button
            type="button"
            className={quoteOpen ? "quote-chip is-on" : "quote-chip"}
            aria-expanded={quoteOpen}
            onClick={onQuote}
          >
            {quoteOpen ? "Quoted" : `Quoted · ${meta.lines}`}
          </button>
        </div>
        {quoteOpen ? <p className="bubble-quote">{quoted}</p> : null}
      </div>
    );
  }

  if (style === "peek") {
    return (
      <div className="quote-block" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="quote-toggle" onClick={onQuote}>
          <Icon name={quoteOpen ? "chevronDown" : "chevronRight"} size={12} />
          {quoteOpen ? "Hide quote" : `${meta.peek} · ${meta.lines} lines`}
        </button>
        {quoteOpen ? <p className="bubble-quote">{quoted}</p> : null}
      </div>
    );
  }

  return (
    <div className="quote-block" onClick={(e) => e.stopPropagation()}>
      <button type="button" className="quote-toggle" onClick={onQuote}>
        <Icon name={quoteOpen ? "chevronDown" : "chevronRight"} size={12} />
        {quoteOpen ? "Hide quoted text" : "Show quoted text"}
      </button>
      {quoteOpen ? <p className="bubble-quote">{quoted}</p> : null}
    </div>
  );
}
