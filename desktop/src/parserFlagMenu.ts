import { pushActionToast } from "./actionToast";
import { desktopAPI, type ParserFlagSubmitPayload, type ParserFlagSubmitResult } from "./desktopApi";
import {
  PARSER_FLAG_CATEGORIES,
  PARSER_FLAG_CATEGORY_LABELS,
  type ParserFlagCategory,
  type ParserFlagSnapshot,
} from "./parserFlagCapture";

export const PARSER_FLAG_DESCRIPTION_MAX = 4000;

export const PARSER_FLAG_MENU = PARSER_FLAG_CATEGORIES.map((category, index) => ({
  category,
  label: PARSER_FLAG_CATEGORY_LABELS[category],
  hotkey: String(index + 1),
}));

export type ParserFlagMenuItem = (typeof PARSER_FLAG_MENU)[number];

/** Map an unchorded `1`–`6` key to a parser-flag category while the submenu is open. */
export function parserFlagCategoryFromHotkey(key: string): ParserFlagCategory | null {
  const item = PARSER_FLAG_MENU.find((row) => row.hotkey === key);
  return item?.category ?? null;
}

export function parserFlagNeedsNote(category: ParserFlagCategory): boolean {
  return category === "other";
}

/**
 * Categories 1–5 use the menu label as `description` (the DB requires a non-empty string).
 * `Other` needs the typed note; whitespace-only does not count.
 */
export function parserFlagDescription(category: ParserFlagCategory, note?: string | null): string | null {
  if (category === "other") {
    const trimmed = (note ?? "").trim();
    return trimmed ? trimmed : null;
  }
  return PARSER_FLAG_CATEGORY_LABELS[category];
}

export function parserFlagPayload(
  snapshot: ParserFlagSnapshot,
  category: ParserFlagCategory,
  description: string,
): ParserFlagSubmitPayload {
  return {
    ...snapshot,
    category,
    description,
  };
}

export function parserFlagErrorMessage(result: {
  error: string;
  offline?: boolean;
  unconfigured?: boolean;
}): string {
  if (result.offline) return "You're offline. Try again when you're connected.";
  if (result.unconfigured) return "Parser flags are not configured in this build.";
  if (/not signed in/i.test(result.error)) return "Sign in with Google to flag a parsing issue.";
  return result.error || "Couldn't save the flag.";
}

export type CommitParserFlagDeps = {
  submit?: (payload: ParserFlagSubmitPayload) => Promise<ParserFlagSubmitResult>;
  onError?: (message: string) => void;
};

function reportFlagError(message: string, onError?: (message: string) => void) {
  if (onError) {
    onError(message);
    return;
  }
  pushActionToast({ verb: message, undoable: false, tone: "error" });
}

/** INSERT the flag. A successful write shows a toast. A failed write shows an error toast. */
export async function commitParserFlag(
  snapshot: ParserFlagSnapshot,
  category: ParserFlagCategory,
  note: string | null | undefined,
  deps: CommitParserFlagDeps = {},
): Promise<boolean> {
  const description = parserFlagDescription(category, note);
  if (!description) {
    reportFlagError("Describe what looks wrong.", deps.onError);
    return false;
  }
  if ([...description].length > PARSER_FLAG_DESCRIPTION_MAX) {
    reportFlagError("Keep the description under 4,000 characters.", deps.onError);
    return false;
  }
  const submit = deps.submit ?? desktopAPI()?.submitParserFlag;
  if (!submit) {
    reportFlagError("Flagging needs the desktop app.", deps.onError);
    return false;
  }
  const payload = parserFlagPayload(snapshot, category, description);
  const result = await submit(payload).catch((err: unknown) => ({
    ok: false as const,
    error: err instanceof Error ? err.message : String(err),
  }));
  if (!result.ok) {
    reportFlagError(parserFlagErrorMessage(result), deps.onError);
    return false;
  }
  pushActionToast({ verb: "Flagged parsing issue", undoable: false });
  return true;
}
