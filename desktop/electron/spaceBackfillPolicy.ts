import type { GmailThreadDetail } from "./gmailApi.js";

/**
 * What a Space's background history pass may fetch. Headers, snippets and attachment names only:
 * never "full", so no message body older than 7 days is written by Spaces and bodyCull.ts keeps
 * working exactly as before.
 */
export const SPACE_BACKFILL_DETAIL: GmailThreadDetail = "files";

/** Threads per Gmail page. Small, so each background step is short and yields to live mail. */
export const SPACE_BACKFILL_PAGE = 25;

/** Longest query the renderer may send. */
export const MAX_SPACE_QUERY = 1500;

export type SpaceBackfillPage = {
  ids: string[];
  /** Next page token; "" when the query is finished. */
  next: string;
  added: number;
  error?: string;
  /** Try this page again later (quota, network). */
  retry?: boolean;
  /** Nothing to do (preview, signed out). */
  skipped?: boolean;
};

export function spaceBackfillRequest(request: unknown): { query: string; pageToken?: string; light?: boolean } | null {
  if (!request || typeof request !== "object") return null;
  const { query, pageToken, light } = request as { query?: unknown; pageToken?: unknown; light?: unknown };
  if (typeof query !== "string") return null;
  const trimmed = query.trim();
  if (!trimmed || trimmed.length > MAX_SPACE_QUERY) return null;
  if (pageToken !== undefined && pageToken !== null && (typeof pageToken !== "string" || pageToken.length > 500)) return null;
  return { query: trimmed, ...(typeof pageToken === "string" && pageToken ? { pageToken } : {}), ...(light === true ? { light: true } : {}) };
}
