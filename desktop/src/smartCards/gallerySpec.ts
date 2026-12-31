/** Auto-generated from design spec/spec.json. Do not edit by hand. */
export type SmartCardGalleryEntry = {
  id: string;
  kind: string;
  state: string;
  theme: "light" | "dark";
  texts: string[];
  icons: string[];
  w: number;
  h: number;
};

export const SMART_CARD_GALLERY: SmartCardGalleryEntry[] = [
  {
    "id": "drive:edit-with-note:light",
    "kind": "drive",
    "state": "edit · with note",
    "theme": "light",
    "texts": [
      "Google Drive",
      "Shared with you",
      "Georgia lot rollout tracker",
      "Google Sheets · edited 2 hours ago",
      "CY",
      "Cooper Young",
      "shared with you",
      "Can edit",
      "Shared with you and 3 others",
      "Here’s the tracker for the Georgia rollout. Can you fill in the lot counts by Friday?",
      "Copy link",
      "Open"
    ],
    "icons": [
      "ci-link",
      "cs-pencil",
      "sp-external",
      "sp-sheet"
    ],
    "w": 620,
    "h": 268
  },
  {
    "id": "drive:comment-no-note:light",
    "kind": "drive",
    "state": "comment · no note",
    "theme": "light",
    "texts": [
      "Google Drive",
      "Shared with you",
      "Georgia lot rollout tracker",
      "Google Sheets · edited 2 hours ago",
      "CY",
      "Cooper Young",
      "shared with you",
      "Can comment",
      "Shared with you and 3 others",
      "Copy link",
      "Open"
    ],
    "icons": [
      "ci-link",
      "cs-quote",
      "sp-external",
      "sp-sheet"
    ],
    "w": 620,
    "h": 214
  },
  {
    "id": "drive:view-no-note:light",
    "kind": "drive",
    "state": "view · no note",
    "theme": "light",
    "texts": [
      "Google Drive",
      "Shared with you",
      "Georgia lot rollout tracker",
      "Google Sheets · edited 2 hours ago",
      "CY",
      "Cooper Young",
      "shared with you",
      "Can view",
      "Shared with you and 3 others",
      "Copy link",
      "Open"
    ],
    "icons": [
      "ci-link",
      "cs-eye",
      "sp-external",
      "sp-sheet"
    ],
    "w": 620,
    "h": 214
  },
  {
    "id": "drive:edit-with-note:dark",
    "kind": "drive",
    "state": "edit · with note",
    "theme": "dark",
    "texts": [
      "Google Drive",
      "Shared with you",
      "Georgia lot rollout tracker",
      "Google Sheets · edited 2 hours ago",
      "CY",
      "Cooper Young",
      "shared with you",
      "Can edit",
      "Shared with you and 3 others",
      "Here’s the tracker for the Georgia rollout. Can you fill in the lot counts by Friday?",
      "Copy link",
      "Open"
    ],
    "icons": [
      "ci-link",
      "cs-pencil",
      "sp-external",
      "sp-sheet"
    ],
    "w": 620,
    "h": 268
  },
  {
    "id": "drive:comment-no-note:dark",
    "kind": "drive",
    "state": "comment · no note",
    "theme": "dark",
    "texts": [
      "Google Drive",
      "Shared with you",
      "Georgia lot rollout tracker",
      "Google Sheets · edited 2 hours ago",
      "CY",
      "Cooper Young",
      "shared with you",
      "Can comment",
      "Shared with you and 3 others",
      "Copy link",
      "Open"
    ],
    "icons": [
      "ci-link",
      "cs-quote",
      "sp-external",
      "sp-sheet"
    ],
    "w": 620,
    "h": 214
  },
  {
    "id": "drive:view-no-note:dark",
    "kind": "drive",
    "state": "view · no note",
    "theme": "dark",
    "texts": [
      "Google Drive",
      "Shared with you",
      "Georgia lot rollout tracker",
      "Google Sheets · edited 2 hours ago",
      "CY",
      "Cooper Young",
      "shared with you",
      "Can view",
      "Shared with you and 3 others",
      "Copy link",
      "Open"
    ],
    "icons": [
      "ci-link",
      "cs-eye",
      "sp-external",
      "sp-sheet"
    ],
    "w": 620,
    "h": 214
  },
  {
    "id": "github:review-requested:light",
    "kind": "github",
    "state": "review requested",
    "theme": "light",
    "texts": [
      "GitHub",
      "Pull request",
      "Review requested",
      "Add citation schedule sync endpoint",
      "#482",
      "spot-parking/api",
      "rh/schedule-sync → main",
      "DS",
      "Dean Smith",
      "requested your review",
      "6 files",
      "+214",
      "−38",
      "View",
      "Approve"
    ],
    "icons": [
      "sp-check",
      "sp-external",
      "sp-file"
    ],
    "w": 620,
    "h": 228
  },
  {
    "id": "github:commented:light",
    "kind": "github",
    "state": "commented",
    "theme": "light",
    "texts": [
      "GitHub",
      "Pull request",
      "Open",
      "Add citation schedule sync endpoint",
      "#482",
      "spot-parking/api",
      "rh/schedule-sync → main",
      "DS",
      "Dean Smith",
      "commented",
      "6 files",
      "+214",
      "−38",
      "DS",
      "Dean Smith",
      "12 min ago",
      "Looks good overall. Can we add a test for the 30-day postmark rule before we merge?",
      "View",
      "Approve"
    ],
    "icons": [
      "sp-check",
      "sp-external",
      "sp-file"
    ],
    "w": 620,
    "h": 304
  },
  {
    "id": "github:merged:light",
    "kind": "github",
    "state": "merged",
    "theme": "light",
    "texts": [
      "GitHub",
      "Pull request",
      "Merged",
      "Add citation schedule sync endpoint",
      "#482",
      "spot-parking/api",
      "rh/schedule-sync → main",
      "DS",
      "Dean Smith",
      "merged into main",
      "6 files",
      "+214",
      "−38",
      "View on GitHub"
    ],
    "icons": [
      "sp-external",
      "sp-file"
    ],
    "w": 620,
    "h": 228
  },
  {
    "id": "github:closed:light",
    "kind": "github",
    "state": "closed",
    "theme": "light",
    "texts": [
      "GitHub",
      "Pull request",
      "Closed",
      "Add citation schedule sync endpoint",
      "#482",
      "spot-parking/api",
      "rh/schedule-sync → main",
      "DS",
      "Dean Smith",
      "closed without merging",
      "6 files",
      "+214",
      "−38",
      "View on GitHub"
    ],
    "icons": [
      "sp-external",
      "sp-file"
    ],
    "w": 620,
    "h": 228
  },
  {
    "id": "github:review-requested:dark",
    "kind": "github",
    "state": "review requested",
    "theme": "dark",
    "texts": [
      "GitHub",
      "Pull request",
      "Review requested",
      "Add citation schedule sync endpoint",
      "#482",
      "spot-parking/api",
      "rh/schedule-sync → main",
      "DS",
      "Dean Smith",
      "requested your review",
      "6 files",
      "+214",
      "−38",
      "View",
      "Approve"
    ],
    "icons": [
      "sp-check",
      "sp-external",
      "sp-file"
    ],
    "w": 620,
    "h": 228
  },
  {
    "id": "github:commented:dark",
    "kind": "github",
    "state": "commented",
    "theme": "dark",
    "texts": [
      "GitHub",
      "Pull request",
      "Open",
      "Add citation schedule sync endpoint",
      "#482",
      "spot-parking/api",
      "rh/schedule-sync → main",
      "DS",
      "Dean Smith",
      "commented",
      "6 files",
      "+214",
      "−38",
      "DS",
      "Dean Smith",
      "12 min ago",
      "Looks good overall. Can we add a test for the 30-day postmark rule before we merge?",
      "View",
      "Approve"
    ],
    "icons": [
      "sp-check",
      "sp-external",
      "sp-file"
    ],
    "w": 620,
    "h": 304
  },
  {
    "id": "github:merged:dark",
    "kind": "github",
    "state": "merged",
    "theme": "dark",
    "texts": [
      "GitHub",
      "Pull request",
      "Merged",
      "Add citation schedule sync endpoint",
      "#482",
      "spot-parking/api",
      "rh/schedule-sync → main",
      "DS",
      "Dean Smith",
      "merged into main",
      "6 files",
      "+214",
      "−38",
      "View on GitHub"
    ],
    "icons": [
      "sp-external",
      "sp-file"
    ],
    "w": 620,
    "h": 228
  },
  {
    "id": "github:closed:dark",
    "kind": "github",
    "state": "closed",
    "theme": "dark",
    "texts": [
      "GitHub",
      "Pull request",
      "Closed",
      "Add citation schedule sync endpoint",
      "#482",
      "spot-parking/api",
      "rh/schedule-sync → main",
      "DS",
      "Dean Smith",
      "closed without merging",
      "6 files",
      "+214",
      "−38",
      "View on GitHub"
    ],
    "icons": [
      "sp-external",
      "sp-file"
    ],
    "w": 620,
    "h": 228
  },
  {
    "id": "linear:status-changed:light",
    "kind": "linear",
    "state": "status changed",
    "theme": "light",
    "texts": [
      "Linear",
      "Status changed",
      "In Progress",
      "SPO-214",
      "Late fee posts before the postmark date",
      "CR",
      "Cayson Reed",
      "moved this from",
      "Todo",
      "In Progress",
      "Status",
      "In Progress",
      "Priority",
      "High",
      "Assignee",
      "RH",
      "Ryan Hagerty",
      "Cycle",
      "Cycle 42",
      "Open issue"
    ],
    "icons": [
      "sp-arrow-right",
      "sp-external",
      "sp-refresh"
    ],
    "w": 620,
    "h": 243
  },
  {
    "id": "linear:commented:light",
    "kind": "linear",
    "state": "commented",
    "theme": "light",
    "texts": [
      "Linear",
      "New comment",
      "In Review",
      "SPO-214",
      "Late fee posts before the postmark date",
      "Status",
      "In Review",
      "Priority",
      "High",
      "Assignee",
      "RH",
      "Ryan Hagerty",
      "Cycle",
      "Cycle 42",
      "CR",
      "Cayson Reed",
      "4 min ago",
      "Reproduced on staging. The postmark date arrives a day late, so the 30-day clock starts too early.",
      "Open issue"
    ],
    "icons": [
      "sp-external",
      "sp-refresh"
    ],
    "w": 620,
    "h": 308
  },
  {
    "id": "linear:status-changed:dark",
    "kind": "linear",
    "state": "status changed",
    "theme": "dark",
    "texts": [
      "Linear",
      "Status changed",
      "In Progress",
      "SPO-214",
      "Late fee posts before the postmark date",
      "CR",
      "Cayson Reed",
      "moved this from",
      "Todo",
      "In Progress",
      "Status",
      "In Progress",
      "Priority",
      "High",
      "Assignee",
      "RH",
      "Ryan Hagerty",
      "Cycle",
      "Cycle 42",
      "Open issue"
    ],
    "icons": [
      "sp-arrow-right",
      "sp-external",
      "sp-refresh"
    ],
    "w": 620,
    "h": 243
  },
  {
    "id": "linear:commented:dark",
    "kind": "linear",
    "state": "commented",
    "theme": "dark",
    "texts": [
      "Linear",
      "New comment",
      "In Review",
      "SPO-214",
      "Late fee posts before the postmark date",
      "Status",
      "In Review",
      "Priority",
      "High",
      "Assignee",
      "RH",
      "Ryan Hagerty",
      "Cycle",
      "Cycle 42",
      "CR",
      "Cayson Reed",
      "4 min ago",
      "Reproduced on staging. The postmark date arrives a day late, so the 30-day clock starts too early.",
      "Open issue"
    ],
    "icons": [
      "sp-external",
      "sp-refresh"
    ],
    "w": 620,
    "h": 308
  },
  {
    "id": "figma:new-comment:light",
    "kind": "figma",
    "state": "new comment",
    "theme": "light",
    "texts": [
      "Figma",
      "New comment",
      "z8l — Smart cards",
      "Frame · Bill card, dark",
      "Open in Figma",
      "CR",
      "Cayson Reed",
      "2 min ago",
      "The amount and the due date fight for attention. Could the due date sit under the amount instead?",
      "Reply to Cayson…",
      "Reply"
    ],
    "icons": [
      "cs-send",
      "sp-external"
    ],
    "w": 620,
    "h": 276
  },
  {
    "id": "figma:you-replied:light",
    "kind": "figma",
    "state": "you replied",
    "theme": "light",
    "texts": [
      "Figma",
      "New comment",
      "z8l — Smart cards",
      "Frame · Bill card, dark",
      "Open in Figma",
      "CR",
      "Cayson Reed",
      "2 min ago",
      "The amount and the due date fight for attention. Could the due date sit under the amount instead?",
      "You",
      "Good call, moved it. Take another look?",
      "Reply to Cayson…",
      "Reply"
    ],
    "icons": [
      "cs-send",
      "sp-external",
      "td-reply"
    ],
    "w": 620,
    "h": 306
  },
  {
    "id": "figma:new-comment:dark",
    "kind": "figma",
    "state": "new comment",
    "theme": "dark",
    "texts": [
      "Figma",
      "New comment",
      "z8l — Smart cards",
      "Frame · Bill card, dark",
      "Open in Figma",
      "CR",
      "Cayson Reed",
      "2 min ago",
      "The amount and the due date fight for attention. Could the due date sit under the amount instead?",
      "Reply to Cayson…",
      "Reply"
    ],
    "icons": [
      "cs-send",
      "sp-external"
    ],
    "w": 620,
    "h": 276
  },
  {
    "id": "figma:you-replied:dark",
    "kind": "figma",
    "state": "you replied",
    "theme": "dark",
    "texts": [
      "Figma",
      "New comment",
      "z8l — Smart cards",
      "Frame · Bill card, dark",
      "Open in Figma",
      "CR",
      "Cayson Reed",
      "2 min ago",
      "The amount and the due date fight for attention. Could the due date sit under the amount instead?",
      "You",
      "Good call, moved it. Take another look?",
      "Reply to Cayson…",
      "Reply"
    ],
    "icons": [
      "cs-send",
      "sp-external",
      "td-reply"
    ],
    "w": 620,
    "h": 306
  },
  {
    "id": "newsletter:default:light",
    "kind": "newsletter",
    "state": "default",
    "theme": "light",
    "texts": [
      "The Curb",
      "Newsletter · Substack",
      "Why cities now price curbs by the minute",
      "Three pilots show per-minute pricing cut double parking by a third without raising the average fare.",
      "MC",
      "Maya Chen",
      "· 7 min read",
      "Unsubscribe",
      "Read"
    ],
    "icons": [
      "cs-mail-x",
      "sp-note"
    ],
    "w": 620,
    "h": 200
  },
  {
    "id": "newsletter:unsubscribed:light",
    "kind": "newsletter",
    "state": "unsubscribed",
    "theme": "light",
    "texts": [
      "The Curb",
      "Newsletter · Substack",
      "Why cities now price curbs by the minute",
      "Three pilots show per-minute pricing cut double parking by a third without raising the average fare.",
      "MC",
      "Maya Chen",
      "· 7 min read",
      "Unsubscribed",
      "· Undo",
      "Read"
    ],
    "icons": [
      "sp-check",
      "sp-note"
    ],
    "w": 620,
    "h": 200
  },
  {
    "id": "newsletter:default:dark",
    "kind": "newsletter",
    "state": "default",
    "theme": "dark",
    "texts": [
      "The Curb",
      "Newsletter · Substack",
      "Why cities now price curbs by the minute",
      "Three pilots show per-minute pricing cut double parking by a third without raising the average fare.",
      "MC",
      "Maya Chen",
      "· 7 min read",
      "Unsubscribe",
      "Read"
    ],
    "icons": [
      "cs-mail-x",
      "sp-note"
    ],
    "w": 620,
    "h": 200
  },
  {
    "id": "newsletter:unsubscribed:dark",
    "kind": "newsletter",
    "state": "unsubscribed",
    "theme": "dark",
    "texts": [
      "The Curb",
      "Newsletter · Substack",
      "Why cities now price curbs by the minute",
      "Three pilots show per-minute pricing cut double parking by a third without raising the average fare.",
      "MC",
      "Maya Chen",
      "· 7 min read",
      "Unsubscribed",
      "· Undo",
      "Read"
    ],
    "icons": [
      "sp-check",
      "sp-note"
    ],
    "w": 620,
    "h": 200
  },
  {
    "id": "order:ordered:light",
    "kind": "order",
    "state": "ordered",
    "theme": "light",
    "texts": [
      "Target",
      "Order 102-4479-8811",
      "Ordered",
      "Arrives Mon, Dec 22",
      "+2",
      "$84.37",
      "5 items",
      "Ordered",
      "Shipped",
      "Out for delivery",
      "Delivered",
      "View order",
      "Track package"
    ],
    "icons": [
      "sp-arrow-up-right"
    ],
    "w": 620,
    "h": 237
  },
  {
    "id": "order:shipped:light",
    "kind": "order",
    "state": "shipped",
    "theme": "light",
    "texts": [
      "Target",
      "Order 102-4479-8811",
      "Shipped",
      "Arriving Thursday, Dec 18",
      "+2",
      "$84.37",
      "5 items",
      "Ordered",
      "Shipped",
      "Out for delivery",
      "Delivered",
      "View order",
      "Track package"
    ],
    "icons": [
      "sp-arrow-up-right"
    ],
    "w": 620,
    "h": 237
  },
  {
    "id": "order:delivered:light",
    "kind": "order",
    "state": "delivered",
    "theme": "light",
    "texts": [
      "Target",
      "Order 102-4479-8811",
      "Delivered",
      "Delivered today at 2:14 PM",
      "+2",
      "$84.37",
      "5 items",
      "Ordered",
      "Shipped",
      "Out for delivery",
      "Delivered",
      "View order"
    ],
    "icons": [
      "sp-external"
    ],
    "w": 620,
    "h": 237
  },
  {
    "id": "order:ordered:dark",
    "kind": "order",
    "state": "ordered",
    "theme": "dark",
    "texts": [
      "Target",
      "Order 102-4479-8811",
      "Ordered",
      "Arrives Mon, Dec 22",
      "+2",
      "$84.37",
      "5 items",
      "Ordered",
      "Shipped",
      "Out for delivery",
      "Delivered",
      "View order",
      "Track package"
    ],
    "icons": [
      "sp-arrow-up-right"
    ],
    "w": 620,
    "h": 237
  },
  {
    "id": "order:shipped:dark",
    "kind": "order",
    "state": "shipped",
    "theme": "dark",
    "texts": [
      "Target",
      "Order 102-4479-8811",
      "Shipped",
      "Arriving Thursday, Dec 18",
      "+2",
      "$84.37",
      "5 items",
      "Ordered",
      "Shipped",
      "Out for delivery",
      "Delivered",
      "View order",
      "Track package"
    ],
    "icons": [
      "sp-arrow-up-right"
    ],
    "w": 620,
    "h": 237
  },
  {
    "id": "order:delivered:dark",
    "kind": "order",
    "state": "delivered",
    "theme": "dark",
    "texts": [
      "Target",
      "Order 102-4479-8811",
      "Delivered",
      "Delivered today at 2:14 PM",
      "+2",
      "$84.37",
      "5 items",
      "Ordered",
      "Shipped",
      "Out for delivery",
      "Delivered",
      "View order"
    ],
    "icons": [
      "sp-external"
    ],
    "w": 620,
    "h": 237
  },
  {
    "id": "flight:upcoming:light",
    "kind": "flight",
    "state": "upcoming",
    "theme": "light",
    "texts": [
      "United Airlines",
      "Fri, Dec 19",
      "On time",
      "DEN",
      "7:15 AM",
      "Denver",
      "2h 43m · nonstop",
      "SFO",
      "8:58 AM",
      "San Francisco",
      "Flight",
      "UA 1532",
      "Confirmation",
      "K7Q2MX",
      "Gate",
      "—",
      "Seat",
      "14C",
      "Boards",
      "6:35 AM",
      "Add to calendar",
      "View trip"
    ],
    "icons": [
      "sp-arrow-right",
      "sp-calendar",
      "sp-external"
    ],
    "w": 620,
    "h": 261
  },
  {
    "id": "flight:check-in-open:light",
    "kind": "flight",
    "state": "check-in open",
    "theme": "light",
    "texts": [
      "United Airlines",
      "Fri, Dec 19",
      "Check-in open",
      "DEN",
      "7:15 AM",
      "Denver",
      "2h 43m · nonstop",
      "SFO",
      "8:58 AM",
      "San Francisco",
      "Flight",
      "UA 1532",
      "Confirmation",
      "K7Q2MX",
      "Gate",
      "B32",
      "Seat",
      "14C",
      "Boards",
      "6:35 AM",
      "Add to calendar",
      "Check in"
    ],
    "icons": [
      "sp-arrow-right",
      "sp-calendar",
      "sp-check"
    ],
    "w": 620,
    "h": 261
  },
  {
    "id": "flight:delayed:light",
    "kind": "flight",
    "state": "delayed",
    "theme": "light",
    "texts": [
      "United Airlines",
      "Fri, Dec 19",
      "Delayed 35 min",
      "DEN",
      "7:15",
      "7:50 AM",
      "Denver",
      "2h 43m · nonstop",
      "SFO",
      "8:58",
      "9:33 AM",
      "San Francisco",
      "Flight",
      "UA 1532",
      "Confirmation",
      "K7Q2MX",
      "Gate",
      "B32",
      "Seat",
      "14C",
      "Boards",
      "7:10 AM",
      "Add to calendar",
      "View trip"
    ],
    "icons": [
      "sp-arrow-right",
      "sp-calendar",
      "sp-external"
    ],
    "w": 620,
    "h": 261
  },
  {
    "id": "flight:upcoming:dark",
    "kind": "flight",
    "state": "upcoming",
    "theme": "dark",
    "texts": [
      "United Airlines",
      "Fri, Dec 19",
      "On time",
      "DEN",
      "7:15 AM",
      "Denver",
      "2h 43m · nonstop",
      "SFO",
      "8:58 AM",
      "San Francisco",
      "Flight",
      "UA 1532",
      "Confirmation",
      "K7Q2MX",
      "Gate",
      "—",
      "Seat",
      "14C",
      "Boards",
      "6:35 AM",
      "Add to calendar",
      "View trip"
    ],
    "icons": [
      "sp-arrow-right",
      "sp-calendar",
      "sp-external"
    ],
    "w": 620,
    "h": 261
  },
  {
    "id": "flight:check-in-open:dark",
    "kind": "flight",
    "state": "check-in open",
    "theme": "dark",
    "texts": [
      "United Airlines",
      "Fri, Dec 19",
      "Check-in open",
      "DEN",
      "7:15 AM",
      "Denver",
      "2h 43m · nonstop",
      "SFO",
      "8:58 AM",
      "San Francisco",
      "Flight",
      "UA 1532",
      "Confirmation",
      "K7Q2MX",
      "Gate",
      "B32",
      "Seat",
      "14C",
      "Boards",
      "6:35 AM",
      "Add to calendar",
      "Check in"
    ],
    "icons": [
      "sp-arrow-right",
      "sp-calendar",
      "sp-check"
    ],
    "w": 620,
    "h": 261
  },
  {
    "id": "flight:delayed:dark",
    "kind": "flight",
    "state": "delayed",
    "theme": "dark",
    "texts": [
      "United Airlines",
      "Fri, Dec 19",
      "Delayed 35 min",
      "DEN",
      "7:15",
      "7:50 AM",
      "Denver",
      "2h 43m · nonstop",
      "SFO",
      "8:58",
      "9:33 AM",
      "San Francisco",
      "Flight",
      "UA 1532",
      "Confirmation",
      "K7Q2MX",
      "Gate",
      "B32",
      "Seat",
      "14C",
      "Boards",
      "7:10 AM",
      "Add to calendar",
      "View trip"
    ],
    "icons": [
      "sp-arrow-right",
      "sp-calendar",
      "sp-external"
    ],
    "w": 620,
    "h": 261
  },
  {
    "id": "hotel:confirmed:light",
    "kind": "hotel",
    "state": "confirmed",
    "theme": "light",
    "texts": [
      "Marriott",
      "Reservation",
      "Confirmed",
      "Austin Marriott Downtown",
      "Check-in",
      "Mon, Jan 12",
      "Check-out",
      "Thu, Jan 15",
      "Nights",
      "3",
      "Confirmation",
      "83920417",
      "304 E Cesar Chavez St, Austin, TX",
      "Add to calendar",
      "Directions"
    ],
    "icons": [
      "ci-map-pin",
      "sp-calendar",
      "sp-tag"
    ],
    "w": 620,
    "h": 268
  },
  {
    "id": "hotel:canceled:light",
    "kind": "hotel",
    "state": "canceled",
    "theme": "light",
    "texts": [
      "Marriott",
      "Reservation",
      "Canceled",
      "Austin Marriott Downtown",
      "Check-in",
      "Mon, Jan 12",
      "Check-out",
      "Thu, Jan 15",
      "Nights",
      "3",
      "Confirmation",
      "83920417",
      "304 E Cesar Chavez St, Austin, TX",
      "Refund of $612.48 to Visa •• 4021",
      "View details"
    ],
    "icons": [
      "ci-map-pin",
      "sp-check",
      "sp-external",
      "sp-tag"
    ],
    "w": 620,
    "h": 293
  },
  {
    "id": "hotel:confirmed:dark",
    "kind": "hotel",
    "state": "confirmed",
    "theme": "dark",
    "texts": [
      "Marriott",
      "Reservation",
      "Confirmed",
      "Austin Marriott Downtown",
      "Check-in",
      "Mon, Jan 12",
      "Check-out",
      "Thu, Jan 15",
      "Nights",
      "3",
      "Confirmation",
      "83920417",
      "304 E Cesar Chavez St, Austin, TX",
      "Add to calendar",
      "Directions"
    ],
    "icons": [
      "ci-map-pin",
      "sp-calendar",
      "sp-tag"
    ],
    "w": 620,
    "h": 268
  },
  {
    "id": "hotel:canceled:dark",
    "kind": "hotel",
    "state": "canceled",
    "theme": "dark",
    "texts": [
      "Marriott",
      "Reservation",
      "Canceled",
      "Austin Marriott Downtown",
      "Check-in",
      "Mon, Jan 12",
      "Check-out",
      "Thu, Jan 15",
      "Nights",
      "3",
      "Confirmation",
      "83920417",
      "304 E Cesar Chavez St, Austin, TX",
      "Refund of $612.48 to Visa •• 4021",
      "View details"
    ],
    "icons": [
      "ci-map-pin",
      "sp-check",
      "sp-external",
      "sp-tag"
    ],
    "w": 620,
    "h": 293
  },
  {
    "id": "receipt:extracted:light",
    "kind": "receipt",
    "state": "extracted",
    "theme": "light",
    "texts": [
      "LO",
      "Little Owl Coffee",
      "Receipt",
      "$14.75",
      "Paid",
      "Tue, Dec 15 · 8:12 AM",
      "Oat latte, large",
      "$6.25",
      "Breakfast burrito",
      "$8.50",
      "Total · Visa •• 4021",
      "$14.75",
      "Extracted",
      "·",
      "View original",
      "Add to Receipts"
    ],
    "icons": [
      "label-tag",
      "lc-scan-line"
    ],
    "w": 620,
    "h": 255
  },
  {
    "id": "receipt:low-confidence:light",
    "kind": "receipt",
    "state": "low confidence",
    "theme": "light",
    "texts": [
      "Looks like a receipt from Little Owl Coffee · $14.75",
      "Not sure enough to show a card, so the original email is below",
      "Show card"
    ],
    "icons": [
      "lc-scan-line",
      "sp-x"
    ],
    "w": 620,
    "h": 55
  },
  {
    "id": "receipt:extracted:dark",
    "kind": "receipt",
    "state": "extracted",
    "theme": "dark",
    "texts": [
      "LO",
      "Little Owl Coffee",
      "Receipt",
      "$14.75",
      "Paid",
      "Tue, Dec 15 · 8:12 AM",
      "Oat latte, large",
      "$6.25",
      "Breakfast burrito",
      "$8.50",
      "Total · Visa •• 4021",
      "$14.75",
      "Extracted",
      "·",
      "View original",
      "Add to Receipts"
    ],
    "icons": [
      "label-tag",
      "lc-scan-line"
    ],
    "w": 620,
    "h": 255
  },
  {
    "id": "receipt:low-confidence:dark",
    "kind": "receipt",
    "state": "low confidence",
    "theme": "dark",
    "texts": [
      "Looks like a receipt from Little Owl Coffee · $14.75",
      "Not sure enough to show a card, so the original email is below",
      "Show card"
    ],
    "icons": [
      "lc-scan-line",
      "sp-x"
    ],
    "w": 620,
    "h": 55
  },
  {
    "id": "bill:due:light",
    "kind": "bill",
    "state": "due",
    "theme": "light",
    "texts": [
      "FR",
      "Front Range Water",
      "Bill",
      "Due in 20 days",
      "$86.40",
      "Due",
      "Mon, Jan 5",
      "Account •• 7731",
      "Residential water and sewer",
      "Nov 1 – Nov 30",
      "service period",
      "Extracted",
      "·",
      "View original",
      "Pay $86.40"
    ],
    "icons": [
      "lc-scan-line",
      "sp-arrow-up-right",
      "sp-calendar",
      "sp-tag"
    ],
    "w": 620,
    "h": 212
  },
  {
    "id": "bill:overdue:light",
    "kind": "bill",
    "state": "overdue",
    "theme": "light",
    "texts": [
      "FR",
      "Front Range Water",
      "Bill",
      "Overdue 3 days",
      "$86.40",
      "Due",
      "Fri, Dec 12",
      "Account •• 7731",
      "Residential water and sewer",
      "Nov 1 – Nov 30",
      "service period",
      "Extracted",
      "·",
      "View original",
      "Pay $86.40"
    ],
    "icons": [
      "lc-scan-line",
      "sp-arrow-up-right",
      "sp-calendar",
      "sp-tag"
    ],
    "w": 620,
    "h": 212
  },
  {
    "id": "bill:paid:light",
    "kind": "bill",
    "state": "paid",
    "theme": "light",
    "texts": [
      "FR",
      "Front Range Water",
      "Bill",
      "Paid Dec 16",
      "$86.40",
      "Paid",
      "Wed, Dec 16",
      "Account •• 7731",
      "Residential water and sewer",
      "Nov 1 – Nov 30",
      "service period",
      "Extracted",
      "·",
      "View original",
      "View receipt"
    ],
    "icons": [
      "lc-scan-line",
      "sp-calendar",
      "sp-external",
      "sp-tag"
    ],
    "w": 620,
    "h": 212
  },
  {
    "id": "bill:low-confidence:light",
    "kind": "bill",
    "state": "low confidence",
    "theme": "light",
    "texts": [
      "Looks like a bill from Front Range Water · $86.40 due Jan 5",
      "Not sure enough to show a card, so the original email is below",
      "Show card"
    ],
    "icons": [
      "lc-scan-line",
      "sp-x"
    ],
    "w": 620,
    "h": 55
  },
  {
    "id": "bill:due:dark",
    "kind": "bill",
    "state": "due",
    "theme": "dark",
    "texts": [
      "FR",
      "Front Range Water",
      "Bill",
      "Due in 20 days",
      "$86.40",
      "Due",
      "Mon, Jan 5",
      "Account •• 7731",
      "Residential water and sewer",
      "Nov 1 – Nov 30",
      "service period",
      "Extracted",
      "·",
      "View original",
      "Pay $86.40"
    ],
    "icons": [
      "lc-scan-line",
      "sp-arrow-up-right",
      "sp-calendar",
      "sp-tag"
    ],
    "w": 620,
    "h": 212
  },
  {
    "id": "bill:overdue:dark",
    "kind": "bill",
    "state": "overdue",
    "theme": "dark",
    "texts": [
      "FR",
      "Front Range Water",
      "Bill",
      "Overdue 3 days",
      "$86.40",
      "Due",
      "Fri, Dec 12",
      "Account •• 7731",
      "Residential water and sewer",
      "Nov 1 – Nov 30",
      "service period",
      "Extracted",
      "·",
      "View original",
      "Pay $86.40"
    ],
    "icons": [
      "lc-scan-line",
      "sp-arrow-up-right",
      "sp-calendar",
      "sp-tag"
    ],
    "w": 620,
    "h": 212
  },
  {
    "id": "bill:paid:dark",
    "kind": "bill",
    "state": "paid",
    "theme": "dark",
    "texts": [
      "FR",
      "Front Range Water",
      "Bill",
      "Paid Dec 16",
      "$86.40",
      "Paid",
      "Wed, Dec 16",
      "Account •• 7731",
      "Residential water and sewer",
      "Nov 1 – Nov 30",
      "service period",
      "Extracted",
      "·",
      "View original",
      "View receipt"
    ],
    "icons": [
      "lc-scan-line",
      "sp-calendar",
      "sp-external",
      "sp-tag"
    ],
    "w": 620,
    "h": 212
  },
  {
    "id": "bill:low-confidence:dark",
    "kind": "bill",
    "state": "low confidence",
    "theme": "dark",
    "texts": [
      "Looks like a bill from Front Range Water · $86.40 due Jan 5",
      "Not sure enough to show a card, so the original email is below",
      "Show card"
    ],
    "icons": [
      "lc-scan-line",
      "sp-x"
    ],
    "w": 620,
    "h": 55
  },
  {
    "id": "travel:extracted:light",
    "kind": "travel",
    "state": "extracted",
    "theme": "light",
    "texts": [
      "MC",
      "Moab Canyon Tours",
      "Booking",
      "Confirmed",
      "Arches sunrise hike",
      "Date",
      "Sat, Mar 7",
      "Meet at",
      "6:15 AM",
      "Guests",
      "2",
      "Booking",
      "MCT-5521",
      "Moab Information Center",
      "25 E Center St, Moab, UT",
      "Bring 2 liters of water and a headlamp",
      "Extracted",
      "·",
      "View original",
      "Directions",
      "Add to calendar"
    ],
    "icons": [
      "ci-map-pin",
      "lc-scan-line",
      "sp-calendar",
      "sp-info"
    ],
    "w": 620,
    "h": 268
  },
  {
    "id": "travel:low-confidence:light",
    "kind": "travel",
    "state": "low confidence",
    "theme": "light",
    "texts": [
      "Looks like a tour booking with Moab Canyon Tours · Sat, Mar 7",
      "Not sure enough to show a card, so the original email is below",
      "Show card"
    ],
    "icons": [
      "lc-scan-line",
      "sp-x"
    ],
    "w": 620,
    "h": 55
  },
  {
    "id": "travel:extracted:dark",
    "kind": "travel",
    "state": "extracted",
    "theme": "dark",
    "texts": [
      "MC",
      "Moab Canyon Tours",
      "Booking",
      "Confirmed",
      "Arches sunrise hike",
      "Date",
      "Sat, Mar 7",
      "Meet at",
      "6:15 AM",
      "Guests",
      "2",
      "Booking",
      "MCT-5521",
      "Moab Information Center",
      "25 E Center St, Moab, UT",
      "Bring 2 liters of water and a headlamp",
      "Extracted",
      "·",
      "View original",
      "Directions",
      "Add to calendar"
    ],
    "icons": [
      "ci-map-pin",
      "lc-scan-line",
      "sp-calendar",
      "sp-info"
    ],
    "w": 620,
    "h": 268
  },
  {
    "id": "travel:low-confidence:dark",
    "kind": "travel",
    "state": "low confidence",
    "theme": "dark",
    "texts": [
      "Looks like a tour booking with Moab Canyon Tours · Sat, Mar 7",
      "Not sure enough to show a card, so the original email is below",
      "Show card"
    ],
    "icons": [
      "lc-scan-line",
      "sp-x"
    ],
    "w": 620,
    "h": 55
  }
];

export const SMART_CARD_KINDS = ["drive","github","linear","figma","newsletter","order","flight","hotel","receipt","bill","travel"] as const;
