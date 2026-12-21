import { relayConfig, scheduleConfig } from "./config.js";

export { scheduleIngestAmbiguous } from "./scheduleIngest.js";
import { validAccessToken } from "./oauth.js";

const TIMEOUT_MS = 20_000;

/** `/r/token` against a function URL must stay under that path, not the site root. */
function absoluteScheduleLink(base: string, path: string): string {
  const relative = path.startsWith("/") ? path.slice(1) : path;
  const root = base.endsWith("/") ? base : `${base}/`;
  return new URL(relative, root).toString();
}

export type ScheduleReviewMeta = {
  kind: "review";
  reviewerEmails: string[];
  version: number;
  senderEmail: string;
  label?: string;
  untilApproved?: boolean;
  quietHours?: {
    enabled: boolean;
    days: number[];
    start: string;
    end: string;
    timeZone: string;
  };
  previewThreadIds?: string[];
  idempotencyKey?: string;
};

export type ScheduleIngestPayload = {
  draftId: string;
  sendAt: string | null;
  refreshToken: string;
  /** Plain-send idempotency key. Review sends carry theirs inside `review`. */
  idempotencyKey?: string;
  /** Sender, so the worker can mail them if the scheduled send ultimately fails. */
  senderEmail?: string;
  review?: ScheduleReviewMeta;
};

export type ScheduleActionLink = {
  email: string;
  sendEarly: string;
  hold: string;
};

export type ScheduleIngestResult = {
  ok: boolean;
  id?: string;
  sendAt?: string | null;
  actionLinks?: ScheduleActionLink[];
  draftId?: string;
  replay?: boolean;
  status?: number;
  error?: string;
};

export type SchedulePatchBody = {
  sendAt?: string | null;
  state?: "scheduled" | "on_hold";
  previewThreadIds?: string[];
  reviewerEmails?: string[];
  version?: number;
  quietHours?: ScheduleReviewMeta["quietHours"];
  senderEmail?: string;
  untilApproved?: boolean;
  resetVotes?: boolean;
  releaseNow?: boolean;
  label?: string;
  sendEarlyVotes?: string[];
};

async function googleBearer(): Promise<string> {
  return validAccessToken();
}

function authHeaders(token: string, extra?: Record<string, string>): Record<string, string> {
  const relay = relayConfig.get();
  return {
    Authorization: `Bearer ${token}`,
    ...(relay ? { apikey: relay.anonKey } : {}),
    ...extra,
  };
}

export async function postScheduleIngest(payload: ScheduleIngestPayload): Promise<ScheduleIngestResult> {
  const base = scheduleConfig.workerURL();
  if (!base) {
    return { ok: false, error: "Scheduled send is not configured." };
  }
  let key: string;
  try {
    key = await googleBearer();
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Sign in with Google before scheduling." };
  }

  const draftId = payload.draftId.trim();
  const refreshToken = payload.refreshToken.trim();
  const sendAt = payload.sendAt?.trim() || null;
  if (!draftId || !refreshToken || (!sendAt && !payload.review?.untilApproved)) {
    return { ok: false, error: "Missing schedule fields." };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${base}/schedule`, {
      method: "POST",
      headers: authHeaders(key, { "Content-Type": "application/json" }),
      body: JSON.stringify({
        draftId,
        sendAt,
        refreshToken,
        ...(payload.senderEmail ? { senderEmail: payload.senderEmail } : {}),
        ...(payload.idempotencyKey && !payload.review
          ? { idempotencyKey: payload.idempotencyKey }
          : {}),
        ...(payload.review
          ? {
              kind: payload.review.kind,
              reviewerEmails: payload.review.reviewerEmails,
              version: payload.review.version,
              senderEmail: payload.review.senderEmail,
              label: payload.review.label,
              untilApproved: payload.review.untilApproved,
              quietHours: payload.review.quietHours,
              previewThreadIds: payload.review.previewThreadIds,
              idempotencyKey: payload.review.idempotencyKey,
            }
          : {}),
      }),
      signal: controller.signal,
      redirect: "error",
    });
    const text = await response.text();
    let body: {
      id?: string;
      sendAt?: string | null;
      draftId?: string;
      replay?: boolean;
      error?: string;
      actionLinks?: { email: string; sendEarly: string; hold: string }[];
    } = {};
    if (text) {
      try {
        body = JSON.parse(text) as typeof body;
      } catch {
        body = {};
      }
    }
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: body.error || `Scheduler returned ${response.status}.`,
      };
    }
    const actionLinks = (body.actionLinks ?? []).map((link) => ({
      email: link.email,
      sendEarly: absoluteScheduleLink(base, link.sendEarly),
      hold: absoluteScheduleLink(base, link.hold),
    }));
    return {
      ok: true,
      id: body.id,
      draftId: body.draftId,
      replay: body.replay === true,
      sendAt: body.sendAt === undefined ? sendAt : body.sendAt,
      actionLinks,
      status: response.status,
    };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return { ok: false, error: "Scheduler did not respond in time." };
    }
    return { ok: false, error: "Could not reach the schedule worker." };
  } finally {
    clearTimeout(timer);
  }
}

async function authed(path: string, method: string, body?: unknown): Promise<Response> {
  const base = scheduleConfig.workerURL();
  if (!base) throw new Error("Scheduled send is not configured.");
  const key = await googleBearer();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(`${base}${path}`, {
      method,
      headers: authHeaders(key, body === undefined ? {} : { "Content-Type": "application/json" }),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      redirect: "error",
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function patchScheduleIngest(scheduleId: string, patch: SchedulePatchBody): Promise<ScheduleIngestResult> {
  const id = scheduleId.trim();
  if (!id) return { ok: false, error: "Missing schedule id." };
  try {
    const response = await authed(`/schedule/${encodeURIComponent(id)}`, "PATCH", patch);
    const text = await response.text();
    let body: {
      error?: string;
      sendAt?: number | null;
      actionLinks?: { email: string; sendEarly: string; hold: string }[];
    } = {};
    if (text) {
      try {
        body = JSON.parse(text) as typeof body;
      } catch {
        body = {};
      }
    }
    if (!response.ok) return { ok: false, status: response.status, error: body.error || `Scheduler returned ${response.status}.` };
    const base = scheduleConfig.workerURL() || "";
    const sendAt = typeof body.sendAt === "number" ? new Date(body.sendAt).toISOString() : null;
    const actionLinks = (body.actionLinks ?? []).map((link) => ({
      email: link.email,
      sendEarly: base ? absoluteScheduleLink(base, link.sendEarly) : link.sendEarly,
      hold: base ? absoluteScheduleLink(base, link.hold) : link.hold,
    }));
    return { ok: true, id, sendAt, actionLinks, status: response.status };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return { ok: false, error: "Scheduler did not respond in time." };
    return { ok: false, error: error instanceof Error ? error.message : "Could not reach the schedule worker." };
  }
}

export async function getScheduleIngest(scheduleId: string): Promise<{ ok: boolean; record?: Record<string, unknown>; error?: string; status?: number }> {
  const id = scheduleId.trim();
  if (!id) return { ok: false, error: "Missing schedule id." };
  try {
    const response = await authed(`/schedule/${encodeURIComponent(id)}`, "GET");
    if (response.status === 404) return { ok: true, status: 404 };
    const text = await response.text();
    if (!response.ok) return { ok: false, status: response.status, error: `Scheduler returned ${response.status}.` };
    return { ok: true, record: text ? (JSON.parse(text) as Record<string, unknown>) : {}, status: response.status };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return { ok: false, error: "Scheduler did not respond in time." };
    return { ok: false, error: error instanceof Error ? error.message : "Could not reach the schedule worker." };
  }
}

export async function deleteScheduleIngest(scheduleId: string): Promise<ScheduleIngestResult> {
  const base = scheduleConfig.workerURL();
  if (!base) {
    return { ok: false, error: "Scheduled send is not configured." };
  }
  let key: string;
  try {
    key = await googleBearer();
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Sign in with Google before scheduling." };
  }
  const id = scheduleId.trim();
  if (!id) return { ok: false, error: "Missing schedule id." };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${base}/schedule/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: authHeaders(key),
      signal: controller.signal,
      redirect: "error",
    });
    if (!response.ok && response.status !== 404) {
      return { ok: false, status: response.status, error: `Scheduler returned ${response.status}.` };
    }
    return { ok: true, id, status: response.status };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return { ok: false, error: "Scheduler did not respond in time." };
    }
    return { ok: false, error: "Could not reach the schedule worker." };
  } finally {
    clearTimeout(timer);
  }
}
