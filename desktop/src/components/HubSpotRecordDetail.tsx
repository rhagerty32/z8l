import { useState } from "react";
import { CalendarClock, CheckSquare, ChevronRight, NotebookPen, Phone } from "lucide-react";
import { relativeDayLabel } from "../contactPageData";
import type { HubSpotDetailAssociation, HubSpotRecordDetail } from "../desktopApi";

const ACTIVITY_ICON = {
  note: NotebookPen,
  call: Phone,
  meeting: CalendarClock,
  task: CheckSquare,
} as const;

/* HubSpot call titles arrive as "Call · OUTBOUND · COMPLETED · 24 min". */
function activityTitle(title: string): string {
  return title.replace(/[A-Z]{3,}/g, (word) => word[0] + word.slice(1).toLowerCase());
}

const ASSOCIATION_LABEL: Record<HubSpotDetailAssociation["kind"], string> = {
  contact: "Contact",
  company: "Company",
  deal: "Deal",
  ticket: "Ticket",
};

/**
 * Read-only CRM record detail (#140): properties as a quiet meta strip
 * (long values like a deal description run full width underneath),
 * associated records and the notes/calls/meetings/tasks timeline as
 * plain native rows side by side. Email lives below on the HubSpot page.
 */
export function HubSpotRecordDetailSection({
  detail,
  onOpenAssociation,
}: {
  detail: HubSpotRecordDetail;
  onOpenAssociation: (association: HubSpotDetailAssociation) => void;
}) {
  const [openActivityId, setOpenActivityId] = useState<string | null>(null);
  const isLong = (value: string) => value.length > 110 || value.includes("\n");
  const shortProps = detail.properties.filter((prop) => !isLong(prop.value));
  const longProps = detail.properties.filter((prop) => isLong(prop.value));
  const associations = detail.associations;
  const hasColumns = associations.length > 0 || detail.activities.length > 0;
  return (
    <div className="hubspot-record">
      {detail.warnings.map((warning) => (
        <p key={warning} className="hubspot-page-error">
          {warning}
        </p>
      ))}

      {detail.properties.length ? (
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
      ) : null}

      {hasColumns ? (
        <div
          className={
            associations.length && detail.activities.length
              ? "hubspot-record-columns"
              : "hubspot-record-columns is-single"
          }
        >
          {associations.length ? (
            <section aria-label="Associated records">
              <h3 className="hubspot-record-head">
                Associated <span>{associations.length}</span>
              </h3>
              <div className="hubspot-record-rows">
                {associations.map((association) => {
                  const body = (
                    <>
                      <span className="hubspot-record-row-main">
                        <span className="hubspot-record-row-title">{association.name}</span>
                        {association.subtitle ? (
                          <span className="hubspot-record-row-sub">{association.subtitle}</span>
                        ) : null}
                      </span>
                      <span className="hubspot-record-row-kind">
                        {ASSOCIATION_LABEL[association.kind]}
                      </span>
                      {association.kind !== "ticket" ? (
                        <ChevronRight
                          size={13}
                          strokeWidth={2}
                          aria-hidden
                          className="hubspot-record-row-chevron"
                        />
                      ) : null}
                    </>
                  );
                  return association.kind === "ticket" ? (
                    <div
                      key={`${association.kind}:${association.id}`}
                      className="hubspot-record-row is-static"
                    >
                      {body}
                    </div>
                  ) : (
                    <button
                      key={`${association.kind}:${association.id}`}
                      type="button"
                      className="hubspot-record-row"
                      onClick={() => onOpenAssociation(association)}
                    >
                      {body}
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}

          {detail.activities.length ? (
            <section aria-label="Activity">
              <h3 className="hubspot-record-head">
                Activity <span>{detail.activities.length}</span>
              </h3>
              <ul className="hubspot-record-rows">
                {detail.activities.map((activity) => {
                  const Icon = ACTIVITY_ICON[activity.type];
                  const open = openActivityId === activity.id;
                  return (
                    <li key={`${activity.type}:${activity.id}`}>
                      <button
                        type="button"
                        className="hubspot-record-row"
                        aria-expanded={activity.body ? open : undefined}
                        onClick={() =>
                          activity.body && setOpenActivityId(open ? null : activity.id)
                        }
                      >
                        <Icon
                          size={13}
                          strokeWidth={2}
                          aria-hidden
                          className="hubspot-record-row-icon"
                        />
                        <span className="hubspot-record-row-main">
                          <span className="hubspot-record-row-title">{activityTitle(activity.title)}</span>
                          {!open && activity.body ? (
                            <span className="hubspot-record-row-sub">
                              {activity.body.split("\n")[0]}
                            </span>
                          ) : null}
                        </span>
                        {activity.timestamp ? (
                          <span className="hubspot-record-row-when">
                            {relativeDayLabel(new Date(activity.timestamp).toISOString())}
                          </span>
                        ) : null}
                      </button>
                      {open && activity.body ? (
                        <pre className="contact-page-crm-text hubspot-record-activity-body">
                          {activity.body}
                        </pre>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
