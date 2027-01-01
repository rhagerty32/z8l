import { useState } from "react";
import { CalendarClock, CheckSquare, NotebookPen, Phone } from "lucide-react";
import { relativeDayLabel } from "../contactPageData";
import type { HubSpotDetailAssociation, HubSpotRecordDetail } from "../desktopApi";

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
 * Read-only CRM record detail (#140): curated properties, associated
 * records, and the notes/calls/meetings/tasks timeline. Email lives in
 * the thread list below this section on the HubSpot page.
 */
export function HubSpotRecordDetailSection({
  detail,
  onOpenAssociation,
}: {
  detail: HubSpotRecordDetail;
  onOpenAssociation: (association: HubSpotDetailAssociation) => void;
}) {
  const [openActivityId, setOpenActivityId] = useState<string | null>(null);
  const associations = detail.associations;
  return (
    <div className="hubspot-record">
      {detail.warnings.map((warning) => (
        <p key={warning} className="hubspot-page-error">
          {warning}
        </p>
      ))}

      {detail.properties.length ? (
        <section className="hubspot-record-section" aria-label="Properties">
          <span className="person-popover-kicker">Properties</span>
          <dl className="hubspot-record-props">
            {detail.properties.map((prop) => (
              <div key={prop.label} className="hubspot-record-prop">
                <dt>{prop.label}</dt>
                <dd>{prop.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      {associations.length ? (
        <section className="hubspot-record-section" aria-label="Associated records">
          <span className="person-popover-kicker">Associated</span>
          <div className="hubspot-record-associations">
            {associations.map((association) =>
              association.kind === "ticket" ? (
                <div key={`${association.kind}:${association.id}`} className="hubspot-record-assoc is-static">
                  <span className="hubspot-page-row-main">
                    <span className="hubspot-page-row-title">{association.name}</span>
                    {association.subtitle ? (
                      <span className="hubspot-page-row-sub">{association.subtitle}</span>
                    ) : null}
                  </span>
                  <span className="contact-page-link-badge is-hubspot">{ASSOCIATION_LABEL[association.kind]}</span>
                </div>
              ) : (
                <button
                  key={`${association.kind}:${association.id}`}
                  type="button"
                  className="hubspot-record-assoc"
                  onClick={() => onOpenAssociation(association)}
                >
                  <span className="hubspot-page-row-main">
                    <span className="hubspot-page-row-title">{association.name}</span>
                    {association.subtitle ? (
                      <span className="hubspot-page-row-sub">{association.subtitle}</span>
                    ) : null}
                  </span>
                  <span className="contact-page-link-badge is-hubspot">{ASSOCIATION_LABEL[association.kind]}</span>
                </button>
              ),
            )}
          </div>
        </section>
      ) : null}

      <section className="hubspot-record-section" aria-label="Activity">
        <span className="person-popover-kicker">Activity</span>
        {!detail.activities.length ? (
          <p className="hubspot-page-empty">No notes, calls, meetings, or tasks on this record.</p>
        ) : (
          <ul className="hubspot-record-activities">
            {detail.activities.map((activity) => {
              const Icon = ACTIVITY_ICON[activity.type];
              const open = openActivityId === activity.id;
              return (
                <li key={`${activity.type}:${activity.id}`} className="hubspot-record-activity">
                  <button
                    type="button"
                    className="hubspot-record-activity-head"
                    aria-expanded={activity.body ? open : undefined}
                    onClick={() => activity.body && setOpenActivityId(open ? null : activity.id)}
                  >
                    <Icon size={14} strokeWidth={2} aria-hidden className="hubspot-record-activity-icon" />
                    <span className="hubspot-page-row-main">
                      <span className="hubspot-page-row-title">{activity.title}</span>
                      {!open && activity.body ? (
                        <span className="hubspot-page-row-sub">{activity.body.split("\n")[0]}</span>
                      ) : null}
                    </span>
                    {activity.timestamp ? (
                      <span className="hubspot-record-activity-when">
                        {relativeDayLabel(new Date(activity.timestamp).toISOString())}
                      </span>
                    ) : null}
                  </button>
                  {open && activity.body ? (
                    <pre className="contact-page-crm-text hubspot-record-activity-body">{activity.body}</pre>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
