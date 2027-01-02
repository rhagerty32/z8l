export type SyncErrorKind = "expired" | "offline" | "other";

const EXPIRED = /sign in again|refresh token|invalid_grant|reconnect|auth(?:entication)? expired|token expired|expired or revoked/i;
const OFFLINE = /network|offline|fetch failed|enotfound|econn|etimedout|timed out|internet|connection/i;

/** Which first-sync error card to show for the worker's error text. */
export function syncErrorKind(authError: string): SyncErrorKind {
  if (EXPIRED.test(authError)) return "expired";
  if (OFFLINE.test(authError)) return "offline";
  return "other";
}

export type AuthErrorCopy = {
  kind: SyncErrorKind;
  title: string;
  detail: string;
  /** The one useful next step, when there is one. */
  action: "reconnect" | "retry" | null;
  actionLabel: string | null;
  /** Sanitized machine code for a details disclosure — never raw payloads. */
  code: string | null;
};

function errorCode(raw: string): string | null {
  const json = raw.match(/"error"\s*:\s*"([a-z0-9_.-]+)"/i);
  if (json) return json[1];
  const bare = raw.match(/\b(invalid_grant|invalid_client|invalid_request|unauthorized_client|access_denied)\b/i);
  return bare ? bare[1].toLowerCase() : null;
}

/** Plain-language copy for a Google/auth failure. Raw JSON never reaches the UI. */
export function authErrorCopy(raw: string | null | undefined): AuthErrorCopy {
  const text = (raw ?? "").trim();
  const kind = syncErrorKind(text);
  const code = errorCode(text);
  if (kind === "expired") {
    return {
      kind,
      title: "Google sign-in expired",
      detail:
        "Google ended z8l’s access, so new mail is paused. Everything already on this Mac is still here — reconnect to resume syncing.",
      action: "reconnect",
      actionLabel: "Reconnect Google",
      code,
    };
  }
  if (/timed out|timeout/i.test(text)) {
    return {
      kind: "other",
      title: "Google sign-in timed out",
      detail: "The browser prompt wasn’t finished in time, so nothing changed. Try again when you’re ready.",
      action: "reconnect",
      actionLabel: "Try again",
      code,
    };
  }
  if (kind === "offline") {
    return {
      kind,
      title: "Can’t reach Google",
      detail: "z8l couldn’t connect to Google. Check your internet connection, then try again.",
      action: "retry",
      actionLabel: "Try again",
      code,
    };
  }
  if (/access_denied|denied|declined|cancel/i.test(text)) {
    return {
      kind,
      title: "Google sign-in didn’t finish",
      detail: "Access wasn’t granted, so z8l can’t sync yet. Try again and approve access to continue.",
      action: "reconnect",
      actionLabel: "Try again",
      code,
    };
  }
  // Already-human copy from our own code passes through; payloads and stack-ish text do not.
  const human = text && !/[{}<>]/.test(text) && text.length <= 160 && !/https?:\/\//.test(text);
  return {
    kind,
    title: "Google sync hit a snag",
    detail: human ? text : "Something went wrong talking to Google. Try again in a moment.",
    action: "retry",
    actionLabel: "Try again",
    code,
  };
}

/** Canceling a reconnect returns to the error card; canceling a first sign-in stays clean. */
export function authErrorAfterCancel(prior: string | null, signedIn: boolean): string | null {
  return signedIn ? prior : null;
}
