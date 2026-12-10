import type { RelayConfig } from "./relayConfig.js";

/**
 * Spaces sync with Supabase. The app holds only public values (project URL, anon key). Signing in with
 * Google is the account: `spaces-session` turns the Google token into a one-hour JWT for the linked
 * Supabase Auth user. The solo Space tables are RLS `user_id = auth.uid()`; the Collaborative Spaces
 * tables are readable by active members of each shared Space (see sharedSpaces.ts).
 *
 * For solo Spaces only Space config travels (rules, thumbnail choice, pins, note, settings). Mail leaves
 * this Mac only for a Collaborative Space the user joined with consent, one checked message at a time,
 * through sharedSpaces.ts. Calendar events, topic indexes and backfill progress never leave this Mac.
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type SpacesCloudDeps = {
  config: RelayConfig | null;
  /** The signed-in Google account's email, or null when signed out. */
  account(): string | null;
  /** A fresh Google access token for that account. */
  accessToken(): Promise<string>;
  fetch: FetchLike;
  nowSec(): number;
};

export type SpacesCloudSession = { userId: string; email: string; jwt: string; expiresAt: number; hd?: string | null };

export type CloudResult<T> = ({ ok: true } & T) | { ok: false; error: string; offline?: boolean; unconfigured?: boolean };

/** Rows exactly as PostgREST returns them. The renderer sanitizes before use. */
export type SpaceRowWire = Record<string, unknown>;

const SESSION_SLACK_SEC = 120;
export const MAX_PUSH_ROWS = 500;

export function restUrlFor(config: RelayConfig): string {
  return config.functionsUrl.replace(/\/functions\/v1$/, "/rest/v1");
}

class CloudError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly offline = false,
  ) {
    super(message);
  }
}

export class SpacesCloud {
  private session: SpacesCloudSession | null = null;
  private inflight: Promise<SpacesCloudSession> | null = null;

  constructor(private readonly deps: SpacesCloudDeps) {}

  status(): { configured: boolean; signedIn: boolean; userId: string | null } {
    const account = this.deps.account();
    const live = this.session && account && this.session.email === account.toLowerCase() ? this.session : null;
    return { configured: Boolean(this.deps.config), signedIn: Boolean(account), userId: live?.userId ?? null };
  }

  /** Forget the cached JWT (sign-out, account switch, 401). */
  reset(): void {
    this.session = null;
    this.inflight = null;
  }

  private async ensureSession(): Promise<SpacesCloudSession> {
    const config = this.deps.config;
    if (!config) throw new CloudError("Spaces sync is not configured", 0);
    const account = this.deps.account()?.toLowerCase() ?? null;
    if (!account) throw new CloudError("Not signed in with Google", 401);
    const cached = this.session;
    if (cached && cached.email === account && cached.expiresAt - SESSION_SLACK_SEC > this.deps.nowSec()) return cached;
    this.inflight ??= (async () => {
      try {
        const token = await this.deps.accessToken();
        const response = await this.send(`${config.functionsUrl}/spaces-session`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, apikey: config.anonKey, "Content-Type": "application/json" },
          body: "{}",
        });
        const body = (await response.json()) as Partial<SpacesCloudSession>;
        if (
          typeof body.jwt !== "string" ||
          typeof body.userId !== "string" ||
          typeof body.email !== "string" ||
          typeof body.expiresAt !== "number"
        ) {
          throw new CloudError("Spaces session response was malformed", 502);
        }
        if (body.email.toLowerCase() !== account) throw new CloudError("Spaces session is for another account", 409);
        const hd = typeof body.hd === "string" ? body.hd.toLowerCase() : body.hd === null ? null : undefined;
        const session = { userId: body.userId, email: body.email.toLowerCase(), jwt: body.jwt, expiresAt: body.expiresAt, ...(hd !== undefined ? { hd } : {}) };
        this.session = session;
        return session;
      } finally {
        this.inflight = null;
      }
    })();
    return this.inflight;
  }

  private async send(url: string, init: RequestInit): Promise<Response> {
    let response: Response;
    try {
      response = await this.deps.fetch(url, init);
    } catch {
      throw new CloudError("Supabase is unreachable", 0, true);
    }
    if (!response.ok) {
      let detail = "";
      try {
        const body = (await response.json()) as { error?: unknown; message?: unknown };
        detail = typeof body.error === "string" ? body.error : typeof body.message === "string" ? body.message : "";
      } catch {
        // Non-JSON error body.
      }
      throw new CloudError(detail ? `Supabase ${response.status}: ${detail}` : `Supabase ${response.status}`, response.status, response.status >= 500);
    }
    return response;
  }

  /** One REST call as the signed-in user. A 401 drops the session and retries once with a new one. */
  private async rest(path: string, init: RequestInit = {}): Promise<Response> {
    const config = this.deps.config!;
    for (let attempt = 0; ; attempt += 1) {
      const session = await this.ensureSession();
      try {
        return await this.send(`${restUrlFor(config)}/${path}`, {
          ...init,
          headers: {
            apikey: config.anonKey,
            Authorization: `Bearer ${session.jwt}`,
            "Content-Type": "application/json",
            ...(init.headers ?? {}),
          },
        });
      } catch (error) {
        if (attempt === 0 && error instanceof CloudError && error.status === 401) {
          this.reset();
          continue;
        }
        throw error;
      }
    }
  }

  /** Collaborative Spaces: one PostgREST call as the signed-in user (RLS applies), JSON back. */
  json(path: string, init: RequestInit = {}): Promise<CloudResult<{ data: unknown; userId: string; hd: string | null | undefined }>> {
    return this.run(async () => {
      const response = await this.rest(path, init);
      const text = await response.text();
      return { data: text ? (JSON.parse(text) as unknown) : null, userId: this.session?.userId ?? "", hd: this.session?.hd };
    });
  }

  /** Collaborative Spaces: one spaces-share route with the per-user Spaces JWT. */
  share(route: string, body: unknown): Promise<CloudResult<{ data: unknown }>> {
    return this.run(async () => {
      const config = this.deps.config!;
      for (let attempt = 0; ; attempt += 1) {
        const session = await this.ensureSession();
        try {
          const response = await this.send(`${config.functionsUrl}/spaces-share/${route}`, {
            method: "POST",
            headers: { apikey: config.anonKey, Authorization: `Bearer ${session.jwt}`, "Content-Type": "application/json" },
            body: JSON.stringify(body ?? {}),
          });
          return { data: (await response.json()) as unknown };
        } catch (error) {
          if (attempt === 0 && error instanceof CloudError && error.status === 401) {
            this.reset();
            continue;
          }
          throw error;
        }
      }
    });
  }

  private async run<T>(work: () => Promise<T>): Promise<CloudResult<T>> {
    if (!this.deps.config) return { ok: false, error: "Spaces sync is not configured", unconfigured: true };
    try {
      return { ok: true, ...(await work()) };
    } catch (error) {
      if (error instanceof CloudError) return { ok: false, error: error.message, offline: error.offline || undefined };
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  /** Every Space row (tombstones included) and the settings row for this user. */
  pull(): Promise<CloudResult<{ rows: SpaceRowWire[]; settings: Record<string, unknown> | null; userId: string }>> {
    return this.run(async () => {
      const spaces = await this.rest("spaces?select=*&order=created_at.asc");
      const rows = (await spaces.json()) as unknown;
      const settingsResponse = await this.rest("space_settings?select=settings");
      const settingsRows = (await settingsResponse.json()) as { settings?: unknown }[];
      const settings = Array.isArray(settingsRows) && settingsRows[0] && typeof settingsRows[0].settings === "object" ? (settingsRows[0].settings as Record<string, unknown>) : null;
      return { rows: Array.isArray(rows) ? (rows as SpaceRowWire[]) : [], settings, userId: this.session?.userId ?? "" };
    });
  }

  /** Newer edit wins on the server (z8l_spaces_upsert). Returns the rows it wrote. */
  push(rows: unknown): Promise<CloudResult<{ written: number }>> {
    return this.run(async () => {
      if (!Array.isArray(rows)) throw new CloudError("rows must be an array", 400);
      if (rows.length === 0) return { written: 0 };
      if (rows.length > MAX_PUSH_ROWS) throw new CloudError(`at most ${MAX_PUSH_ROWS} Spaces per push`, 400);
      const response = await this.rest("rpc/z8l_spaces_upsert", { method: "POST", body: JSON.stringify({ p_rows: rows }) });
      const written = (await response.json()) as unknown;
      return { written: Array.isArray(written) ? written.length : 0 };
    });
  }

  saveSettings(settings: unknown): Promise<CloudResult<{ saved: true }>> {
    return this.run(async () => {
      if (!settings || typeof settings !== "object" || Array.isArray(settings)) throw new CloudError("settings must be an object", 400);
      const session = await this.ensureSession();
      await this.rest("space_settings?on_conflict=user_id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({ user_id: session.userId, settings, updated_at: new Date(this.deps.nowSec() * 1000).toISOString() }),
      });
      return { saved: true as const };
    });
  }
}
