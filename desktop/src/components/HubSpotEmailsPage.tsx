import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Bookmark, BookmarkCheck, ExternalLink, Link2, RefreshCw, Search, X } from "lucide-react";
import hubspotIcon from "../assets/hubspot.webp";
import {
  hubSpotFallbackUrl,
  hubSpotRecordUrl,
  normalizeHubSpotUiDomainInput,
  resolveHubSpotAccount,
} from "../../electron/hubspotLinks";
import { useAppPrefs } from "../appPrefs";
import { relativeListTime } from "../format";
import { Icon } from "../icons";
import { initialsFrom } from "../person";
import { hoverClusterReplacesTime, layoutRowGeometry } from "../threadRowLayout";
import {
  desktopAPI,
  type CrmEmail,
  type HubSpotDetailAssociation,
  type HubSpotRecord,
  type HubSpotRecordDetail,
} from "../desktopApi";
import { filterHubSpotPreview, refreshHubSpotApi, useHubSpot } from "../hubspotStore";
import {
  applyTrackedRefresh,
  loadTrackedThreads,
  onHubSpotTrackedChanged,
  saveTrackedThreads,
  sortTrackedThreads,
  trackThread,
  trackedKey,
  untrackThread,
  type HubSpotTrackedKind,
  type HubSpotTrackedThread,
} from "../hubspotTracked";
import {
  cleanSubject,
  extractAddress,
  groupCrmEmailThreads,
  type CrmEmailThread,
} from "../hubspotThreads";
import { eventMatchesShortcut } from "../shortcuts";
import { actions } from "../store";
import { isUiPreviewEnv } from "../uiPreview";
import { Avatar } from "./Avatar";
import { ContextMenu, MenuDivider, MenuItem } from "./ContextMenu";
import { CrmThreadList, CrmThreadPeople } from "./CrmThreads";
import {
  HubSpotRecordActivity,
  HubSpotRecordDetailSkeleton,
  HubSpotRecordOverview,
  HubSpotRecordRelated,
  type HubSpotEmailSummary,
  type HubSpotRecordTab,
} from "./HubSpotRecordDetail";
import { PanelResizeHandle } from "./PanelResizeHandle";
import { ThreadRowBody } from "./ThreadRowBody";

type Selection = {
  kind: HubSpotTrackedKind;
  id: string;
  title: string;
  subtitle: string;
  meta?: string;
  detail?: string;
};

const KIND_LABEL: Record<HubSpotTrackedKind, string> = {
  contact: "Contact",
  company: "Company",
  deal: "Deal",
  email: "Email",
};

/** A record whose HubSpot name is missing arrives titled by raw id;
 *  its subtitle (domain / email) is the human name. */
function displayRecordName(name: string, subtitle: string): string {
  if (/^\d+$/.test(name.trim()) && subtitle.trim() && !/^\d+$/.test(subtitle.trim())) {
    return subtitle.trim();
  }
  return name;
}

/** Subtitle with the duplicates removed: never the title again, never a raw id. */
function displaySubtitle(title: string, subtitle: string): string {
  const clean = subtitle.trim();
  if (!clean || clean === title.trim() || /^\d+$/.test(clean)) return "";
  return clean;
}

/**
 * A company's own site, for its domain icon (the same favicon/logo a
 * sender avatar shows). The subtitle is the domain; meta's first segment
 * is the fallback for pins saved before subtitles carried it. Anything
 * that is not a bare domain or URL yields nothing, so the row keeps its
 * initials instead of fetching a nonsense host.
 */
function companyWebsite(
  kind: HubSpotTrackedKind,
  subtitle: string,
  meta?: string,
): string | undefined {
  if (kind !== "company") return undefined;
  const candidates = [subtitle.trim(), (meta ?? "").split(" \u00b7 ")[0]?.trim() ?? ""];
  for (const candidate of candidates) {
    if (/^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+([/?#]\S*)?$/i.test(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

const SEARCH_TABS: { kind: HubSpotTrackedKind; label: string }[] = [
  { kind: "deal", label: "Deals" },
  { kind: "contact", label: "Contacts" },
  { kind: "company", label: "Companies" },
  { kind: "email", label: "Emails" },
];

/* Record detail organization: Overview is the calm summary (properties +
   contained previews); the mega lists live in their own tabs. */
const RECORD_TABS: { kind: HubSpotRecordTab; label: string }[] = [
  { kind: "overview", label: "Overview" },
  { kind: "activity", label: "Activity" },
  { kind: "email", label: "Email" },
  { kind: "related", label: "Related" },
];

/* UI-preview fixtures so the page can be screenshotted without a token.
   One RFQ-style chain (with duplicate engagements HubSpot commonly logs:
   the same Message-ID twice and a BCC/sync copy seconds later) plus a
   second, unrelated thread on the same deal. */
const PREVIEW_RFQ =
  "Request for Quote: Parking Access and Contract System Replacement (11593.2449730.BW-20270103) K Minnesota";
const PREVIEW_EMAILS: CrmEmail[] = [
  {
    source: "hubspot",
    id: "pe6",
    subject: `Re: ${PREVIEW_RFQ}`,
    text: [
      "Thanks for the revised quote. Our evaluation committee meets Thursday — can you hold pricing through the end of the month?",
      "",
      "Thanks,",
      "Dana Whitfield",
      "Procurement, University of Minnesota",
      "buyer@umn.edu",
      "",
      "On Tue, Dec 30, 2026 at 9:01 AM Ryan Hagerty <ryan@spotparking.com> wrote:",
      "> Dana — revised quote attached with the contract-system replacement phased over two summers, so no lot is ever fully offline.",
    ].join("\n"),
    html: "",
    direction: "inbound",
    from: "buyer@umn.edu",
    fromName: "Dana Whitfield",
    to: ["ryan@spotparking.com", "trystan@spotparking.com"],
    cc: ["info@eastlanebay.com"],
    timestamp: Date.now() - 3_600_000,
    redacted: false,
    attachmentCount: 1,
    attachments: [
      {
        id: "9001",
        filename: "umn-logo.png",
        byteCount: 18432,
        extension: "png",
        mimeType: "image/png",
        fileType: "IMG",
        width: 420,
        height: 120,
      },
    ],
    messageId: "<pe6@umn.edu>",
    inReplyTo: "<pe5@spotparking.com>",
  },
  {
    source: "hubspot",
    id: "pe5",
    subject: `Re: ${PREVIEW_RFQ}`,
    text: [
      "Dana — revised quote attached with the contract-system replacement phased over two summers, so no lot is ever fully offline.",
      "",
      "Best,",
      "Ryan Hagerty",
      "Spot Parking",
      "ryan@spotparking.com",
    ].join("\n"),
    html: "",
    direction: "outbound",
    from: "ryan@spotparking.com",
    fromName: "Ryan Hagerty",
    to: ["buyer@umn.edu"],
    cc: ["trystan@spotparking.com", "info@eastlanebay.com"],
    timestamp: Date.now() - 86_400_000,
    redacted: false,
    attachmentCount: 1,
    attachments: [
      {
        id: "9002",
        filename: "Spot_Parking_Minnesota_PARCS_Official_Quote.pdf",
        byteCount: 547136,
        extension: "pdf",
        mimeType: "application/pdf",
        fileType: "DOCUMENT",
      },
    ],
    messageId: "<pe5@spotparking.com>",
    inReplyTo: "<pe4@umn.edu>",
  },
  {
    // BCC/sync duplicate of pe5: same body, 40 seconds later, no Message-ID.
    source: "hubspot",
    id: "pe5-dup",
    subject: `Re: ${PREVIEW_RFQ}`,
    text: "Dana — revised quote attached with the contract-system replacement phased over two summers, so no lot is ever fully offline.",
    html: "",
    direction: "outbound",
    from: "ryan@spotparking.com",
    to: ["buyer@umn.edu"],
    cc: ["trystan@spotparking.com"],
    timestamp: Date.now() - 86_400_000 + 40_000,
    redacted: false,
    attachmentCount: 0,
  },
  {
    source: "hubspot",
    id: "pe4",
    subject: `Re: ${PREVIEW_RFQ}`,
    fromName: "Dana Whitfield",
    text: "Could you phase the replacement so the contract lots stay open during move-in?",
    html: "",
    direction: "inbound",
    from: "buyer@umn.edu",
    to: ["trystan@spotparking.com", "ryan@spotparking.com"],
    cc: [],
    timestamp: Date.now() - 2 * 86_400_000,
    redacted: false,
    attachmentCount: 0,
    messageId: "<pe4@umn.edu>",
  },
  {
    source: "hubspot",
    id: "pe3",
    subject: `Re: ${PREVIEW_RFQ}`,
    text: [
      "Sharing our response to the RFQ — access hardware, contract system, and install timeline are all in the attached packet.",
      "",
      "Best,",
      "Trystan Henry",
      "Spot Parking",
      "trystan@spotparking.com",
      "",
      "On Fri, Dec 25, 2026 at 8:14 AM Eastlane Bay <info@eastlanebay.com> wrote:",
      "> The University is requesting quotes for parking access and contract system replacement. Full scope and submission details are attached.",
    ].join("\n"),
    html: "",
    direction: "outbound",
    from: "trystan@spotparking.com",
    fromName: "Trystan Henry",
    to: ["info@eastlanebay.com", "buyer@umn.edu"],
    cc: ["ryan@spotparking.com"],
    timestamp: Date.now() - 4 * 86_400_000,
    redacted: false,
    attachmentCount: 2,
    attachments: [
      {
        id: "9003",
        filename: "PARCS Pricing Document.xlsx",
        byteCount: 233406,
        extension: "xlsx",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        fileType: "DOCUMENT",
      },
      {
        id: "9004",
        filename: "PARCS Master Summary Document.docx",
        byteCount: 1821202,
        extension: "docx",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        fileType: "DOCUMENT",
      },
    ],
    messageId: "<pe3@spotparking.com>",
  },
  {
    // Same Message-ID as pe3, logged again by mailbox sync.
    source: "hubspot",
    id: "pe3-dup",
    subject: `Re: ${PREVIEW_RFQ}`,
    text: "Sharing our response to the RFQ — access hardware, contract system, and install timeline are all in the attached packet.",
    html: "",
    direction: "outbound",
    from: "trystan@spotparking.com",
    to: ["info@eastlanebay.com"],
    cc: [],
    timestamp: Date.now() - 4 * 86_400_000,
    redacted: false,
    attachmentCount: 0,
    messageId: "<pe3@spotparking.com>",
  },
  {
    source: "hubspot",
    id: "pe2",
    subject: PREVIEW_RFQ,
    text: "The University is requesting quotes for parking access and contract system replacement. Full scope and submission details are attached.",
    html: "",
    direction: "inbound",
    from: "info@eastlanebay.com",
    to: ["trystan@spotparking.com"],
    cc: [],
    timestamp: Date.now() - 7 * 86_400_000,
    redacted: false,
    attachmentCount: 2,
    attachments: [
      {
        id: "9005",
        filename: "Vendor Q&A Consolidated (PARCS).xlsx",
        byteCount: 90256,
        extension: "xlsx",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        fileType: "DOCUMENT",
      },
      {
        id: "9006",
        filename: "image001.png",
        byteCount: 9216,
        extension: "png",
        mimeType: "image/png",
        fileType: "IMG",
        width: 180,
        height: 60,
      },
    ],
    messageId: "<pe2@eastlanebay.com>",
  },
  {
    source: "hubspot",
    id: "pe1",
    subject: "Q3 offsite — parking counts",
    text: "Maya — attached are the counts from the pilot lots. Happy to walk through them this week.",
    html: "",
    direction: "outbound",
    from: "ryan@spotparking.com",
    fromName: "Ryan Hagerty",
    to: ["maya@northline.co"],
    cc: [],
    timestamp: Date.now() - 9 * 86_400_000,
    redacted: false,
    attachmentCount: 0,
  },
];

const PREVIEW_NEXT_MEETING = Date.now() + 5 * 86_400_000;

const PREVIEW_DETAIL: HubSpotRecordDetail = {
  kind: "deal",
  id: "3",
  title: "University of Minnesota",
  subtitle: "Negotiation · $184,000",
  properties: [
    { label: "Amount", value: "$184,000" },
    { label: "Stage", value: "Negotiation" },
    { label: "Pipeline", value: "Sales Pipeline" },
    { label: "Close probability", value: "70%" },
    { label: "Close date", value: "Jan 30, 2027" },
    { label: "Owner", value: "Trystan Henry" },
    { label: "Last contacted", value: "Jan 1, 2027" },
    { label: "Created", value: "Dec 12, 2026" },
    {
      label: "Description",
      value:
        "Public RFP for parking access and contract system replacement across ~20,000 spaces and 17,000 access-controlled stalls in 36 facilities; 155 active lanes, 155 LPR cameras, 78 exit kiosks. Incumbent is Hub Technology; the quote came via broker Eastlane Bay, with Spot as their subcontractor.",
    },
  ],
  associations: [
    { kind: "contact", id: "4", name: "Jordan Lee", subtitle: "Ops Manager · jordan@northline.co" },
    { kind: "company", id: "5", name: "Northline", subtitle: "northline.co" },
    { kind: "ticket", id: "6", name: "Pilot lot signage", subtitle: "Waiting on contact" },
  ],
  activities: [
    {
      // Future occurrences of the same series (plus an exact duplicate
      // engagement) — these must read with their real dates under
      // Upcoming, never as "Today", and the duplicate folds away.
      id: "m5",
      type: "meeting",
      timestamp: Date.now() + 12 * 86_400_000,
      endTimestamp: Date.now() + 12 * 86_400_000 + 2_700_000,
      title: "Spot Parking x RevPass | Weekly Checkin",
      body: "Bring the LPR counts for the pilot lots.\n________________________________________________________________________________\nMicrosoft Teams meeting\nJoin: https://teams.microsoft.com/meet/272254479570904?p=EzXzgEsyPC3vWKICaC\nMeeting ID: 272 254 479 570 904\nPasscode: xQ9k7pJ3\n________________________________________\nNeed help? | System reference\nFor organizers: Meeting options\n________________________________________________________________________________",
    },
    {
      id: "m4",
      type: "meeting",
      timestamp: PREVIEW_NEXT_MEETING,
      endTimestamp: PREVIEW_NEXT_MEETING + 2_700_000,
      title: "Spot Parking x RevPass | Weekly Checkin",
      body: "Bring the LPR counts for the pilot lots.\n________________________________________________________________________________\nMicrosoft Teams meeting\nJoin: https://teams.microsoft.com/meet/272254479570904?p=EzXzgEsyPC3vWKICaC\nMeeting ID: 272 254 479 570 904\nPasscode: xQ9k7pJ3\n________________________________________\nNeed help? | System reference\nFor organizers: Meeting options\n________________________________________________________________________________",
    },
    {
      id: "m4-dupe",
      type: "meeting",
      timestamp: PREVIEW_NEXT_MEETING,
      endTimestamp: PREVIEW_NEXT_MEETING + 2_700_000,
      title: "Spot Parking x RevPass | Weekly Checkin",
      body: "Bring the LPR counts for the pilot lots.\n________________________________________________________________________________\nMicrosoft Teams meeting\nJoin: https://teams.microsoft.com/meet/272254479570904?p=EzXzgEsyPC3vWKICaC\nMeeting ID: 272 254 479 570 904\nPasscode: xQ9k7pJ3\n________________________________________\nNeed help? | System reference\nFor organizers: Meeting options\n________________________________________________________________________________",
    },
    {
      id: "m3",
      type: "meeting",
      timestamp: Date.now() - 3_600_000,
      endTimestamp: Date.now() - 1_800_000,
      title: "Spot Parking x RevPass | Weekly Checkin",
      body: "Bring the LPR counts for the pilot lots.\n________________________________________________________________________________\nMicrosoft Teams meeting\nJoin: https://teams.microsoft.com/meet/272254479570904?p=EzXzgEsyPC3vWKICaC\nMeeting ID: 272 254 479 570 904\nPasscode: xQ9k7pJ3\n________________________________________\nNeed help? | System reference\nFor organizers: Meeting options\n________________________________________________________________________________",
      outcome: "COMPLETED",
    },
    {
      id: "m2",
      type: "meeting",
      timestamp: Date.now() - 7 * 86_400_000,
      endTimestamp: Date.now() - 7 * 86_400_000 + 1_800_000,
      title: "Spot Parking x RevPass | Weekly Checkin",
      body: "________________________________________________________________________________\nMicrosoft Teams meeting\nJoin: https://teams.microsoft.com/meet/272254479570904?p=EzXzgEsyPC3vWKICaC\nMeeting ID: 272 254 479 570 904\nPasscode: xQ9k7pJ3\n________________________________________\nNeed help? | System reference\nFor organizers: Meeting options\n________________________________________________________________________________",
      outcome: "COMPLETED",
    },
    {
      id: "m1",
      type: "meeting",
      timestamp: Date.now() - 14 * 86_400_000,
      endTimestamp: Date.now() - 14 * 86_400_000 + 1_800_000,
      title: "Spot Parking x RevPass | Weekly Checkin",
      body: "________________________________________________________________________________\nMicrosoft Teams meeting\nJoin: https://teams.microsoft.com/meet/272254479570904?p=EzXzgEsyPC3vWKICaC\nMeeting ID: 272 254 479 570 904\nPasscode: xQ9k7pJ3\n________________________________________\nNeed help? | System reference\nFor organizers: Meeting options\n________________________________________________________________________________",
      outcome: "NO_SHOW",
    },
    {
      id: "z1",
      type: "meeting",
      timestamp: Date.now() - 2 * 86_400_000,
      endTimestamp: Date.now() - 2 * 86_400_000 + 2_700_000,
      title: "Minnesota PARCS demo",
      body: "Join Zoom Meeting\nhttps://us02web.zoom.us/j/123456789?pwd=abc\nMeeting ID: 123 456 789\nPasscode: 424242\nAgenda: pricing walkthrough and lane counts.",
    },
    {
      id: "a2",
      type: "call",
      timestamp: Date.now() - 7_200_000,
      title: "Call \u00b7 OUTBOUND \u00b7 COMPLETED \u00b7 24 min",
      body: "Walked through pilot counts. Jordan wants the updated quote before Friday and a signage timeline.",
      meta: "OUTBOUND \u00b7 COMPLETED \u00b7 24 min",
    },
    {
      id: "a3",
      type: "note",
      timestamp: Date.now() - 90_000_000,
      title: "Note",
      body: [
        "Prep: Spot Parking x RevPass | Weekly Checkin (Wed Dec 30, 2026, 11:00 AM MT, Teams)",
        "Attendees (invited): Carly Houman, Ashley Foggett, Lorenzo Melone (EPGS); Ryan Hagerty, Cooper Young (Spot).",
        "",
        "Done since Dec 23",
        "Tradewinds: the \u201cParking - 2027\u201d issue Carly called about Dec 28 was guests marking a vehicle a rental through 2027; fix pushed to production (Ryan, Dec 28).",
        "EPGS sent its EIN for the RevPASS PRO SMS registration (Jeff Gatt, Dec 26).",
        "",
        "Spot owes",
        "- Receipts show fees while partner portal reports exclude them (SPOT-3117, triage)",
        "- Interim portal config so guest receipts match card charges (SPOT-3039, Dean, Todo)",
        "- Support system cleanup over the break (Ryan, from Dec 23 call)",
        "",
        "Ask EPGS",
        "Carly: support-system wishlist and pipeline review from the break; is Hotel Alba now billing at the end of the period?",
        "Ashley: are payouts balancing?",
      ].join("\n"),
    },
    {
      // Grok Bot / API note: real Markdown, rendered formatted.
      id: "a5",
      type: "note",
      timestamp: Date.now() - 80_000_000,
      title: "Note",
      body: [
        "**Spot Parking x RevPass | Weekly Checkin** (Evolution Parking & Guest Services)",
        "Date: Wed Dec 30, 2026, 11:00\u201311:45 AM MT (Microsoft Teams)",
        "Attendees heard on the recording: Ryan Hagerty (Spot Parking); Ashley Foggett, Carly Houman, Lorenzo Melone (EPGS).",
        "Source: HubSpot call recording/transcript (no [Read.ai](https://read.ai) summary).",
        "",
        "**Summary**",
        "",
        "- Embassy Suites Buckhead Atlanta: EPGS says the contract was **executed today** and Jack Kane wants go-live in about 21 business days. Ashley flagged that as very tight, since bank funding needs 5\u20137 business days after serials and invoice.",
        "- Ryan approved the Buckhead quote numbers, adding intercom fees, but said final scope depends on the intake form and a site walk.",
        "- Hotel Alba Tampa: cameras have been up since before Christmas, and solar panels are finishing today. Next comes ROI/enforcement setup.",
        "",
        "## Next steps",
        "1. Send the firm quote for the full scope",
        "2. Book the site walk with `SPOT-3117` attached",
      ].join("\n"),
    },
    {
      id: "a4",
      type: "task",
      timestamp: Date.now() - 100_000_000,
      title: "Send the firm quote",
      body: "One recommended option, all-in for the full scope.",
      meta: "EMAIL \u00b7 NOT_STARTED",
    },
    {
      id: "a1",
      type: "note",
      timestamp: Date.now() - 172_800_000,
      title: "Note",
      body: "Budget approved for two pilot lots. Expansion depends on Q1 utilization.",
    },
  ],
  warnings: [],
};

const PREVIEW_CONTACT_DETAIL: HubSpotRecordDetail = {
  kind: "contact",
  id: "31",
  title: "info@eastlanebay.com",
  subtitle: "",
  properties: [
    { label: "Lifecycle stage", value: "Opportunity" },
    { label: "Owner", value: "Michael Baggott" },
    { label: "Last contacted", value: "Jan 1, 2027" },
    { label: "Created", value: "Dec 31, 2026" },
    { label: "Last modified", value: "Jan 1, 2027" },
  ],
  associations: [
    { kind: "company", id: "384051122927", name: "eastlanebay.com", subtitle: "" },
    {
      kind: "deal",
      id: "4163500784",
      name: "University of Minnesota Twin Cities – PARCS Replacement (RFP 11593.2449730.BW, via Eastlane Bay)",
      subtitle: "$1,185,531",
    },
  ],
  activities: [],
  warnings: [],
};

/* UI-preview portal so the row menu's HubSpot link is real-shaped in
   screenshots. Fixture only; the live portal is resolved in main. */
const PREVIEW_ACCOUNT = { portalId: 1234567, uiDomain: "app.hubspot.com" };

/**
 * A detail slot with reserved height. Record info and email load in
 * parallel and land in either order; the slot starts at the skeleton's
 * height and glides to the loaded height, so whichever arrives second
 * never shoves what is already on screen.
 */
function DetailSlot({
  reserve,
  busy,
  children,
}: {
  reserve: number;
  busy?: boolean;
  children: ReactNode;
}) {
  const innerRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | undefined>(reserve);
  useLayoutEffect(() => {
    const inner = innerRef.current;
    if (!inner) return;
    const measure = () => setHeight(inner.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(inner);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      className="hubspot-detail-slot"
      style={height == null ? undefined : { height }}
      aria-busy={busy || undefined}
    >
      <div ref={innerRef}>{children}</div>
    </div>
  );
}

/** Email loading shape: summary line, thread head, then message rows. */
function HubSpotEmailsSkeleton() {
  return (
    <div role="status" aria-label="Loading HubSpot email">
      <div className="hubspot-page-thread-summary" aria-hidden="true">
        <span className="hubspot-skeleton-bar is-label" style={{ width: 168 }} />
      </div>
      <div className="hubspot-emails-skeleton" aria-hidden="true">
        <span className="hubspot-skeleton-bar is-subject" style={{ width: "72%" }} />
        <span className="hubspot-skeleton-bar is-label" style={{ width: "46%" }} />
        {[
          ["88%", "64%"],
          ["76%", "52%"],
          ["92%", "71%"],
        ].map((lines, index) => (
          <div key={index} className="hubspot-skeleton-message">
            <span className="hubspot-skeleton-avatar" />
            <div className="hubspot-skeleton-message-main">
              <span
                className="hubspot-skeleton-bar is-value"
                style={{ width: 132 - index * 18 }}
              />
              <span className="hubspot-skeleton-bar is-line" style={{ width: lines[0] }} />
              <span className="hubspot-skeleton-bar is-line" style={{ width: lines[1] }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function previewTracked(): HubSpotTrackedThread[] {
  const now = Date.now();
  return [
    {
      key: "email:pe6",
      kind: "email",
      id: "pe6",
      title: `Re: ${PREVIEW_RFQ}`,
      subtitle: "buyer@umn.edu, ryan@spotparking.com, trystan@spotparking.com",
      trackedAt: now - 259_200_000,
      lastActivityAt: now - 1_800_000,
      emailCount: 6,
      latestSubject: `Re: ${PREVIEW_RFQ}`,
      participants: ["buyer@umn.edu", "ryan@spotparking.com", "trystan@spotparking.com"],
      snippet:
        "Thanks for the revised quote. Our evaluation committee meets Thursday — can you hold pricing through the end of the month?",
      latestSender: "Dana Whitfield",
      latestSenderEmail: "buyer@umn.edu",
      attachmentCount: 3,
      refreshedAt: now,
    },
    {
      key: "deal:3",
      kind: "deal",
      id: "3",
      title: "University of Minnesota",
      subtitle: "$184,000 · Negotiation",
      meta: "$184,000 · Negotiation",
      detail: "Close Jan 30, 2027",
      trackedAt: now - 604_800_000,
      lastActivityAt: now - 3_600_000,
      emailCount: 6,
      latestSubject: `Re: ${PREVIEW_RFQ}`,
      participants: ["buyer@umn.edu", "ryan@spotparking.com", "info@eastlanebay.com"],
      snippet:
        "Thanks for the revised quote. Our evaluation committee meets Thursday — can you hold pricing through the end of the month?",
      latestSender: "Dana Whitfield",
      latestSenderEmail: "buyer@umn.edu",
      attachmentCount: 5,
      refreshedAt: now,
    },
    {
      key: "contact:4",
      kind: "contact",
      id: "4",
      title: "Jordan Lee",
      subtitle: "Ops Manager · jordan@northline.co",
      meta: "Ops Manager · Northline",
      detail: "jordan@northline.co",
      trackedAt: now - 1_209_600_000,
      lastActivityAt: now - 172_800_000,
      emailCount: 5,
      latestSubject: "Pilot expansion timeline",
      participants: ["jordan@northline.co", "ryan@spotparking.com"],
      snippet: "Budget approved for two pilot lots. Expansion depends on Q1 utilization.",
      latestSender: "Jordan Lee",
      latestSenderEmail: "jordan@northline.co",
      attachmentCount: 1,
      refreshedAt: now,
    },
    {
      key: "company:7",
      kind: "company",
      id: "7",
      title: "Evolution Parking & Guest Services",
      subtitle: "evolutionpgs.com",
      meta: "evolutionpgs.com · Hospitality",
      detail: "150 employees · Tampa, FL",
      trackedAt: now - 1_814_400_000,
      lastActivityAt: now - 432_000_000,
      emailCount: 2,
      latestSubject: "Q3 offsite — parking counts",
      participants: ["maya@northline.co", "ryan@spotparking.com"],
      snippet: "Maya — attached are the counts from the pilot lots.",
      latestSender: "Ryan Hagerty",
      latestSenderEmail: "ryan@spotparking.com",
      attachmentCount: 0,
      refreshedAt: now,
    },
  ];
}

async function fetchEmailsFor(kind: HubSpotTrackedKind, id: string): Promise<CrmEmail[]> {
  if (isUiPreviewEnv()) return PREVIEW_EMAILS;
  const api = desktopAPI();
  if (kind === "email") {
    if (!api?.hubspotEmailThread) throw new Error("HubSpot needs the Electron app.");
    return api.hubspotEmailThread(id);
  }
  if (!api?.hubspotRecordEmails) throw new Error("HubSpot needs the Electron app.");
  return api.hubspotRecordEmails(kind, id);
}

/**
 * One HubSpot thread, drawn as an inbox thread row: same conv-row/tl-row
 * classes, the user's thread-list layout and density, the same hairlines,
 * hover wash, selected wash, focus ring, and hover pill crossfading with
 * the time. The pill carries only the ••• — no custom quick actions, since
 * archive/todo/etc. do not exist for HubSpot mail — opening the same
 * context menu a right-click (or ContextMenu / Shift+F10) on the row opens.
 * Email search results and tracked threads both render through this, so a
 * tracked thread looks like a normal thread because it is the same row.
 */
function HubSpotThreadRow({
  sender,
  senderEmail,
  website,
  nameFirst,
  subject,
  preview,
  timeAt,
  attachCount,
  messageCount,
  ariaLabel,
  title,
  selected,
  actionsOpen,
  onOpen,
  onMenu,
}: {
  sender: string;
  senderEmail?: string;
  /** Company site: the avatar shows its domain icon, initials fallback. */
  website?: string;
  /** Company rows read name-first in any row layout: sender carries the
   *  company name and subject the domain · industry, and the row swaps
   *  them when the user's layout puts the subject lane above sender. */
  nameFirst?: boolean;
  subject: string;
  preview: string;
  timeAt: number;
  attachCount: number;
  messageCount: number;
  ariaLabel: string;
  title?: string;
  selected: boolean;
  actionsOpen: boolean;
  onOpen: () => void;
  onMenu: (x: number, y: number, returnTo: HTMLElement) => void;
}) {
  const prefs = useAppPrefs();
  const tl = prefs.threadList;
  const layout = prefs.threadRowLayout.layout;
  const side = prefs.rowQuickActions.side;
  const geo = layoutRowGeometry(layout, tl.density, false);
  // Name-first rows (companies): if this layout renders subject above
  // sender, the name takes the subject slot and domain · industry the
  // sender slot, so the name is always the top line.
  const laneRank = (id: string) => {
    for (const [rank, lane] of (["top", "middle", "bottom", "hidden"] as const).entries()) {
      const at = layout[lane].findIndex((entry) => entry.split(":")[0] === id);
      if (at >= 0) return rank * 100 + at;
    }
    return 999;
  };
  const swapLines = Boolean(nameFirst) && laneRank("subject") < laneRank("sender");
  const senderLine = swapLines ? subject : sender;
  const subjectLine = swapLines ? sender : subject;
  const avatarSize = ([20, 22, 28] as const)[tl.density === "compact" ? 0 : tl.density === "comfy" ? 2 : 1];
  const openMenuFromRow = (row: HTMLElement) => {
    // Anchor at the •••, mirroring ConversationList's rowMenuPoint.
    const more = row.querySelector<HTMLElement>("[data-row-action='more']");
    const rect = more?.getBoundingClientRect();
    if (rect && rect.width > 0 && rect.height > 0) {
      onMenu(Math.round(rect.right - 2), Math.round(rect.top + 4), more!);
      return;
    }
    const rowRect = row.getBoundingClientRect();
    onMenu(Math.round(rowRect.right - 8), Math.round(rowRect.top + 10), row);
  };
  return (
    <div
      style={
        {
          height: geo.height,
          "--conv-row-height": `${geo.height}px`,
          "--tl-pad": `${geo.pad}px`,
          "--tl-first-lh": `${geo.firstLine}px`,
          "--tl-hover-top": `${geo.hoverTop}px`,
          "--tl-hover-h": `${geo.hoverHeight}px`,
        } as CSSProperties
      }
      data-tl-density={tl.density}
      data-tl-unread={tl.unread}
      data-hover-side={side}
      data-hover-replaces-time={hoverClusterReplacesTime(layout, side) || undefined}
      className={[
        "conv-row",
        "tl-row",
        "hubspot-email-row",
        selected ? "is-selected" : "",
        actionsOpen ? "is-actions-open" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      role="button"
      tabIndex={0}
      aria-selected={selected}
      aria-label={ariaLabel}
      title={title}
      onClick={onOpen}
      onContextMenu={(event) => {
        event.preventDefault();
        openMenuFromRow(event.currentTarget);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          if ((event.target as HTMLElement).closest(".conv-more")) return;
          event.preventDefault();
          onOpen();
        } else if (event.key === "ContextMenu" || eventMatchesShortcut(event, "openContextMenu")) {
          event.preventDefault();
          openMenuFromRow(event.currentTarget);
        }
      }}
    >
      <div
        className={`conv-quick conv-hover-cluster is-side-${side}`}
        data-hover-side={side}
        role="group"
        aria-label="Hover actions"
      >
        <button
          type="button"
          className={actionsOpen ? "conv-more is-on" : "conv-more"}
          data-row-action="more"
          title="Conversation actions"
          aria-label="Conversation actions"
          aria-haspopup="menu"
          aria-expanded={actionsOpen}
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            const row = event.currentTarget.closest<HTMLElement>(".conv-row");
            if (row) openMenuFromRow(row);
          }}
        >
          <Icon name="more" size={14} />
        </button>
      </div>
      <ThreadRowBody
        tl={tl}
        layout={layout}
        wide={false}
        sender={senderLine}
        senderEmail={senderEmail || undefined}
        subject={subjectLine || "(no subject)"}
        subjectEmpty={!subjectLine}
        preview={preview}
        hasPreview={Boolean(preview) && preview !== subjectLine}
        time={timeAt ? relativeListTime(new Date(timeAt).toISOString()) : ""}
        attachCount={attachCount}
        messageCount={messageCount}
        avatar={
          <Avatar
            person={{
              name: sender,
              email: senderEmail || sender,
              initials: initialsFrom(sender),
              color: "gray",
              website,
            }}
            size={avatarSize}
          />
        }
      />
    </div>
  );
}

/** An email-thread search result as a native row. */
function HubSpotEmailThreadRow({
  thread,
  selected,
  actionsOpen,
  onOpen,
  onMenu,
}: {
  thread: CrmEmailThread;
  selected: boolean;
  actionsOpen: boolean;
  onOpen: () => void;
  onMenu: (x: number, y: number, returnTo: HTMLElement) => void;
}) {
  const latest = thread.messages[thread.messages.length - 1]!;
  const sender =
    latest.fromName?.trim() || extractAddress(latest.from) || latest.from || "Unknown sender";
  return (
    <HubSpotThreadRow
      sender={sender}
      senderEmail={extractAddress(latest.from) || undefined}
      subject={thread.subject}
      preview={thread.snippet}
      timeAt={thread.latestAt}
      attachCount={thread.attachmentCount}
      messageCount={thread.messages.length}
      ariaLabel={`${thread.subject}, ${thread.messages.length} message${
        thread.messages.length === 1 ? "" : "s"
      }, ${thread.participants.join(", ")}`}
      title={thread.participants.join(", ")}
      selected={selected}
      actionsOpen={actionsOpen}
      onOpen={onOpen}
      onMenu={onMenu}
    />
  );
}

/**
 * A company/contact/deal search result as the same native row, with the
 * record's own lines: domain · industry / employees · location, title ·
 * company / email, amount · stage / close date. Time is last activity.
 */
function HubSpotRecordRow({
  record,
  selected,
  actionsOpen,
  onOpen,
  onMenu,
}: {
  record: HubSpotRecord;
  selected: boolean;
  actionsOpen: boolean;
  onOpen: () => void;
  onMenu: (x: number, y: number, returnTo: HTMLElement) => void;
}) {
  const title = displayRecordName(record.name, record.subtitle);
  const meta =
    record.meta?.trim() || displaySubtitle(title, record.subtitle) || KIND_LABEL[record.kind];
  // Company rows read name-first (see HubSpotThreadRow nameFirst):
  // name on top, domain · industry below, employees · location preview.
  const subject = meta;
  return (
    <HubSpotThreadRow
      sender={title}
      nameFirst={record.kind === "company"}
      senderEmail={
        extractAddress(record.detail ?? "") || extractAddress(record.subtitle) || undefined
      }
      website={companyWebsite(record.kind, record.subtitle, record.meta)}
      subject={subject}
      preview={record.detail?.trim() ?? ""}
      timeAt={record.lastActivityAt ?? 0}
      attachCount={0}
      messageCount={0}
      ariaLabel={`${KIND_LABEL[record.kind]} ${title}, ${meta}${record.detail ? `, ${record.detail}` : ""}`}
      title={title}
      selected={selected}
      actionsOpen={actionsOpen}
      onOpen={onOpen}
      onMenu={onMenu}
    />
  );
}

/**
 * A tracked thread as the same native row. An email pin is exactly an
 * inbox thread (latest sender, subject, snippet, counts, time); a record
 * pin keeps the same chrome with the record as the sender line and its
 * latest mail as subject/preview. Pins saved before the summary fields
 * existed fall back to title/subtitle until the next refresh fills them.
 */
function HubSpotTrackedThreadRow({
  thread,
  selected,
  actionsOpen,
  onOpen,
  onMenu,
}: {
  thread: HubSpotTrackedThread;
  selected: boolean;
  actionsOpen: boolean;
  onOpen: () => void;
  onMenu: (x: number, y: number, returnTo: HTMLElement) => void;
}) {
  const isEmail = thread.kind === "email";
  const recordTitle = displayRecordName(thread.title, thread.subtitle);
  const recordSubtitle = displaySubtitle(recordTitle, thread.subtitle);
  // A record pin reads as the record: domain/industry, title/company, or
  // amount/stage on the subject line and employees/location, email, or
  // close date as the preview — never a random latest-email snippet. Pins
  // saved before meta/detail existed fall back to subtitle + latest
  // subject until the record is opened again and the lines refresh.
  // Company pins read name-first, like company search rows.
  const subject = isEmail
    ? cleanSubject(thread.latestSubject) || cleanSubject(thread.title)
    : thread.meta?.trim() || recordSubtitle || KIND_LABEL[thread.kind];
  const sender = isEmail
    ? thread.latestSender?.trim() ||
      thread.participants?.[0] ||
      extractAddress(thread.subtitle) ||
      "Unknown sender"
    : recordTitle;
  const senderEmail = isEmail
    ? thread.latestSenderEmail || thread.participants?.[0]
    : extractAddress(thread.detail ?? "") || extractAddress(recordSubtitle) || undefined;
  const preview = isEmail
    ? thread.snippet?.trim() || thread.subtitle
    : thread.detail?.trim() ||
      (cleanSubject(thread.latestSubject)
        ? `Latest: ${cleanSubject(thread.latestSubject)}`
        : "");
  const participants = thread.participants?.length
    ? thread.participants.join(", ")
    : thread.subtitle;
  return (
    <HubSpotThreadRow
      sender={sender}
      senderEmail={senderEmail || undefined}
      nameFirst={thread.kind === "company"}
      website={companyWebsite(thread.kind, thread.subtitle, thread.meta)}
      subject={subject}
      preview={preview}
      timeAt={thread.lastActivityAt || thread.trackedAt}
      attachCount={thread.attachmentCount ?? 0}
      messageCount={thread.emailCount}
      ariaLabel={`${KIND_LABEL[thread.kind]} ${recordTitle}, ${subject}, ${thread.emailCount} email${
        thread.emailCount === 1 ? "" : "s"
      }${participants ? `, ${participants}` : ""}`}
      title={participants || recordTitle}
      selected={selected}
      actionsOpen={actionsOpen}
      onOpen={onOpen}
      onMenu={onMenu}
    />
  );
}

/** Record row lines derived from loaded detail properties, so tracking
 *  from the detail pane (or re-opening an old pin) stores the same
 *  domain/industry, title/company, amount/stage lines search returns. */
function recordRowLines(detail: HubSpotRecordDetail): { meta: string; detail: string } {
  const prop = (label: string) =>
    detail.properties.find((item) => item.label === label)?.value.trim() ?? "";
  const join = (parts: string[]) => parts.filter(Boolean).join(" \u00b7 ");
  if (detail.kind === "company") {
    const employees = prop("Employees");
    return {
      meta: join([prop("Domain") || prop("Website"), prop("Industry")]),
      detail: join([
        employees ? `${employees} employees` : "",
        [prop("City"), prop("State")].filter(Boolean).join(", "),
      ]),
    };
  }
  if (detail.kind === "contact") {
    return {
      meta: join([prop("Job title"), prop("Company")]),
      detail: detail.title === prop("Email") ? "" : prop("Email"),
    };
  }
  return {
    meta: join([prop("Amount"), prop("Stage")]),
    detail: prop("Close date") ? `Close ${prop("Close date")}` : prop("Pipeline"),
  };
}

/**
 * HubSpot page: search contacts/companies/deals/email in HubSpot,
 * open one read-only, and track threads so their latest activity stays one
 * click away. Nothing syncs into the inbox; bodies are fetched on demand
 * and never stored — only tracked pins + summaries persist locally.
 * Independent of BCC tracking: this page exists only behind the CRM
 * search/history opt-in.
 */
export function HubSpotEmailsPage() {
  const hubspot = useHubSpot();
  const preview = isUiPreviewEnv();
  const previewMode = preview
    ? new URLSearchParams(window.location.search).get("hubspotEmails")
    : null;
  const [query, setQuery] = useState(
    previewMode === "search" || previewMode === "emails" ? "minnesota" : "",
  );
  const [searchTab, setSearchTab] = useState<HubSpotTrackedKind>(
    previewMode === "emails" ? "email" : "deal",
  );
  const [records, setRecords] = useState<HubSpotRecord[]>([]);
  const [emailHits, setEmailHits] = useState<CrmEmail[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection | null>(
    previewMode === "detail" || previewMode === "loading"
      ? { kind: "deal", id: "3", title: "University of Minnesota", subtitle: "$184,000 \u00b7 Negotiation" }
      : previewMode === "contact"
        ? { kind: "contact", id: "31", title: "info@eastlanebay.com", subtitle: "info@eastlanebay.com" }
        : previewMode === "thread"
          ? {
              kind: "email",
              id: "pe6",
              title: `Re: ${PREVIEW_RFQ}`,
              subtitle: "info@eastlanebay.com, trystan@spotparking.com, michael@spotparking.com",
            }
          : null,
  );
  const [emails, setEmails] = useState<CrmEmail[]>(
    previewMode === "thread"
      ? PREVIEW_EMAILS.filter((email) => email.subject.includes("Minnesota"))
      : previewMode === "detail" || previewMode === "contact"
        ? PREVIEW_EMAILS
        : [],
  );
  const [loadingDetail, setLoadingDetail] = useState(previewMode === "loading");
  const [loadingRecord, setLoadingRecord] = useState(previewMode === "loading");
  const [detailError, setDetailError] = useState<string | null>(null);
  const [recordDetail, setRecordDetail] = useState<HubSpotRecordDetail | null>(
    previewMode === "detail"
      ? PREVIEW_DETAIL
      : previewMode === "contact"
        ? PREVIEW_CONTACT_DETAIL
        : null,
  );
  const [recordDetailError, setRecordDetailError] = useState<string | null>(null);
  const [focusEmailId, setFocusEmailId] = useState<string | null>(null);
  const [recordTab, setRecordTab] = useState<HubSpotRecordTab>(() => {
    const tab = preview
      ? new URLSearchParams(window.location.search).get("recordTab")
      : null;
    return RECORD_TABS.some((entry) => entry.kind === tab)
      ? (tab as HubSpotRecordTab)
      : "overview";
  });
  const detailScrollRef = useRef<HTMLDivElement>(null);
  const showRecordTab = useCallback((tab: HubSpotRecordTab) => {
    setRecordTab(tab);
    detailScrollRef.current?.scrollTo({ top: 0 });
  }, []);
  const [tracked, setTracked] = useState<HubSpotTrackedThread[]>(() =>
    preview ? previewTracked() : loadTrackedThreads(),
  );
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNote, setRefreshNote] = useState<string | null>(null);
  // One menu for both native rows (email search + tracked): the selection
  // it acts on, plus the search thread when tracking needs its messages.
  const [rowMenu, setRowMenu] = useState<{
    selection: Selection;
    thread?: CrmEmailThread;
    source: "search" | "tracked";
    x: number;
    y: number;
    returnTo: HTMLElement;
  } | null>(null);
  const searchSeq = useRef(0);
  const detailSeq = useRef(0);

  useEffect(() => {
    refreshHubSpotApi();
  }, []);

  useEffect(() => {
    if (preview) return;
    return onHubSpotTrackedChanged(() => setTracked(loadTrackedThreads()));
  }, [preview]);

  const persist = useCallback(
    (next: HubSpotTrackedThread[]) => {
      setTracked(next);
      if (!preview) saveTrackedThreads(next);
    },
    [preview],
  );

  const refreshTracked = useCallback(
    async (threads: HubSpotTrackedThread[]) => {
      if (!threads.length || preview) return;
      setRefreshing(true);
      setRefreshNote(null);
      let next = threads;
      let failures = 0;
      await Promise.all(
        threads.map(async (thread) => {
          try {
            const fresh = await fetchEmailsFor(thread.kind, thread.id);
            next = applyTrackedRefresh(next, thread.key, fresh, Date.now());
          } catch {
            failures += 1;
          }
        }),
      );
      persist(next);
      setRefreshing(false);
      if (failures) {
        setRefreshNote(
          `Couldn’t refresh ${failures} tracked thread${failures === 1 ? "" : "s"} — showing the last known activity.`,
        );
      }
    },
    [persist],
  );

  // Re-fetch tracked activity whenever the page opens.
  const openedRef = useRef(false);
  useEffect(() => {
    if (openedRef.current) return;
    openedRef.current = true;
    if (preview || (hubspot.historyEnabled && hubspot.apiConfigured)) {
      void refreshTracked(tracked);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const q = query.trim();
    const seq = ++searchSeq.current;
    if (q.length < 2) {
      setRecords([]);
      setEmailHits([]);
      setSearching(false);
      setSearchError(null);
      return;
    }
    setSearching(true);
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          if (preview) {
            if (seq !== searchSeq.current) return;
            setRecords(filterHubSpotPreview(q));
            setEmailHits(
              PREVIEW_EMAILS.filter((item) =>
                `${item.subject} ${item.text} ${item.from}`.toLowerCase().includes(q.toLowerCase()),
              ),
            );
            setSearchError(null);
            return;
          }
          const api = desktopAPI();
          if (!api?.hubspotSearch || !api?.hubspotSearchEmails) {
            throw new Error("HubSpot needs the Electron app.");
          }
          const [foundRecords, foundEmails] = await Promise.all([
            api.hubspotSearch(q),
            api.hubspotSearchEmails(q).catch(() => [] as CrmEmail[]),
          ]);
          if (seq !== searchSeq.current) return;
          setRecords(foundRecords);
          setEmailHits(foundEmails);
          setSearchError(null);
        } catch (err) {
          if (seq !== searchSeq.current) return;
          setRecords([]);
          setEmailHits([]);
          setSearchError(err instanceof Error ? err.message : "HubSpot search failed.");
        } finally {
          if (seq === searchSeq.current) setSearching(false);
        }
      })();
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query, preview]);

  const openSelection = useCallback(
    async (next: Selection, opts?: { refresh?: boolean }) => {
      setSelection(next);
      setFocusEmailId(next.kind === "email" ? next.id : null);
      setLoadingDetail(true);
      setDetailError(null);
      // A refresh keeps the loaded record/email on screen (the button
      // spins); only a new selection swaps in the skeletons, in reserved
      // slots, so record info and email can land in either order.
      if (!opts?.refresh) {
        setEmails([]);
        setRecordDetail(null);
        setRecordTab("overview");
        detailScrollRef.current?.scrollTo({ top: 0 });
      }
      setRecordDetailError(null);
      const seq = ++detailSeq.current;
      if (next.kind !== "email") {
        const recordKind = next.kind;
        setLoadingRecord(true);
        void (async () => {
          try {
            const detail = preview
              ? PREVIEW_DETAIL
              : await desktopAPI()?.hubspotRecordDetail?.(recordKind, next.id);
            if (seq !== detailSeq.current) return;
            if (detail) {
              setRecordDetail(detail);
              // Refresh the record's row lines on the selection and on any
              // existing pin, so tracked rows stay current and old pins
              // (saved before meta/detail) heal on open.
              const lines = recordRowLines(detail);
              if (lines.meta || lines.detail) {
                setSelection((current) =>
                  current && trackedKey(current.kind, current.id) === trackedKey(next.kind, next.id)
                    ? { ...current, meta: lines.meta || current.meta, detail: lines.detail || current.detail }
                    : current,
                );
                const key = trackedKey(next.kind, next.id);
                setTracked((current) => {
                  if (!current.some((thread) => thread.key === key)) return current;
                  const updated = current.map((thread) =>
                    thread.key === key
                      ? { ...thread, meta: lines.meta || thread.meta, detail: lines.detail || thread.detail }
                      : thread,
                  );
                  if (!preview) saveTrackedThreads(updated);
                  return updated;
                });
              }
            }
            else if (!opts?.refresh) {
              setRecordDetailError("Could not load HubSpot record detail.");
            }
          } catch (err) {
            if (seq !== detailSeq.current) return;
            setRecordDetailError(
              err instanceof Error ? err.message : "Could not load HubSpot record detail.",
            );
          } finally {
            if (seq === detailSeq.current) setLoadingRecord(false);
          }
        })();
      } else {
        setLoadingRecord(false);
      }
      try {
        const fresh = await fetchEmailsFor(next.kind, next.id);
        if (seq !== detailSeq.current) return;
        setEmails(fresh);
        // Opening a tracked thread refreshes its summary too.
        const key = trackedKey(next.kind, next.id);
        setTracked((current) => {
          if (!current.some((thread) => thread.key === key)) return current;
          const updated = applyTrackedRefresh(current, key, fresh, Date.now());
          if (!preview) saveTrackedThreads(updated);
          return updated;
        });
      } catch (err) {
        if (seq !== detailSeq.current) return;
        if (!opts?.refresh) setEmails([]);
        setDetailError(err instanceof Error ? err.message : "Could not load HubSpot email.");
      } finally {
        if (seq === detailSeq.current) setLoadingDetail(false);
      }
    },
    [preview],
  );

  const selectedKey = selection ? trackedKey(selection.kind, selection.id) : null;
  const selectedTracked = selectedKey
    ? tracked.some((thread) => thread.key === selectedKey)
    : false;

  const toggleTrack = () => {
    if (!selection) return;
    if (selectedTracked && selectedKey) {
      persist(untrackThread(tracked, selectedKey));
    } else {
      persist(trackThread(tracked, selection, emails, Date.now()));
    }
  };

  const threadSelection = (thread: CrmEmailThread): Selection => ({
    kind: "email",
    id: thread.messages[thread.messages.length - 1]!.id,
    title: thread.subject,
    subtitle: thread.participants.join(", "),
  });

  const toggleTrackThread = (thread: CrmEmailThread) => {
    const pin = threadSelection(thread);
    const key = trackedKey(pin.kind, pin.id);
    if (tracked.some((item) => item.key === key)) {
      persist(untrackThread(tracked, key));
    } else {
      persist(trackThread(tracked, pin, thread.messages, Date.now()));
    }
  };

  /* Portal + associated record are resolved in main: a manual portal /
     UI domain from plugin settings wins, else the account-info API.
     Without that IPC (older main, preview) the link degrades to the
     fixture/manual record in preview and HubSpot's root live. */
  const linkOverride = { portalId: hubspot.portalId, uiDomain: hubspot.uiDomain };
  const resolveHubSpotUrl = async (kind: HubSpotTrackedKind, id: string): Promise<string> => {
    if (preview) {
      const account = resolveHubSpotAccount(linkOverride, PREVIEW_ACCOUNT);
      return hubSpotRecordUrl(account, kind, id) ?? hubSpotFallbackUrl(linkOverride);
    }
    try {
      const url = await desktopAPI()?.hubspotOpenUrl?.(kind, id, linkOverride);
      if (url && /^https:\/\/[a-z0-9-]+\.hubspot\.com\//.test(url)) return url;
    } catch {
      /* fall through to the root link */
    }
    // Even the degraded root link should land on the manual domain.
    return hubSpotFallbackUrl({
      uiDomain: normalizeHubSpotUiDomainInput(hubspot.uiDomain) || undefined,
    });
  };

  const openInHubSpot = (kind: HubSpotTrackedKind, id: string) => {
    void resolveHubSpotUrl(kind, id).then((url) => {
      window.open(url, "_blank", "noopener,noreferrer");
    });
  };

  const copyHubSpotLink = (kind: HubSpotTrackedKind, id: string) => {
    void resolveHubSpotUrl(kind, id).then((url) => navigator.clipboard.writeText(url));
  };

  // Email search hits are engagements; the rail lists conversations, so
  // fold them into threads (HubSpot thread id / headers / subject chain)
  // exactly like the detail pane does.
  const emailThreads = useMemo(() => groupCrmEmailThreads(emailHits), [emailHits]);

  const searchCounts = useMemo<Record<HubSpotTrackedKind, number>>(
    () => ({
      deal: records.filter((r) => r.kind === "deal").length,
      contact: records.filter((r) => r.kind === "contact").length,
      company: records.filter((r) => r.kind === "company").length,
      email: emailThreads.length,
    }),
    [records, emailThreads],
  );
  const activeRecords = useMemo(
    () => (searchTab === "email" ? [] : records.filter((r) => r.kind === searchTab)),
    [records, searchTab],
  );
  const activeCount = searchTab === "email" ? emailThreads.length : activeRecords.length;
  // Searching takes over the rail: results replace the Tracked section
  // (which collapses away) until the query is cleared.
  const searchActive = query.trim().length >= 2;

  const sortedTracked = useMemo(() => sortTrackedThreads(tracked), [tracked]);
  const trackedGroups = useMemo(
    () =>
      SEARCH_TABS.map((tab) => ({
        ...tab,
        threads: sortedTracked.filter((thread) => thread.kind === tab.kind),
      })).filter((group) => group.threads.length),
    [sortedTracked],
  );
  const threads = useMemo(() => groupCrmEmailThreads(emails), [emails]);
  const messageCount = threads.reduce((sum, thread) => sum + thread.messages.length, 0);
  const needsSetup = !preview && (!hubspot.historyEnabled || !hubspot.apiConfigured);

  // Contact domain link: from the contact's email, opening the associated
  // HubSpot company when there is one, else the domain itself.
  const contactEmail =
    selection?.kind === "contact"
      ? [selection.title, selection.subtitle, recordDetail?.title, recordDetail?.subtitle].find(
          (value) => value && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()),
        )?.trim()
      : undefined;
  const contactDomain = contactEmail?.split("@")[1]?.toLowerCase();
  const domainCompany = contactDomain
    ? recordDetail?.associations.find(
        (association) =>
          association.kind === "company" &&
          (association.name.toLowerCase() === contactDomain ||
            association.subtitle.toLowerCase() === contactDomain),
      )
    : undefined;
  const headerSubtitle = selection
    ? selection.kind === "email"
      ? [
          displaySubtitle(selection.title, selection.subtitle),
          messageCount ? `${messageCount} message${messageCount === 1 ? "" : "s"}` : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : displaySubtitle(selection.title, selection.subtitle)
          .split(" · ")
          .filter((part) => part !== contactEmail || selection.title !== contactEmail)
          .join(" · ")
    : "";
  const openContactDomain = () => {
    if (domainCompany) {
      void openSelection({
        kind: "company",
        id: domainCompany.id,
        title: domainCompany.name,
        subtitle: domainCompany.subtitle,
      });
    } else if (contactDomain) {
      window.open(`https://${contactDomain}`, "_blank", "noopener,noreferrer");
    }
  };

  const recordTabCounts: Record<HubSpotRecordTab, number | null> = {
    overview: null,
    activity: recordDetail ? recordDetail.activities.length : null,
    email: loadingDetail && !emails.length ? null : messageCount,
    related: recordDetail ? recordDetail.associations.length : null,
  };
  const emailSummary: HubSpotEmailSummary =
    loadingDetail && !emails.length
      ? { state: "loading" }
      : threads.length
        ? {
            state: "ready",
            threadCount: threads.length,
            messageCount,
            latestSubject: cleanSubject(threads[0]!.subject),
          }
        : { state: "empty" };
  const openAssociation = (association: HubSpotDetailAssociation) => {
    if (association.kind === "ticket") return;
    void openSelection({
      kind: association.kind,
      id: association.id,
      title: association.name,
      subtitle: association.subtitle,
    });
  };
  const emailContent = selection ? (
    <DetailSlot reserve={360} busy={loadingDetail}>
      {emails.length ? (
        <>
          {detailError ? <p className="hubspot-page-error">{detailError}</p> : null}
          {selection.kind !== "email" ? (
            <p className="hubspot-page-thread-summary">
              Email \u00b7 {threads.length} thread{threads.length === 1 ? "" : "s"} \u00b7 {messageCount}{" "}
              message{messageCount === 1 ? "" : "s"}
              {emails.length > messageCount
                ? ` \u00b7 ${emails.length - messageCount} duplicate${emails.length - messageCount === 1 ? "" : "s"} folded in`
                : ""}
            </p>
          ) : null}
          <CrmThreadList
            key={selectedKey ?? "none"}
            threads={threads}
            focusEmailId={focusEmailId}
            hideSingleHeader={selection.kind === "email"}
            resolveHubSpotUrl={(engagementId) => resolveHubSpotUrl("email", engagementId)}
          />
        </>
      ) : loadingDetail ? (
        <HubSpotEmailsSkeleton />
      ) : detailError ? (
        <p className="hubspot-page-error">{detailError}</p>
      ) : (
        <p className="hubspot-page-empty">
          No HubSpot email on this {KIND_LABEL[selection.kind].toLowerCase()} yet.
        </p>
      )}
    </DetailSlot>
  ) : null;
  const recordContent = (
    <DetailSlot reserve={recordTab === "overview" ? 404 : 440} busy={loadingRecord}>
      {recordDetail ? (
        <>
          {recordDetailError ? <p className="hubspot-page-error">{recordDetailError}</p> : null}
          {recordDetail.warnings.map((warning) => (
            <p key={warning} className="hubspot-page-error">
              {warning}
            </p>
          ))}
          {recordTab === "activity" ? (
            <HubSpotRecordActivity detail={recordDetail} />
          ) : recordTab === "related" ? (
            <HubSpotRecordRelated detail={recordDetail} onOpenAssociation={openAssociation} />
          ) : (
            <HubSpotRecordOverview
              detail={recordDetail}
              emailSummary={emailSummary}
              onOpenAssociation={openAssociation}
              onShowTab={showRecordTab}
            />
          )}
        </>
      ) : recordDetailError ? (
        <div className="hubspot-record hubspot-record-error">
          <p className="hubspot-page-error">{recordDetailError}</p>
        </div>
      ) : (
        <HubSpotRecordDetailSkeleton variant={recordTab === "overview" ? "overview" : "list"} />
      )}
    </DetailSlot>
  );

  return (
    <section className="hubspot-page" aria-label="HubSpot">
      <div className="hubspot-page-rail list-pane">
      <PanelResizeHandle panel="conversationList" edge="end" />
      <header className="hubspot-page-head list-header">
        <img className="hubspot-page-icon" src={hubspotIcon} alt="" aria-hidden />
        <div className="hubspot-page-title">
          <h1>HubSpot</h1>
        </div>
        <button
          type="button"
          className="hubspot-page-refresh"
          disabled={refreshing || !tracked.length || needsSetup}
          onClick={() => void refreshTracked(tracked)}
        >
          <RefreshCw size={13} strokeWidth={2} aria-hidden className={refreshing ? "is-spinning" : undefined} />
          {refreshing ? "Refreshing…" : "Refresh tracked"}
        </button>
      </header>
      {needsSetup ? null : (
          <div className="hubspot-page-rail-scroll list-scroll">
            <div className="hubspot-page-rail-tools">
            <label className="hubspot-page-search">
              <Search size={14} strokeWidth={2} aria-hidden />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search contacts, deals, email…"
                aria-label="Search HubSpot"
                autoFocus
              />
              {query ? (
                <button type="button" aria-label="Clear search" onClick={() => setQuery("")}>
                  <X size={13} strokeWidth={2} aria-hidden />
                </button>
              ) : null}
            </label>
              <div
                className={`settings-reveal hubspot-tabs-reveal${searchActive ? " is-open" : ""}`}
                aria-hidden={!searchActive}
                inert={!searchActive}
              >
                <div className="settings-reveal-inner">
                <div
                  className="pref-segment hubspot-search-tabs"
                  role="tablist"
                  aria-label="HubSpot search type"
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                    event.preventDefault();
                    const index = SEARCH_TABS.findIndex((tab) => tab.kind === searchTab);
                    const next =
                      SEARCH_TABS[
                        (index + (event.key === "ArrowRight" ? 1 : SEARCH_TABS.length - 1)) %
                          SEARCH_TABS.length
                      ]!;
                    setSearchTab(next.kind);
                    event.currentTarget
                      .querySelector<HTMLElement>(`[data-search-tab="${next.kind}"]`)
                      ?.focus();
                  }}
                >
                  {SEARCH_TABS.map((tab) => (
                    <button
                      key={tab.kind}
                      type="button"
                      role="tab"
                      data-search-tab={tab.kind}
                      aria-selected={searchTab === tab.kind}
                      tabIndex={searchTab === tab.kind ? 0 : -1}
                      className={
                        searchTab === tab.kind ? "hubspot-search-tab is-active" : "hubspot-search-tab"
                      }
                      onClick={() => setSearchTab(tab.kind)}
                    >
                      <span className="hubspot-search-tab-label">{tab.label}</span>
                      {!searching && !searchError ? (
                        <span className="hubspot-search-tab-count">{searchCounts[tab.kind]}</span>
                      ) : null}
                    </button>
                  ))}
                </div>
                </div>
              </div>
            </div>

            {searchActive ? (
              <div className="hubspot-page-results" aria-live="polite">
                {searching ? <p className="hubspot-page-empty">Searching HubSpot…</p> : null}
                {searchError ? <p className="hubspot-page-error">{searchError}</p> : null}
                {!searching && !searchError && !activeCount ? (
                  <p className="hubspot-page-empty">
                    No {SEARCH_TABS.find((tab) => tab.kind === searchTab)!.label.toLowerCase()}{" "}
                    match “{query.trim()}”.
                  </p>
                ) : null}
                {searchTab !== "email" ? (
                  <div className="hubspot-email-rows">
                    {activeRecords.map((record) => {
                      const recordSelection: Selection = {
                        kind: record.kind,
                        id: record.id,
                        title: displayRecordName(record.name, record.subtitle),
                        subtitle: displaySubtitle(
                          displayRecordName(record.name, record.subtitle),
                          record.subtitle,
                        ),
                        meta: record.meta,
                        detail: record.detail,
                      };
                      return (
                        <HubSpotRecordRow
                          key={`${record.kind}:${record.id}`}
                          record={record}
                          selected={selectedKey === trackedKey(record.kind, record.id)}
                          actionsOpen={
                            rowMenu?.source === "search" &&
                            trackedKey(rowMenu.selection.kind, rowMenu.selection.id) ===
                              trackedKey(record.kind, record.id)
                          }
                          onOpen={() => void openSelection(recordSelection)}
                          onMenu={(x, y, returnTo) =>
                            setRowMenu({
                              selection: recordSelection,
                              source: "search",
                              x,
                              y,
                              returnTo,
                            })
                          }
                        />
                      );
                    })}
                  </div>
                ) : (
                  <div className="hubspot-email-rows">
                    {emailThreads.map((thread) => (
                      <HubSpotEmailThreadRow
                        key={thread.id}
                        thread={thread}
                        selected={
                          selection?.kind === "email" &&
                          thread.messages.some((message) => message.id === selection.id)
                        }
                        actionsOpen={
                          rowMenu?.source === "search" && rowMenu.thread?.id === thread.id
                        }
                        onOpen={() => void openSelection(threadSelection(thread))}
                        onMenu={(x, y, returnTo) =>
                          setRowMenu({
                            selection: threadSelection(thread),
                            thread,
                            source: "search",
                            x,
                            y,
                            returnTo,
                          })
                        }
                      />
                    ))}
                  </div>
                )}
              </div>
            ) : null}

            <div
              className={`settings-reveal hubspot-tracked-reveal${searchActive ? "" : " is-open"}`}
              aria-hidden={searchActive}
              inert={searchActive}
            >
              <div className="settings-reveal-inner">
            <div className="hubspot-page-tracked">
              <span className="person-popover-kicker">Tracked</span>
              {refreshNote ? <p className="hubspot-page-error">{refreshNote}</p> : null}
              {!sortedTracked.length ? (
                <p className="hubspot-page-empty">
                  Nothing tracked yet. Search above, open a company, deal, contact, or email
                  thread, then hit Track — its latest activity will stay here, grouped by type,
                  and refresh when you open this page.
                </p>
              ) : (
                trackedGroups.map((group) => (
                  <div key={group.kind} className="hubspot-tracked-group">
                    <span className="hubspot-tracked-group-head">
                      {group.label}
                      <span className="hubspot-search-tab-count">{group.threads.length}</span>
                    </span>
                    <div className="hubspot-tracked-rows">
                      {group.threads.map((thread) => (
                    <HubSpotTrackedThreadRow
                      key={thread.key}
                      thread={thread}
                      selected={selectedKey === thread.key}
                      actionsOpen={
                        rowMenu?.source === "tracked" &&
                        trackedKey(rowMenu.selection.kind, rowMenu.selection.id) === thread.key
                      }
                      onOpen={() =>
                        void openSelection({
                          kind: thread.kind,
                          id: thread.id,
                          title: thread.title,
                          subtitle: thread.subtitle,
                          meta: thread.meta,
                          detail: thread.detail,
                        })
                      }
                      onMenu={(x, y, returnTo) =>
                        setRowMenu({
                          selection: {
                            kind: thread.kind,
                            id: thread.id,
                            title: thread.title,
                            subtitle: thread.subtitle,
                            meta: thread.meta,
                            detail: thread.detail,
                          },
                          source: "tracked",
                          x,
                          y,
                          returnTo,
                        })
                      }
                        />
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
              </div>
            </div>
          </div>
      )}
      </div>
      {needsSetup ? (
        <div className="hubspot-page-detail hubspot-page-setup-pane">
        <div className="hubspot-page-setup">
          <p>
            {!hubspot.historyEnabled
              ? "CRM email search & history is off. Turn it on in Settings → Plugins → HubSpot — it’s independent of BCC tracking, so either can be on without the other."
              : "Add a HubSpot private app token in Settings → Plugins → HubSpot to search CRM email. The sales-email-read scope is needed to read bodies."}
          </p>
          <p className="hubspot-page-warning">
            Heads up: the private app token is a workspace credential. Anyone with it can read
            logged email across the portal, including teammates’ — broader than their own HubSpot
            login may allow. Only turn this on if that visibility is intended.
          </p>
          <button
            type="button"
            className="primary-chip"
            onClick={() => actions().openSettings("integrations")}
          >
            Open HubSpot settings
          </button>
        </div>
        </div>
      ) : (
          <div
            className={selection?.kind === "email" ? "hubspot-page-detail is-crm-email" : "hubspot-page-detail"}
            ref={detailScrollRef}
          >
            {!selection ? (
              <div className="hubspot-page-detail-empty">
                <p>Search HubSpot or pick a tracked thread to read its email here, read-only.</p>
              </div>
            ) : (
              <>
                {/* Header + record tabs stick together: the inbox thread
                    header verbatim, then Settings' pref-segment. */}
                <div className="hubspot-detail-sticky">
                <header className="thread-header hubspot-detail-header">
                  {selection.kind === "company" ? (
                    <Avatar
                      person={{
                        name: selection.title,
                        email: selection.subtitle || selection.title,
                        initials: initialsFrom(selection.title),
                        color: "gray",
                        website: companyWebsite(
                          selection.kind,
                          recordDetail?.subtitle || selection.subtitle,
                          // Selection subtitle is the domain on company
                          // rows; keep it as a candidate even after the
                          // loaded record replaces the subtitle.
                          `${selection.subtitle} \u00b7 ${selection.meta ?? ""}`,
                        ),
                      }}
                      size={32}
                    />
                  ) : null}
                  <div className="thread-heading">
                    <h2>
                      <span className="thread-subject" title={selection.title}>
                        {selection.title}
                      </span>
                    </h2>
                    {headerSubtitle || contactDomain ? (
                      <p className="thread-with">
                        {headerSubtitle}
                        {contactDomain ? (
                          <>
                            {headerSubtitle ? " · " : null}
                            <button
                              type="button"
                              className="hubspot-domain-link"
                              title={
                                domainCompany
                                  ? `Open ${contactDomain} in HubSpot`
                                  : `Visit ${contactDomain}`
                              }
                              onClick={openContactDomain}
                            >
                              {contactDomain}
                            </button>
                          </>
                        ) : null}
                      </p>
                    ) : null}
                  </div>
                  {selection.kind === "email" && threads.length === 1 ? (
                    <CrmThreadPeople thread={threads[0]!} />
                  ) : null}
                  <div className="hubspot-page-detail-actions">
                    <button
                      type="button"
                      className={selectedTracked ? "hubspot-page-track is-tracked" : "hubspot-page-track"}
                      aria-pressed={selectedTracked}
                      onClick={toggleTrack}
                    >
                      {selectedTracked ? (
                        <BookmarkCheck size={14} strokeWidth={2} aria-hidden />
                      ) : (
                        <Bookmark size={14} strokeWidth={2} aria-hidden />
                      )}
                      {selectedTracked ? "Tracked" : "Track"}
                    </button>
                    <button
                      type="button"
                      className="hubspot-page-refresh"
                      disabled={loadingDetail}
                      onClick={() => void openSelection(selection, { refresh: true })}
                    >
                      <RefreshCw
                        size={13}
                        strokeWidth={2}
                        aria-hidden
                        className={loadingDetail ? "is-spinning" : undefined}
                      />
                      Refresh
                    </button>
                  </div>
                </header>
                {selection.kind !== "email" ? (
                  <div className="hubspot-record-tabs-wrap">
                    <div
                      className="pref-segment hubspot-record-tabs"
                      role="tablist"
                      aria-label="HubSpot record sections"
                      onKeyDown={(event) => {
                        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                        event.preventDefault();
                        const index = RECORD_TABS.findIndex((tab) => tab.kind === recordTab);
                        const next =
                          RECORD_TABS[
                            (index + (event.key === "ArrowRight" ? 1 : RECORD_TABS.length - 1)) %
                              RECORD_TABS.length
                          ]!;
                        showRecordTab(next.kind);
                        event.currentTarget
                          .querySelector<HTMLElement>(`[data-record-tab="${next.kind}"]`)
                          ?.focus();
                      }}
                    >
                      {RECORD_TABS.map((tab) => (
                        <button
                          key={tab.kind}
                          type="button"
                          role="tab"
                          data-record-tab={tab.kind}
                          aria-selected={recordTab === tab.kind}
                          tabIndex={recordTab === tab.kind ? 0 : -1}
                          className={
                            recordTab === tab.kind
                              ? "hubspot-search-tab is-active"
                              : "hubspot-search-tab"
                          }
                          onClick={() => showRecordTab(tab.kind)}
                        >
                          <span className="hubspot-search-tab-label">{tab.label}</span>
                          {tab.kind !== "overview" ? (
                            <span className="hubspot-search-tab-count">
                              {recordTabCounts[tab.kind] ?? "\u2013"}
                            </span>
                          ) : null}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
                </div>
                <div
                  className={
                    selection.kind === "email" || recordTab === "email"
                      ? "hubspot-page-detail-body is-crm-email"
                      : "hubspot-page-detail-body"
                  }
                  role={selection.kind !== "email" ? "tabpanel" : undefined}
                  aria-label={
                    selection.kind !== "email"
                      ? RECORD_TABS.find((tab) => tab.kind === recordTab)!.label
                      : undefined
                  }
                >
                  {selection.kind === "email" || recordTab === "email"
                    ? emailContent
                    : recordContent}
                </div>
              </>
            )}
          </div>
      )}
      {rowMenu ? (
        <ContextMenu
          x={rowMenu.x}
          y={rowMenu.y}
          returnTo={rowMenu.returnTo}
          onClose={() => setRowMenu(null)}
        >
          <MenuItem
            icon={<Icon name="mailOpen" size={14} />}
            onClick={() => {
              const { selection: target } = rowMenu;
              setRowMenu(null);
              void openSelection(target);
            }}
          >
            Open
          </MenuItem>
          <MenuDivider />
          <MenuItem
            icon={<ExternalLink size={14} strokeWidth={1.75} aria-hidden />}
            onClick={() => {
              const { selection: target } = rowMenu;
              setRowMenu(null);
              openInHubSpot(target.kind, target.id);
            }}
          >
            Open in HubSpot
          </MenuItem>
          <MenuItem
            icon={<Link2 size={14} strokeWidth={1.75} aria-hidden />}
            onClick={() => {
              const { selection: target } = rowMenu;
              setRowMenu(null);
              copyHubSpotLink(target.kind, target.id);
            }}
          >
            Copy HubSpot link
          </MenuItem>
          <MenuDivider />
          <MenuItem
            icon={
              tracked.some(
                (item) =>
                  item.key === trackedKey(rowMenu.selection.kind, rowMenu.selection.id),
              ) ? (
                <BookmarkCheck size={14} strokeWidth={1.75} aria-hidden />
              ) : (
                <Bookmark size={14} strokeWidth={1.75} aria-hidden />
              )
            }
            onClick={() => {
              const menu = rowMenu;
              setRowMenu(null);
              const key = trackedKey(menu.selection.kind, menu.selection.id);
              if (tracked.some((item) => item.key === key)) {
                persist(untrackThread(tracked, key));
              } else if (menu.thread) {
                toggleTrackThread(menu.thread);
              } else {
                const target = menu.selection;
                void fetchEmailsFor(target.kind, target.id)
                  .catch(() => [] as CrmEmail[])
                  .then((fresh) =>
                    persist(trackThread(tracked, target, fresh, Date.now())),
                  );
              }
            }}
          >
            {tracked.some(
              (item) => item.key === trackedKey(rowMenu.selection.kind, rowMenu.selection.id),
            )
              ? rowMenu.source === "tracked"
                ? "Untrack"
                : "Untrack thread"
              : "Track thread"}
          </MenuItem>
        </ContextMenu>
      ) : null}
    </section>
  );
}
