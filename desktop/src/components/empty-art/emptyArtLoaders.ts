// Lazy loaders, one chunk per state (about 8 KB each). The art is only fetched when a state first renders.
export const EMPTY_ART_LOADERS = {
  "connect-google": () => import("./art/connect-google"),
  "syncing": () => import("./art/syncing"),
  "refresh-error": () => import("./art/refresh-error"),
  "auth-expired": () => import("./art/auth-expired"),
  "offline": () => import("./art/offline"),
  "inbox-empty": () => import("./art/inbox-empty"),
  "caught-up": () => import("./art/caught-up"),
  "waiting": () => import("./art/waiting"),
  "snoozed": () => import("./art/snoozed"),
  "scheduled": () => import("./art/scheduled"),
  "feed": () => import("./art/feed"),
  "paper-trail": () => import("./art/paper-trail"),
  "drafts": () => import("./art/drafts"),
  "archive": () => import("./art/archive"),
  "trash": () => import("./art/trash"),
  "spam": () => import("./art/spam"),
  "label-empty": () => import("./art/label-empty"),
  "no-matches": () => import("./art/no-matches"),
  "nothing-selected": () => import("./art/nothing-selected"),
  "no-attachments": () => import("./art/no-attachments"),
  "teammates": () => import("./art/teammates"),
  "no-shortcuts": () => import("./art/no-shortcuts"),
} as const satisfies Record<string, () => Promise<{ default: string }>>;

export type EmptyArtName = keyof typeof EMPTY_ART_LOADERS;

/** States that have an idle loop (the `loop` prop only does anything for these). */
export const EMPTY_ART_LOOPS: ReadonlySet<EmptyArtName> = new Set<EmptyArtName>([
  "syncing", "offline", "refresh-error", "snoozed", "scheduled", "teammates", "nothing-selected", "drafts", "no-matches",
]);
