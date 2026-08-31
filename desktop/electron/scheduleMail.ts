import { scheduleConfig } from "./config.js";

const TIMEOUT_MS = 20_000;

export type ScheduleIngestPayload = {
  draftId: string;
  sendAt: string;
  refreshToken: string;
};

export type ScheduleIngestResult = {
  ok: boolean;
  id?: string;
  sendAt?: string;
  status?: number;
  error?: string;
};

export async function postScheduleIngest(payload: ScheduleIngestPayload): Promise<ScheduleIngestResult> {
  const base = scheduleConfig.workerURL();
  const key = scheduleConfig.ingestKey();
  if (!base || !key) {
    return { ok: false, error: "Scheduled send is not configured." };
  }

  const draftId = payload.draftId.trim();
  const refreshToken = payload.refreshToken.trim();
  const sendAt = payload.sendAt.trim();
  if (!draftId || !refreshToken || !sendAt) {
    return { ok: false, error: "Missing schedule fields." };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${base}/schedule`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({ draftId, sendAt, refreshToken }),
      signal: controller.signal,
      redirect: "error",
    });
    const text = await response.text();
    let body: { id?: string; sendAt?: string; error?: string } = {};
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
    return { ok: true, id: body.id, sendAt: body.sendAt ?? sendAt, status: response.status };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return { ok: false, error: "Scheduler did not respond in time." };
    }
    return { ok: false, error: "Could not reach the schedule worker." };
  } finally {
    clearTimeout(timer);
  }
}

export async function deleteScheduleIngest(scheduleId: string): Promise<ScheduleIngestResult> {
  const base = scheduleConfig.workerURL();
  const key = scheduleConfig.ingestKey();
  if (!base || !key) {
    return { ok: false, error: "Scheduled send is not configured." };
  }
  const id = scheduleId.trim();
  if (!id) return { ok: false, error: "Missing schedule id." };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${base}/schedule/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${key}` },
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
