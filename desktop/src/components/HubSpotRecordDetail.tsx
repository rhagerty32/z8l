import { Fragment, useMemo, useState } from "react";
import {
  CalendarClock,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Copy,
  MapPin,
  NotebookPen,
  Phone,
  Video,
} from "lucide-react";
import type { HubSpotDetailActivity, HubSpotDetailAssociation, HubSpotRecordDetail } from "../desktopApi";
import {
  activityDayLabel,
  groupActivities,
  isUpcomingActivity,
  type ActivityGroup,
} from "../hubspotActivity";
import { JOIN_LABEL } from "../invites/inviteFormat";
import { ProviderMark } from "../invites/ProviderMark";
import { initialsFrom } from "../person";
import { Avatar } from "./Avatar";
import { HubSpotActivityBody } from "./HubSpotActivityBody";

const ACTIVITY_ICON = {
  note: NotebookPen,
  call: Phone,
  meeting: CalendarClock,
  task: CheckSquare,
} as const;

const ASSOCIATION_LABEL: Record<HubSpotDetailAssociation["kind"], string> = {
  contact: "Contact",
  company: "Company",
  deal: "Deal",
  ticket: "Ticket",
};

/**
 * Loading shape for the record detail: the same props grid, long-value
 * block, and two columns the loaded section uses, so record info landing
 * (before or after the emails below it) replaces bars in place instead of
 * pushing the thread around. Heights live in index.css beside the real
 * section's metrics.
 */
export function HubSpotRecordDetailSkeleton({ variant = "overview" }: { variant?: "overview" | "list" }) {
  if (variant === "list") {
    return (
      <div className="hubspot-record hubspot-record-skeleton is-list" role="status" aria-label="Loading HubSpot record">
        <span className="hubspot-skeleton-bar is-head" style={{ width: 92 }} aria-hidden="true" />
        <div className="hubspot-record-rows" aria-hidden="true">
          {[72, 58, 66, 50, 62, 54].map((width, row) => (
            <div key={row} className="hubspot-record-row is-static hubspot-skeleton-row">
              <span className="hubspot-record-row-main">
                <span className="hubspot-skeleton-bar is-value" style={{ width: `${width}%` }} />
                <span className="hubspot-skeleton-bar is-label" style={{ width: `${width - 24}%` }} />
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="hubspot-record hubspot-record-skeleton" role="status" aria-label="Loading HubSpot record">
      <div className="hubspot-record-props" aria-hidden="true">
        {[62, 48, 74, 56, 68, 44, 58, 52].map((width, index) => (
          <div key={index} className="hubspot-record-prop">
            <span className="hubspot-skeleton-bar is-label" style={{ width: `${width - 18}%` }} />
            <span className="hubspot-skeleton-bar is-value" style={{ width: `${width}%` }} />
          </div>
        ))}
      </div>
      <div className="hubspot-record-long" aria-hidden="true">
        <span className="hubspot-skeleton-bar is-label" style={{ width: 72 }} />
        <span className="hubspot-skeleton-bar is-line" style={{ width: "92%" }} />
        <span className="hubspot-skeleton-bar is-line" style={{ width: "84%" }} />
        <span className="hubspot-skeleton-bar is-line" style={{ width: "57%" }} />
      </div>
      <div className="hubspot-record-columns" aria-hidden="true">
        {[3, 2].map((rows, column) => (
          <div key={column}>
            <span className="hubspot-skeleton-bar is-head" style={{ width: column ? 64 : 92 }} />
            <div className="hubspot-record-rows">
              {Array.from({ length: rows }, (_, row) => (
                <div key={row} className="hubspot-record-row is-static hubspot-skeleton-row">
                  <span className="hubspot-record-row-main">
                    <span
                      className="hubspot-skeleton-bar is-value"
                      style={{ width: `${68 - row * 14 - column * 6}%` }}
                    />
                    <span
                      className="hubspot-skeleton-bar is-label"
                      style={{ width: `${46 - row * 8}%` }}
                    />
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}


/** "Today · 11:00 AM–11:30 AM", "Jan 6, 2027 · 11:00 AM–11:45 AM". */
function activityWhen(activity: HubSpotDetailActivity): string {
  if (!activity.timestamp) return "";
  const day = activityDayLabel(activity.timestamp);
  const clock = (ms: number) =>
    new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(ms));
  const range =
    activity.endTimestamp && activity.endTimestamp > activity.timestamp
      ? `${clock(activity.timestamp)}\u2013${clock(activity.endTimestamp)}`
      : clock(activity.timestamp);
  return `${day} \u00b7 ${range}`;
}

function CopyChip({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="hubspot-activity-chip is-copy"
      title={`Copy ${label.toLowerCase()}`}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1400);
        });
      }}
    >
      {copied ? <Check size={11} strokeWidth={2.4} aria-hidden /> : <Copy size={11} strokeWidth={2} aria-hidden />}
      {label} {value}
    </button>
  );
}

/**
 * One activity row, classified: meetings get the provider's mark and brand
 * tone with a Join button, notes/calls/tasks get their own tile and chips.
 * Recurring meetings fold into one row; expanding lists every occurrence.
 * Expansion glides (grid-rows + fade) instead of snapping.
 */
function ActivityRow({ group }: { group: ActivityGroup }) {
  const [open, setOpen] = useState(false);
  const { activity, classified } = group;
  const Icon = ACTIVITY_ICON[activity.type];
  const count = group.occurrences.length;
  const expandable = Boolean(classified.cleanBody) || count > 1 || classified.meetingId || classified.passcode;
  const providerClass = classified.provider ? ` is-${classified.provider}` : "";
  const subtitle = [
    classified.badge === classified.title ? "" : classified.badge,
    group.recurring && count > 1 ? `${count} occurrences` : "",
    // A series with a future leads with its next occurrence, named as such.
    group.upcoming ? `Next ${activityWhen(activity)}` : activityWhen(activity),
    classified.preview && classified.preview !== classified.badge ? classified.preview : "",
  ]
    .filter(Boolean)
    .join(" \u00b7 ");

  return (
    <li className={`hubspot-activity${providerClass}${open ? " is-open" : ""}`}>
      <div className="hubspot-activity-head">
        <button
          type="button"
          className="hubspot-activity-toggle"
          aria-expanded={expandable ? open : undefined}
          onClick={() => expandable && setOpen(!open)}
        >
          <span className="hubspot-activity-tile" aria-hidden>
            {activity.type === "meeting" && classified.provider ? (
              <ProviderMark provider={classified.provider} size={16} />
            ) : activity.type === "meeting" && classified.joinUrl ? (
              <Video size={15} strokeWidth={2} />
            ) : (
              <Icon size={15} strokeWidth={2} />
            )}
          </span>
          <span className="hubspot-record-row-main">
            <span className={`hubspot-record-row-title${classified.done ? " is-done" : ""}`}>
              {classified.title}
            </span>
            {subtitle ? <span className="hubspot-record-row-sub">{subtitle}</span> : null}
          </span>
          {expandable ? (
            <ChevronDown size={14} strokeWidth={2} aria-hidden className="hubspot-activity-chevron" />
          ) : null}
        </button>
        {classified.joinUrl ? (
          <a
            className="hubspot-activity-join"
            href={classified.joinUrl}
            target="_blank"
            rel="noreferrer noopener"
          >
            <Video size={13} strokeWidth={2} aria-hidden />
            {classified.provider ? JOIN_LABEL[classified.provider] : `Join ${classified.providerName}`}
          </a>
        ) : null}
      </div>
      {expandable ? (
        <div className="hubspot-activity-expand" aria-hidden={!open}>
          <div className="hubspot-activity-expand-inner">
            <div className="hubspot-activity-body">
              {classified.chips.length || classified.meetingId || classified.passcode ? (
                <div className="hubspot-activity-chips">
                  {classified.chips.map((chip) => (
                    <span key={chip} className="hubspot-activity-chip">
                      {chip}
                    </span>
                  ))}
                  {classified.meetingId ? <CopyChip label="Meeting ID" value={classified.meetingId} /> : null}
                  {classified.passcode ? <CopyChip label="Passcode" value={classified.passcode} /> : null}
                </div>
              ) : null}
              {activity.location && !/^https?:/i.test(activity.location) ? (
                <p className="hubspot-activity-location">
                  <MapPin size={12} strokeWidth={2} aria-hidden /> {activity.location}
                </p>
              ) : null}
              {classified.cleanBody ? (
                <HubSpotActivityBody body={classified.cleanBody} title={classified.title} />
              ) : null}
              {count > 1 ? (
                <ul className="hubspot-activity-occurrences">
                  {group.occurrences.map(({ activity: occurrence, classified: occ }, index) => {
                    const upcoming = isUpcomingActivity(occurrence);
                    const previous = group.occurrences[index - 1];
                    const showHead =
                      group.upcoming &&
                      (index === 0 || (previous && isUpcomingActivity(previous.activity) !== upcoming));
                    return (
                      <Fragment key={`${occurrence.type}:${occurrence.id}`}>
                        {showHead ? (
                          <li
                            key={`head-${upcoming ? "upcoming" : "past"}`}
                            className="hubspot-activity-occ-head"
                            aria-hidden
                          >
                            {upcoming ? "Upcoming" : "Past"}
                          </li>
                        ) : null}
                        <li>
                          <span>{activityWhen(occurrence)}</span>
                          {occ.chips.map((chip) => (
                            <span key={chip} className="hubspot-activity-chip">
                              {chip}
                            </span>
                          ))}
                          {occ.joinUrl ? (
                            <a href={occ.joinUrl} target="_blank" rel="noreferrer noopener">
                              Join
                            </a>
                          ) : null}
                        </li>
                      </Fragment>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </li>
  );
}

function ActivityList({
  activities,
  limit,
  hideHead,
}: {
  activities: HubSpotDetailActivity[];
  limit?: number;
  hideHead?: boolean;
}) {
  const groups = useMemo(() => groupActivities(activities), [activities]);
  const ordered = [
    ...groups.filter((group) => group.upcoming),
    ...groups.filter((group) => !group.upcoming),
  ];
  const shown = limit ? ordered.slice(0, limit) : ordered;
  const upcoming = shown.filter((group) => group.upcoming);
  const earlier = shown.filter((group) => !group.upcoming);
  const section = (label: string, rows: ActivityGroup[]) =>
    rows.length ? (
      <>
        {upcoming.length && !limit ? (
          <h4 className="hubspot-activity-section-head">{label}</h4>
        ) : null}
        <ul className="hubspot-record-rows hubspot-activity-rows">
          {rows.map((group) => (
            <ActivityRow key={group.key} group={group} />
          ))}
        </ul>
      </>
    ) : null;
  return (
    <section aria-label="Activity">
      {hideHead ? null : (
        <h3 className="hubspot-record-head">
          Activity <span>{activities.length}</span>
          {groups.length < activities.length ? (
            <span className="hubspot-record-head-note">{groups.length} shown</span>
          ) : null}
        </h3>
      )}
      {section("Upcoming", upcoming)}
      {section("Earlier", earlier)}
    </section>
  );
}

export type HubSpotRecordTab = "overview" | "activity" | "email" | "related";

function PropertiesSection({ detail }: { detail: HubSpotRecordDetail }) {
  const isLong = (value: string) => value.length > 110 || value.includes("\n");
  const shortProps = detail.properties.filter((prop) => !isLong(prop.value));
  const longProps = detail.properties.filter((prop) => isLong(prop.value));
  if (!detail.properties.length) return null;
  return (
    <section aria-label="Properties">
      {shortProps.length ? (
        <dl className="hubspot-record-props">
          {shortProps.map((prop) => (
            <div key={prop.label} className="hubspot-record-prop">
              <dt>{prop.label}</dt>
              <dd>{prop.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {longProps.map((prop) => (
        <div key={prop.label} className="hubspot-record-long">
          <span>{prop.label}</span>
          <p>{prop.value}</p>
        </div>
      ))}
    </section>
  );
}

const ASSOCIATION_GROUP: { kind: HubSpotDetailAssociation["kind"]; label: string }[] = [
  { kind: "contact", label: "Contacts" },
  { kind: "company", label: "Companies" },
  { kind: "deal", label: "Deals" },
  { kind: "ticket", label: "Tickets" },
];

function AssociationRow({
  association,
  showKind,
  onOpenAssociation,
}: {
  association: HubSpotDetailAssociation;
  showKind?: boolean;
  onOpenAssociation: (association: HubSpotDetailAssociation) => void;
}) {
  const body = (
    <>
      {association.kind === "company" ? (
        <Avatar
          person={{
            name: association.name,
            email: association.subtitle || association.name,
            initials: initialsFrom(association.name),
            color: "gray",
            // Subtitle is the domain; Avatar fetches its icon like a
            // sender face, initials when the site has none.
            website: association.subtitle || undefined,
          }}
          size={24}
        />
      ) : null}
      <span className="hubspot-record-row-main">
        <span className="hubspot-record-row-title">{association.name}</span>
        {association.subtitle ? (
          <span className="hubspot-record-row-sub">{association.subtitle}</span>
        ) : null}
      </span>
      {showKind ? (
        <span className="hubspot-record-row-kind">{ASSOCIATION_LABEL[association.kind]}</span>
      ) : null}
      {association.kind !== "ticket" ? (
        <ChevronRight size={13} strokeWidth={2} aria-hidden className="hubspot-record-row-chevron" />
      ) : null}
    </>
  );
  return association.kind === "ticket" ? (
    <div className="hubspot-record-row is-static">{body}</div>
  ) : (
    <button type="button" className="hubspot-record-row" onClick={() => onOpenAssociation(association)}>
      {body}
    </button>
  );
}

function RelatedList({
  associations,
  limit,
  grouped,
  onOpenAssociation,
}: {
  associations: HubSpotDetailAssociation[];
  limit?: number;
  grouped?: boolean;
  onOpenAssociation: (association: HubSpotDetailAssociation) => void;
}) {
  if (!grouped) {
    return (
      <div className="hubspot-record-rows">
        {(limit ? associations.slice(0, limit) : associations).map((association) => (
          <AssociationRow
            key={`${association.kind}:${association.id}`}
            association={association}
            showKind
            onOpenAssociation={onOpenAssociation}
          />
        ))}
      </div>
    );
  }
  return (
    <div className="hubspot-related-groups">
      {ASSOCIATION_GROUP.map(({ kind, label }) => {
        const rows = associations.filter((association) => association.kind === kind);
        if (!rows.length) return null;
        return (
          <section key={kind} aria-label={label}>
            <h3 className="hubspot-record-head">
              {label} <span>{rows.length}</span>
            </h3>
            <div className="hubspot-record-rows">
              {rows.map((association) => (
                <AssociationRow
                  key={`${association.kind}:${association.id}`}
                  association={association}
                  onOpenAssociation={onOpenAssociation}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function ViewAll({ label, count, onClick }: { label: string; count: number; onClick: () => void }) {
  return (
    <button type="button" className="hubspot-record-view-all" onClick={onClick}>
      View all {count} {label}
      <ChevronRight size={13} strokeWidth={2} aria-hidden />
    </button>
  );
}

export type HubSpotEmailSummary =
  | { state: "loading" }
  | { state: "empty" }
  | { state: "ready"; threadCount: number; messageCount: number; latestSubject: string };

/**
 * Overview tab: properties summary up top, then contained previews —
 * latest email, next/recent activity, top related records — each jumping
 * to its full tab, so a 50-activity / 30-association record opens calm.
 */
export function HubSpotRecordOverview({
  detail,
  emailSummary,
  onOpenAssociation,
  onShowTab,
}: {
  detail: HubSpotRecordDetail;
  emailSummary: HubSpotEmailSummary;
  onOpenAssociation: (association: HubSpotDetailAssociation) => void;
  onShowTab: (tab: HubSpotRecordTab) => void;
}) {
  const hasActivity = detail.activities.length > 0;
  const hasRelated = detail.associations.length > 0;
  return (
    <div className="hubspot-record">
      <PropertiesSection detail={detail} />
      {emailSummary.state !== "empty" ? (
        <button
          type="button"
          className="hubspot-record-email-summary"
          onClick={() => onShowTab("email")}
        >
          <span className="hubspot-record-row-main">
            <span className="hubspot-record-row-title">
              {emailSummary.state === "loading" ? "Email" : emailSummary.latestSubject}
            </span>
            <span className="hubspot-record-row-sub">
              {emailSummary.state === "loading"
                ? "Loading email\u2026"
                : `${emailSummary.threadCount} thread${emailSummary.threadCount === 1 ? "" : "s"} \u00b7 ${emailSummary.messageCount} message${emailSummary.messageCount === 1 ? "" : "s"}`}
            </span>
          </span>
          <span className="hubspot-record-row-kind">Email</span>
          <ChevronRight size={13} strokeWidth={2} aria-hidden className="hubspot-record-row-chevron" />
        </button>
      ) : null}
      {hasActivity || hasRelated ? (
        <div
          className={
            hasActivity && hasRelated
              ? "hubspot-record-columns"
              : "hubspot-record-columns is-single"
          }
        >
          {hasActivity ? (
            <section aria-label="Recent activity">
              <h3 className="hubspot-record-head">
                Activity <span>{detail.activities.length}</span>
              </h3>
              <ActivityList activities={detail.activities} limit={4} hideHead />
              {detail.activities.length > 4 ? (
                <ViewAll
                  label="activities"
                  count={detail.activities.length}
                  onClick={() => onShowTab("activity")}
                />
              ) : null}
            </section>
          ) : null}
          {hasRelated ? (
            <section aria-label="Related records">
              <h3 className="hubspot-record-head">
                Related <span>{detail.associations.length}</span>
              </h3>
              <RelatedList
                associations={detail.associations}
                limit={6}
                onOpenAssociation={onOpenAssociation}
              />
              {detail.associations.length > 6 ? (
                <ViewAll
                  label="related"
                  count={detail.associations.length}
                  onClick={() => onShowTab("related")}
                />
              ) : null}
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function HubSpotRecordActivity({ detail }: { detail: HubSpotRecordDetail }) {
  return (
    <div className="hubspot-record">
      {detail.activities.length ? (
        <ActivityList activities={detail.activities} />
      ) : (
        <p className="hubspot-page-empty">No HubSpot activity on this record yet.</p>
      )}
    </div>
  );
}

export function HubSpotRecordRelated({
  detail,
  onOpenAssociation,
}: {
  detail: HubSpotRecordDetail;
  onOpenAssociation: (association: HubSpotDetailAssociation) => void;
}) {
  return (
    <div className="hubspot-record">
      {detail.associations.length ? (
        <RelatedList associations={detail.associations} grouped onOpenAssociation={onOpenAssociation} />
      ) : (
        <p className="hubspot-page-empty">No related HubSpot records yet.</p>
      )}
    </div>
  );
}
