import { timedFetch } from "./fetchTimeout.js";
const BASE = "https://api.ticktick.com/open/v1";
const TIMEOUT_MS = 20_000;

export type TickTickProject = {
  id: string;
  name: string;
};

export type TickTickTag = {
  name: string;
  label: string;
  color: string;
};

export type TickTickStatus = {
  configured: boolean;
};

export type TickTickCreateInput = {
  title: string;
  projectId: string;
  content: string;
  dueDate?: string;
  timeZone?: string;
  tags?: string[];
};

export type TickTickCreateResult = {
  id: string;
  title: string;
  url: string;
};

type FetchLike = typeof fetch;

class TickTickError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TickTickError";
  }
}

export function allowedTickTickUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    return parsed.hostname === "ticktick.com" || parsed.hostname === "www.ticktick.com" || parsed.hostname === "developer.ticktick.com";
  } catch {
    return false;
  }
}

export function ticktickTaskUrl(projectId: string, taskId: string): string {
  if (!projectId || !taskId) return "https://ticktick.com/webapp/";
  return `https://ticktick.com/webapp/#p/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}`;
}

async function loadToken(): Promise<string | null> {
  const { ticktickTokenStore } = await import("./ticktickToken.js");
  return ticktickTokenStore.load();
}

async function ticktickFetch(path: string, init: RequestInit, fetchImpl: FetchLike, token: string): Promise<Response> {
  const response = await fetchImpl(`${BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status === 401 || response.status === 403) {
    throw new TickTickError("TickTick rejected the token. Create a new token in TickTick and paste it again.");
  }
  if (!response.ok) {
    throw new TickTickError(`TickTick request failed (${response.status}).`);
  }
  return response;
}

const DUE_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{4}$/;

export function ticktickDueDateOk(value: string): boolean {
  return DUE_DATE.test(value);
}

function asTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const name = item.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

function asTagRows(value: unknown): TickTickTag[] {
  if (!Array.isArray(value)) return [];
  const out: TickTickTag[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as { name?: unknown; label?: unknown; color?: unknown };
    const name = typeof row.name === "string" ? row.name.trim() : "";
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const label = typeof row.label === "string" && row.label.trim() ? row.label.trim() : name;
    const color = typeof row.color === "string" ? row.color.trim() : "";
    out.push({ name, label, color });
  }
  return out;
}

function asProjects(value: unknown): TickTickProject[] {
  if (!Array.isArray(value)) return [];
  const out: TickTickProject[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as { id?: unknown; name?: unknown; closed?: unknown; kind?: unknown };
    if (typeof row.id !== "string" || !row.id.trim()) continue;
    if (row.closed === true) continue;
    if (row.kind && row.kind !== "TASK") continue;
    const name = typeof row.name === "string" && row.name.trim() ? row.name.trim() : "List";
    out.push({ id: row.id.trim(), name });
  }
  return out;
}

export async function ticktickStatus(): Promise<TickTickStatus> {
  return { configured: Boolean(await loadToken()) };
}

export async function setTickTickToken(token: string, fetchImpl: FetchLike = timedFetch as FetchLike): Promise<TickTickStatus> {
  const trimmed = token.trim();
  const { ticktickTokenStore } = await import("./ticktickToken.js");
  if (!trimmed) {
    ticktickTokenStore.clear();
    return { configured: false };
  }
  await listTickTickProjects(fetchImpl, trimmed);
  ticktickTokenStore.save(trimmed);
  return { configured: true };
}

export async function clearTickTickToken(): Promise<TickTickStatus> {
  const { ticktickTokenStore } = await import("./ticktickToken.js");
  ticktickTokenStore.clear();
  return { configured: false };
}

export async function listTickTickProjects(fetchImpl: FetchLike = timedFetch as FetchLike, token?: string): Promise<TickTickProject[]> {
  const bearer = token ?? (await loadToken());
  if (!bearer) throw new TickTickError("Paste a TickTick token in Settings → Plugins.");
  const response = await ticktickFetch("/project", { method: "GET" }, fetchImpl, bearer);
  const payload = (await response.json().catch(() => null)) as unknown;
  return asProjects(payload);
}

export async function listTickTickTags(fetchImpl: FetchLike = timedFetch as FetchLike, token?: string): Promise<TickTickTag[]> {
  const bearer = token ?? (await loadToken());
  if (!bearer) throw new TickTickError("Paste a TickTick token in Settings → Plugins.");
  const response = await ticktickFetch("/tag", { method: "GET" }, fetchImpl, bearer);
  const payload = (await response.json().catch(() => null)) as unknown;
  return asTagRows(payload);
}

export async function createTickTickTask(
  input: TickTickCreateInput,
  fetchImpl: FetchLike = timedFetch as FetchLike,
  token?: string,
): Promise<TickTickCreateResult> {
  const title = input.title.trim();
  const projectId = input.projectId.trim();
  if (!title) throw new TickTickError("Enter a task title.");
  if (!projectId) throw new TickTickError("Pick a TickTick list.");
  const bearer = token ?? (await loadToken());
  if (!bearer) throw new TickTickError("Paste a TickTick token in Settings → Plugins.");
  const dueDate = input.dueDate?.trim() ?? "";
  if (dueDate && !ticktickDueDateOk(dueDate)) throw new TickTickError("Pick a valid due date.");
  const tags = asTags(input.tags);
  const timeZone = input.timeZone?.trim() ?? "";
  const body: Record<string, unknown> = {
    title,
    projectId,
    content: input.content.trim(),
  };
  if (dueDate) {
    body.dueDate = dueDate;
    body.startDate = dueDate;
    body.isAllDay = true;
    if (timeZone) body.timeZone = timeZone;
  }
  if (tags.length) body.tags = tags;
  const response = await ticktickFetch(
    "/task",
    {
      method: "POST",
      body: JSON.stringify(body),
    },
    fetchImpl,
    bearer,
  );
  const payload = (await response.json().catch(() => null)) as { id?: unknown; title?: unknown; projectId?: unknown } | null;
  const id = typeof payload?.id === "string" ? payload.id : "";
  const savedProject = typeof payload?.projectId === "string" && payload.projectId ? payload.projectId : projectId;
  return {
    id,
    title: typeof payload?.title === "string" && payload.title.trim() ? payload.title.trim() : title,
    url: ticktickTaskUrl(savedProject, id),
  };
}
