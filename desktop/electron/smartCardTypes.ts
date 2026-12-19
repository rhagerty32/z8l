/** Confidence for AI-extracted (“hard”) smart cards. */
export type SmartCardConfidence = "high" | "low";

/** Whether the thread shows the full card or only the slim fallback bar. */
export type SmartCardDisplay = "card" | "fallback";

export type SmartCardKind =
  | "drive"
  | "github"
  | "linear"
  | "figma"
  | "newsletter"
  | "order"
  | "flight"
  | "hotel"
  | "receipt"
  | "bill"
  | "travel"
  | "notes";

export type SmartCardBase = {
  kind: SmartCardKind;
  confidence: SmartCardConfidence;
  display: SmartCardDisplay;
};

export type DriveSmartCard = SmartCardBase & {
  kind: "drive";
  state: "edit-with-note" | "comment-no-note" | "view-no-note";
  brandLabel: string;
  eventLabel: string;
  fileName: string;
  fileMeta: string;
  sharerInitials: string;
  sharerName: string;
  permission: string;
  shareScope: string;
  note?: string;
  openUrl?: string;
};

export type GithubSmartCard = SmartCardBase & {
  kind: "github";
  state: "review-requested" | "commented" | "merged" | "closed";
  statusLabel: string;
  title: string;
  prNumber: string;
  repoPath: string;
  branchLine: string;
  actorInitials: string;
  actorName: string;
  actionLine: string;
  fileCount: string;
  additions: string;
  deletions: string;
  commentAuthor?: string;
  commentTime?: string;
  commentBody?: string;
};

export type LinearSmartCard = SmartCardBase & {
  kind: "linear";
  state: "status-changed" | "commented";
  headerKind: string;
  statusPill: string;
  issueId: string;
  title: string;
  actorInitials?: string;
  actorName?: string;
  moveFrom?: string;
  moveTo?: string;
  fields: { label: string; value: string }[];
  commentAuthor?: string;
  commentTime?: string;
  commentBody?: string;
};

export type FigmaSmartCard = SmartCardBase & {
  kind: "figma";
  state: "new-comment" | "you-replied" | "team-invite";
  fileTitle: string;
  frameLabel: string;
  frameName: string;
  actorInitials: string;
  actorName: string;
  commentTime: string;
  commentBody: string;
  /** Real Figma link from the email. The gallery sample has none. */
  openUrl?: string;
  /** Button label. Absent means "Open in Figma". */
  actionLabel?: string;
};

export type NewsletterSmartCard = SmartCardBase & {
  kind: "newsletter";
  state: "default" | "unsubscribed";
  publication: string;
  channelLabel: string;
  headline: string;
  preview: string;
  authorInitials: string;
  authorName: string;
  readTime: string;
  unsubscribedLabel?: string;
};

export type OrderSmartCard = SmartCardBase & {
  kind: "order";
  state: "ordered" | "shipped" | "delivered";
  retailer: string;
  orderId: string;
  statusLabel: string;
  arrival: string;
  thumbOverflow?: string;
  total: string;
  itemCount: string;
  steps: string[];
  primaryAction: string;
  secondaryAction?: string;
};

export type FlightSmartCard = SmartCardBase & {
  kind: "flight";
  state: "upcoming" | "check-in-open" | "delayed";
  airline: string;
  dateLabel: string;
  statusLabel: string;
  depCode: string;
  depTime: string;
  depCity: string;
  duration: string;
  arrCode: string;
  arrTime: string;
  arrCity: string;
  facts: { label: string; value: string }[];
  secondaryAction?: string;
  primaryAction: string;
};

export type HotelSmartCard = SmartCardBase & {
  kind: "hotel";
  state: "confirmed" | "canceled";
  brand: string;
  statusLabel: string;
  property: string;
  checkIn: string;
  checkOut: string;
  nights: string;
  confirmation: string;
};

export type HardMonogram = { initials: string; name: string; typeLabel: string };

export type ReceiptSmartCard = SmartCardBase & {
  kind: "receipt";
  state: "extracted" | "low-confidence";
  monogram: HardMonogram;
  amount: string;
  paidLabel: string;
  when: string;
  lines: string[];
  fallbackTitle?: string;
  fallbackSubtitle?: string;
};

export type BillSmartCard = SmartCardBase & {
  kind: "bill";
  state: "due" | "overdue" | "paid" | "low-confidence";
  monogram: HardMonogram;
  dueBadge: string;
  amount: string;
  dueLabel: string;
  dueDate: string;
  accountLine: string;
  periodLine: string;
  fallbackTitle?: string;
  fallbackSubtitle?: string;
};

export type NotesSmartCard = SmartCardBase & {
  kind: "notes";
  source: string;
  mark: string;
  meeting: string;
  when: string;
  summary: string;
  openUrl?: string;
};

export type TravelSmartCard = SmartCardBase & {
  kind: "travel";
  state: "extracted" | "low-confidence";
  monogram: HardMonogram;
  statusLabel: string;
  title: string;
  dateLine: string;
  meetLine: string;
  guestsLine: string;
  confirmation: string;
  fallbackTitle?: string;
  fallbackSubtitle?: string;
};

export type MessageSmartCard =
  | DriveSmartCard
  | GithubSmartCard
  | LinearSmartCard
  | FigmaSmartCard
  | NewsletterSmartCard
  | OrderSmartCard
  | FlightSmartCard
  | HotelSmartCard
  | ReceiptSmartCard
  | BillSmartCard
  | TravelSmartCard
  | NotesSmartCard;

export type MessageSmartCardFields = { smartCard?: MessageSmartCard };