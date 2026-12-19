import {
  ArrowUpRight,
  Calendar,
  Check,
  ExternalLink,
  Eye,
  FileText,
  Link2,
  MessageSquareQuote,
  Pencil,
  Sparkles,
  Tag,
} from "lucide-react";
import { createContext, useContext, type ReactNode } from "react";
import { MonogramMark, notesVendorLogo, SmartCardBrandMark } from "./brands.tsx";
import { LowConfidenceBar } from "./LowConfidenceBar.tsx";
import type {
  BillSmartCard,
  DriveSmartCard,
  FigmaSmartCard,
  FlightSmartCard,
  GithubSmartCard,
  HotelSmartCard,
  LinearSmartCard,
  MessageSmartCard,
  NewsletterSmartCard,
  NotesSmartCard,
  OrderSmartCard,
  ReceiptSmartCard,
  SmartCardKind,
  TravelSmartCard,
} from "./types.ts";

const ThemeClassContext = createContext<string | undefined>(undefined);

function StatusPill({ className, children }: { className: string; children: string }) {
  return (
    <span className={["sc-pill", className].join(" ")}>
      <span className="sc-pill-dot" aria-hidden />
      {children}
    </span>
  );
}

function Shell({
  kind,
  head,
  body,
  foot,
  className,
}: {
  kind: SmartCardKind;
  head: ReactNode;
  body: ReactNode;
  foot: ReactNode;
  className?: string;
}) {
  const themeClass = useContext(ThemeClassContext);
  return (
    <section className={["sc-card", `sc-kind-${kind}`, themeClass, className].filter(Boolean).join(" ")}>
      <header className="sc-head">{head}</header>
      <div className="sc-body">{body}</div>
      {foot ? <footer className="sc-foot">{foot}</footer> : null}
    </section>
  );
}

function HeadBrand({
  kind,
  title,
  subtitle,
  badge,
  monogram,
}: {
  kind: SmartCardKind;
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  monogram?: string;
}) {
  const hard = kind === "receipt" || kind === "bill" || kind === "travel";
  return (
    <>
      {hard && monogram ? (
        <MonogramMark initials={monogram} className="sc-mono" />
      ) : (
        <SmartCardBrandMark kind={kind} className="sc-logo" />
      )}
      <span className="sc-head-title">{title}</span>
      {subtitle ? <span className="sc-head-sub">{subtitle}</span> : null}
      <span className="sc-head-spacer" />
      {badge}
    </>
  );
}

function BtnGhost({ children, icon }: { children: string; icon?: ReactNode }) {
  return (
    <button type="button" className="sc-btn sc-btn-ghost">
      {icon}
      {children}
    </button>
  );
}

function BtnPrimary({
  children,
  icon,
  tone,
}: {
  children: string;
  icon?: ReactNode;
  tone?: "brand" | "action" | "flight" | "flight-checkin";
}) {
  return (
    <button type="button" className={["sc-btn sc-btn-primary", tone ? `is-${tone}` : ""].filter(Boolean).join(" ")}>
      {icon}
      {children}
    </button>
  );
}

function ExtractedFoot({ onViewOriginal }: { onViewOriginal?: () => void }) {
  return (
  <div className="sc-extracted">
      <Sparkles size={12} strokeWidth={1.75} aria-hidden />
      <button type="button" className="sc-extracted-link" onClick={onViewOriginal}>
        Extracted · View original
      </button>
    </div>
  );
}

function themeClassName(theme?: "light" | "dark"): string | undefined {
  if (theme === "light") return "sc-theme-light";
  if (theme === "dark") return "sc-theme-dark";
  return undefined;
}

function DriveCard({ card }: { card: DriveSmartCard }) {
  const permIcon =
    card.permission === "Can comment" ? (
      <MessageSquareQuote size={16} strokeWidth={1.75} />
    ) : card.permission === "Can view" ? (
      <Eye size={16} strokeWidth={1.75} />
    ) : (
      <Pencil size={16} strokeWidth={1.75} />
    );
  return (
    <Shell
      kind="drive"
      head={<HeadBrand kind="drive" title={card.brandLabel} subtitle={card.eventLabel} />}
      body={
        <>
          <div className="sc-file-row">
            <span className="sc-file-icon">
              <FileText size={16} strokeWidth={1.75} />
            </span>
            <div>
              <h3 className="sc-title">{card.fileName}</h3>
              <p className="sc-meta">{card.fileMeta}</p>
            </div>
          </div>
          <div className="sc-facts">
            <div className="sc-fact">
              <span className="sc-avatar">{card.sharerInitials}</span>
              <strong>{card.sharerName}</strong>
              <span className="sc-muted">{card.shareScope === "shared with you" ? card.shareScope : "shared with you"}</span>
            </div>
            <div className="sc-fact">
              {permIcon}
              <strong>{card.permission}</strong>
              <span className="sc-muted">{card.shareScope}</span>
            </div>
          </div>
          {card.note ? <blockquote className="sc-quote">{card.note}</blockquote> : null}
        </>
      }
      foot={
        <>
          <span className="sc-foot-spacer" />
          <BtnGhost icon={<Link2 size={16} strokeWidth={1.75} />}>Copy link</BtnGhost>
          {card.openUrl ? (
            <a className="sc-btn sc-btn-primary is-brand" href={card.openUrl} target="_blank" rel="noreferrer">
              <ExternalLink size={16} strokeWidth={1.75} />
              Open
            </a>
          ) : (
            <BtnPrimary tone="brand" icon={<ExternalLink size={16} strokeWidth={1.75} />}>
              Open
            </BtnPrimary>
          )}
        </>
      }
    />
  );
}

function GithubCard({ card }: { card: GithubSmartCard }) {
  const merged = card.state === "merged";
  const closed = card.state === "closed";
  const done = merged || closed;
  const pillClass =
    card.statusLabel === "Review requested"
      ? "is-review"
      : card.statusLabel === "Open"
        ? "is-open"
        : card.statusLabel === "Merged"
          ? "is-merged"
          : "is-closed";
  return (
    <Shell
      kind="github"
      className={card.state === "commented" ? "is-tall" : ""}
      head={
        <HeadBrand
          kind="github"
          title="GitHub"
          subtitle="Pull request"
          badge={<StatusPill className={pillClass}>{card.statusLabel}</StatusPill>}
        />
      }
      body={
        <>
          <h3 className="sc-title">
            {card.title} <span className="sc-pr-num">{card.prNumber}</span>
          </h3>
          <p className="sc-mono-line">
            <span>{card.repoPath}</span>
            {card.branchLine ? <span className="sc-muted">{card.branchLine}</span> : null}
          </p>
          {card.actorName ? (
            <div className="sc-actor-row">
              {card.actorInitials ? <span className="sc-avatar is-github">{card.actorInitials}</span> : null}
              <p>
                <strong>{card.actorName}</strong> {card.actionLine}
              </p>
            </div>
          ) : null}
          {card.commentBody ? (
            <div className="sc-comment">
              <div className="sc-comment-head">
                {card.actorInitials ? <span className="sc-avatar is-github">{card.actorInitials}</span> : null}
                <strong>{card.commentAuthor ?? card.actorName}</strong>
                {card.commentTime ? <span className="sc-muted">{card.commentTime}</span> : null}
              </div>
              <p>{card.commentBody}</p>
            </div>
          ) : null}
          {card.fileCount || card.additions || card.deletions ? (
            <p className="sc-diff">
              <FileText size={14} strokeWidth={1.75} />
              {card.fileCount} {card.additions ? <span className="sc-add">{card.additions}</span> : null}{" "}
              {card.deletions ? <span className="sc-del">{card.deletions}</span> : null}
            </p>
          ) : null}
        </>
      }
      foot={
        done ? (
          <>
            <span className="sc-foot-spacer" />
            <BtnGhost icon={<ExternalLink size={16} strokeWidth={1.75} />}>View on GitHub</BtnGhost>
          </>
        ) : (
          <>
            <span className="sc-foot-spacer" />
            <BtnGhost icon={<ExternalLink size={16} strokeWidth={1.75} />}>View</BtnGhost>
            <BtnPrimary tone="action" icon={<Check size={16} strokeWidth={1.75} />}>
              Approve
            </BtnPrimary>
          </>
        )
      }
    />
  );
}

function LinearCard({ card }: { card: LinearSmartCard }) {
  return (
    <Shell
      kind="linear"
      className={card.state === "commented" ? "is-tall" : ""}
      head={
        <HeadBrand
          kind="linear"
          title="Linear"
          subtitle={card.headerKind}
          badge={<span className="sc-pill is-linear">{card.statusPill}</span>}
        />
      }
      body={
        <>
          <p className="sc-issue-id">{card.issueId}</p>
          <h3 className="sc-title">{card.title}</h3>
          {card.state === "status-changed" && card.actorName && card.moveFrom && card.moveTo ? (
            <p className="sc-actor-line">
              {card.actorInitials ? <span className="sc-avatar is-linear">{card.actorInitials}</span> : null}
              <span>
                <strong>{card.actorName}</strong> moved this from <strong>{card.moveFrom}</strong> →{" "}
                <strong>{card.moveTo}</strong>
              </span>
            </p>
          ) : null}
          <dl className="sc-field-grid">
            {card.fields.map((f) => (
              <div key={f.label} className="sc-field">
                <dt>{f.label}</dt>
                <dd>{f.value}</dd>
              </div>
            ))}
          </dl>
          {card.commentBody ? (
            <div className="sc-comment">
              <div className="sc-comment-head">
                {card.actorInitials ? <span className="sc-avatar is-linear">{card.actorInitials}</span> : null}
                <strong>{card.commentAuthor}</strong>
                {card.commentTime ? <span className="sc-muted">{card.commentTime}</span> : null}
              </div>
              <p>{card.commentBody}</p>
            </div>
          ) : null}
        </>
      }
      foot={
        <>
          <span className="sc-foot-spacer" />
          <BtnPrimary tone="brand" icon={<ExternalLink size={16} strokeWidth={1.75} />}>
            Open issue
          </BtnPrimary>
        </>
      }
    />
  );
}

function FigmaCard({ card }: { card: FigmaSmartCard }) {
  const subtitle =
    card.state === "you-replied" ? "You replied" : card.state === "team-invite" ? "Team invite" : "New comment";
  const meta = [card.frameLabel, card.frameName].filter(Boolean).join(" · ");
  const action = card.actionLabel ?? "Open in Figma";
  const showComment = card.state !== "team-invite" && Boolean(card.commentBody) && Boolean(card.actorName);
  return (
    <Shell
      kind="figma"
      head={<HeadBrand kind="figma" title="Figma" subtitle={subtitle} />}
      body={
        <>
          <h3 className="sc-title">{card.fileTitle}</h3>
          {meta ? <p className="sc-meta">{meta}</p> : null}
          {showComment ? (
            <div className="sc-comment">
              <div className="sc-comment-head">
                {card.actorInitials ? <span className="sc-avatar is-figma">{card.actorInitials}</span> : null}
                <strong>{card.actorName}</strong>
                {card.commentTime ? <span className="sc-muted">{card.commentTime}</span> : null}
              </div>
              <p>{card.commentBody}</p>
            </div>
          ) : card.commentBody ? (
            <p className="sc-lede">{card.commentBody}</p>
          ) : null}
        </>
      }
      foot={
        <>
          <span className="sc-foot-spacer" />
          {card.openUrl ? (
            <a className="sc-btn sc-btn-primary is-brand" href={card.openUrl} target="_blank" rel="noreferrer">
              <ExternalLink size={16} strokeWidth={1.75} />
              {action}
            </a>
          ) : (
            <BtnPrimary tone="brand" icon={<ExternalLink size={16} strokeWidth={1.75} />}>
              {action}
            </BtnPrimary>
          )}
        </>
      }
    />
  );
}

function NotesCard({ card }: { card: NotesSmartCard }) {
  const logo = notesVendorLogo(card.source);
  return (
    <Shell
      kind="notes"
      head={
        logo ? (
          <>
            <img className="sc-logo sc-notes-logo" src={logo} alt="" width={18} height={18} draggable={false} />
            <span className="sc-head-title">Meeting notes</span>
            <span className="sc-head-spacer" />
          </>
        ) : (
          <>
            <MonogramMark initials={card.mark} className="sc-mono" />
            <span className="sc-head-title">{card.source}</span>
            <span className="sc-head-sub">Meeting notes</span>
            <span className="sc-head-spacer" />
          </>
        )
      }
      body={
        <>
          <h3 className="sc-title">{card.meeting}</h3>
          {card.when ? <p className="sc-meta">{card.when}</p> : null}
          {card.summary ? <p className="sc-lede">{card.summary}</p> : null}
          {card.openUrl ? (
            <a className="sc-notes-link" href={card.openUrl} target="_blank" rel="noreferrer">
              Open notes
              <ExternalLink size={14} strokeWidth={1.75} />
            </a>
          ) : null}
        </>
      }
      foot={null}
    />
  );
}

function NewsletterCard({ card }: { card: NewsletterSmartCard }) {
  return (
    <Shell
      kind="newsletter"
      head={<HeadBrand kind="newsletter" title={card.publication} subtitle={card.channelLabel} />}
      body={
        <>
          {card.unsubscribedLabel ? <p className="sc-banner">{card.unsubscribedLabel}</p> : null}
          <h3 className="sc-title">{card.headline}</h3>
          {card.preview ? <p className="sc-lede">{card.preview}</p> : null}
          {card.authorName || card.readTime ? (
            <p className="sc-byline">
              {card.authorInitials ? <span className="sc-avatar">{card.authorInitials}</span> : null}
              <span>
                {card.authorName} {card.readTime}
              </span>
            </p>
          ) : null}
        </>
      }
      foot={
        <>
          <span className="sc-foot-spacer" />
          {!card.unsubscribedLabel ? <BtnGhost>Unsubscribe</BtnGhost> : <BtnGhost>· Undo</BtnGhost>}
          <BtnPrimary tone="action" icon={<ArrowUpRight size={16} strokeWidth={1.75} />}>
            Read
          </BtnPrimary>
        </>
      }
    />
  );
}

function OrderCard({ card }: { card: OrderSmartCard }) {
  const active = card.steps.indexOf(
    card.state === "ordered" ? "Ordered" : card.state === "shipped" ? "Shipped" : "Delivered",
  );
  return (
    <Shell
      kind="order"
      head={
        <HeadBrand
          kind="order"
          title={card.retailer}
          subtitle={card.orderId}
          badge={<span className="sc-pill is-order">{card.statusLabel}</span>}
        />
      }
      body={
        <>
          {card.arrival ? <p className="sc-arrival">{card.arrival}</p> : null}
          {card.total || card.itemCount || card.thumbOverflow ? (
            <div className="sc-order-row">
              {card.thumbOverflow ? (
                <div className="sc-thumbs">
                  <span className="sc-thumb-more">{card.thumbOverflow}</span>
                </div>
              ) : null}
              <OrderTotals card={card} />
            </div>
          ) : null}
          <ol className="sc-steps">
            {card.steps.map((step, i) => (
              <li key={step} className={i <= active ? "is-done" : ""}>
                {step}
              </li>
            ))}
          </ol>
        </>
      }
      foot={
        <>
          <span className="sc-foot-spacer" />
          <BtnGhost icon={<ExternalLink size={16} strokeWidth={1.75} />}>{card.primaryAction}</BtnGhost>
          {card.secondaryAction ? (
            <BtnPrimary tone="brand" icon={<ArrowUpRight size={16} strokeWidth={1.75} />}>
              {card.secondaryAction}
            </BtnPrimary>
          ) : null}
        </>
      }
    />
  );
}

function OrderTotals({ card }: { card: OrderSmartCard }) {
  if (!card.total && !card.itemCount) return null;
  return (
    <div className="sc-order-meta">
      {card.total ? <strong>{card.total}</strong> : null}
      {card.itemCount ? <span className="sc-muted">{card.itemCount}</span> : null}
    </div>
  );
}

function FlightCard({ card }: { card: FlightSmartCard }) {
  const checkIn = card.state === "check-in-open";
  const delayed = card.state === "delayed";
  return (
    <Shell
      kind="flight"
      head={
        <HeadBrand
          kind="flight"
          title={card.airline}
          subtitle={card.dateLabel}
          badge={
            <StatusPill className={checkIn ? "is-checkin" : delayed ? "is-delayed" : "is-ontime"}>
              {card.statusLabel}
            </StatusPill>
          }
        />
      }
      body={
        <>
          <div className="sc-route">
            <div>
              <p className="sc-iata">{card.depCode}</p>
              <p className="sc-time">{card.depTime}</p>
              <p className="sc-city">{card.depCity}</p>
            </div>
            <div className="sc-route-mid">
              <span className="sc-route-line" />
              <p className="sc-muted">{card.duration}</p>
            </div>
            <div className="sc-route-end">
              <p className="sc-iata">{card.arrCode}</p>
              <p className="sc-time">{card.arrTime}</p>
              <p className="sc-city">{card.arrCity}</p>
            </div>
          </div>
          <dl className="sc-fact-row">
            {card.facts.map((f) => (
              <div key={f.label}>
                <dt>{f.label}</dt>
                <dd>{f.value}</dd>
              </div>
            ))}
          </dl>
        </>
      }
      foot={
        <>
          {card.secondaryAction ? (
            <BtnGhost icon={<Calendar size={16} strokeWidth={1.75} />}>{card.secondaryAction}</BtnGhost>
          ) : (
            <span className="sc-foot-spacer" />
          )}
          <span className="sc-foot-spacer" />
          <BtnPrimary
            tone={checkIn ? "flight-checkin" : "brand"}
            icon={checkIn ? <Check size={16} strokeWidth={1.75} /> : <ExternalLink size={16} strokeWidth={1.75} />}
          >
            {card.primaryAction}
          </BtnPrimary>
        </>
      }
    />
  );
}

function HotelCard({ card }: { card: HotelSmartCard }) {
  const canceled = card.state === "canceled";
  return (
    <Shell
      kind="hotel"
      className={canceled ? "is-canceled" : ""}
      head={
        <HeadBrand
          kind="hotel"
          title={card.brand}
          subtitle="Reservation"
          badge={<span className={["sc-pill", canceled ? "is-canceled" : "is-confirmed"].join(" ")}>{card.statusLabel}</span>}
        />
      }
      body={
        <>
          <h3 className="sc-title">{card.property}</h3>
          {card.checkIn || card.checkOut || card.nights ? (
            <div className="sc-hotel-grid">
              {card.checkIn ? (
                <div>
                  <p className="sc-label">Check-in</p>
                  <p className="sc-strong">{card.checkIn}</p>
                </div>
              ) : null}
              {card.checkOut ? (
                <div>
                  <p className="sc-label">Check-out</p>
                  <p className="sc-strong">{card.checkOut}</p>
                </div>
              ) : null}
              {card.nights ? (
                <div>
                  <p className="sc-label">Nights</p>
                  <p className="sc-strong">{card.nights}</p>
                </div>
              ) : null}
            </div>
          ) : null}
          {card.confirmation ? (
            <p className="sc-meta">
              Confirmation <span className="sc-mono">{card.confirmation}</span>
            </p>
          ) : null}
        </>
      }
      foot={
        <>
          <span className="sc-foot-spacer" />
          <BtnPrimary tone="brand" icon={<ExternalLink size={16} strokeWidth={1.75} />}>
            View reservation
          </BtnPrimary>
        </>
      }
    />
  );
}

function ReceiptCard({ card, onViewOriginal }: { card: ReceiptSmartCard; onViewOriginal?: () => void }) {
  return (
    <Shell
      kind="receipt"
      head={
        <HeadBrand
          kind="receipt"
          title={card.monogram.name}
          subtitle={card.monogram.typeLabel}
          monogram={card.monogram.initials}
        />
      }
      body={
        <>
          <div className="sc-money-row">
            <p className="sc-amount">{card.amount}</p>
            <div className="sc-due-col">
              <p className="sc-label">{card.paidLabel}</p>
              <p className="sc-strong">{card.when}</p>
            </div>
          </div>
          <ul className="sc-line-items">
            {card.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </>
      }
      foot={
        <>
          <ExtractedFoot onViewOriginal={onViewOriginal} />
          <BtnGhost icon={<Tag size={16} strokeWidth={1.75} />}>Add to Receipts</BtnGhost>
        </>
      }
    />
  );
}

function BillCard({ card, onViewOriginal }: { card: BillSmartCard; onViewOriginal?: () => void }) {
  const overdue = card.state === "overdue";
  const paid = card.state === "paid";
  return (
    <Shell
      kind="bill"
      head={
        <HeadBrand
          kind="bill"
          title={card.monogram.name}
          subtitle={card.monogram.typeLabel}
          monogram={card.monogram.initials}
          badge={<span className={["sc-pill", overdue ? "is-overdue" : paid ? "is-paid" : "is-due"].join(" ")}>{card.dueBadge}</span>}
        />
      }
      body={
        <>
          <div className="sc-money-row">
            <p className="sc-amount">{card.amount}</p>
            <div className="sc-due-col">
              <p className="sc-label">{card.dueLabel}</p>
              <p className={["sc-strong", overdue ? "is-overdue" : ""].filter(Boolean).join(" ")}>{card.dueDate}</p>
            </div>
          </div>
          {card.accountLine ? (
            <p className="sc-fact-line">
              <Tag size={14} strokeWidth={1.75} />
              {card.accountLine}
            </p>
          ) : null}
          {card.periodLine ? (
            <p className="sc-fact-line">
              <Calendar size={14} strokeWidth={1.75} />
              {card.periodLine}
            </p>
          ) : null}
        </>
      }
      foot={
        paid ? (
          <>
            <ExtractedFoot onViewOriginal={onViewOriginal} />
            <BtnGhost icon={<ExternalLink size={16} strokeWidth={1.75} />}>View receipt</BtnGhost>
          </>
        ) : (
          <>
            <ExtractedFoot onViewOriginal={onViewOriginal} />
            <BtnPrimary tone="action" icon={<ArrowUpRight size={16} strokeWidth={1.75} />}>
              {`Pay ${card.amount}`}
            </BtnPrimary>
          </>
        )
      }
    />
  );
}

function TravelCard({ card, onViewOriginal }: { card: TravelSmartCard; onViewOriginal?: () => void }) {
  return (
    <Shell
      kind="travel"
      head={
        <HeadBrand
          kind="travel"
          title={card.monogram.name}
          subtitle={card.monogram.typeLabel}
          monogram={card.monogram.initials}
          badge={<span className="sc-pill is-confirmed">{card.statusLabel}</span>}
        />
      }
      body={
        <>
          <h3 className="sc-title">{card.title}</h3>
          <dl className="sc-field-grid is-travel">
            {card.dateLine ? (
              <div className="sc-field">
                <dt>Date</dt>
                <dd>{card.dateLine}</dd>
              </div>
            ) : null}
            {card.meetLine ? (
              <div className="sc-field">
                <dt>Meet at</dt>
                <dd>{card.meetLine}</dd>
              </div>
            ) : null}
            {card.guestsLine ? (
              <div className="sc-field">
                <dt>Guests</dt>
                <dd>{card.guestsLine}</dd>
              </div>
            ) : null}
          </dl>
          {card.confirmation ? (
            <p className="sc-meta">
              Confirmation <span className="sc-mono">{card.confirmation}</span>
            </p>
          ) : null}
        </>
      }
      foot={
        <>
          <ExtractedFoot onViewOriginal={onViewOriginal} />
          <BtnPrimary tone="action" icon={<ExternalLink size={16} strokeWidth={1.75} />}>
            View booking
          </BtnPrimary>
        </>
      }
    />
  );
}

export function SmartCard({
  card,
  theme,
  onViewOriginal,
  onShowCardFromFallback,
  onDismissFallback,
}: {
  card: MessageSmartCard;
  /** Gallery only: pin card tokens to Figma light or dark, not the app theme. */
  theme?: "light" | "dark";
  onViewOriginal?: () => void;
  onShowCardFromFallback?: () => void;
  onDismissFallback?: () => void;
}) {
  const themeClass = themeClassName(theme);
  if (card.display === "fallback") {
    const title =
      (card.kind === "bill" || card.kind === "receipt" || card.kind === "travel") && "fallbackTitle" in card
        ? (card.fallbackTitle ?? "")
        : "";
    const subtitle =
      card.kind === "bill" || card.kind === "receipt" || card.kind === "travel"
        ? ((card as BillSmartCard).fallbackSubtitle ?? "Not sure enough to show a card, so the original email is below")
        : "Not sure enough to show a card, so the original email is below";
    return (
      <div className={themeClass}>
        <LowConfidenceBar
          title={title}
          subtitle={subtitle}
          onShowCard={onShowCardFromFallback}
          onDismiss={onDismissFallback}
        />
      </div>
    );
  }
  const body = (() => {
    switch (card.kind) {
    case "drive":
      return <DriveCard card={card} />;
    case "github":
      return <GithubCard card={card} />;
    case "linear":
      return <LinearCard card={card} />;
    case "figma":
      return <FigmaCard card={card} />;
    case "newsletter":
      return <NewsletterCard card={card} />;
    case "order":
      return <OrderCard card={card} />;
    case "flight":
      return <FlightCard card={card} />;
    case "hotel":
      return <HotelCard card={card} />;
    case "receipt":
      return <ReceiptCard card={card} onViewOriginal={onViewOriginal} />;
    case "bill":
      return <BillCard card={card} onViewOriginal={onViewOriginal} />;
    case "travel":
      return <TravelCard card={card} onViewOriginal={onViewOriginal} />;
    case "notes":
      return <NotesCard card={card} />;
    default:
      return null;
    }
  })();
  return <ThemeClassContext.Provider value={themeClass}>{body}</ThemeClassContext.Provider>;
}