import type { RelayConfig } from "./relayConfig.js";
import type { FetchLike, SpacesCloudSession } from "./spacesCloud.js";

/**
 * Settings and plugin-config REST calls. Reuses the Spaces session cache pattern:
 * renew 120 s before expiry, retry once on 401.
 */

export type SettingsCloudDeps = {
  config: RelayConfig | null;
  account(): string | null;
  accessToken(): Promise<string>;
  fetch: FetchLike;
  nowSec(): number;
};

const SESSION_SLACK_SEC = 120;

class CloudError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly offline = false,
  ) {
    super(message);
  }
}

export class SettingsCloud {
  private session: SpacesCloudSession | null = null;
  private inflight: Promise<SpacesCloudSession> | null = null;

  constructor(private readonly deps: SettingsCloudDeps) {}

  reset(): void {
    this.session = null;
    this.inflight = null;
  }

  configured(): boolean {
    return Boolean(this.deps.config);
  }

  signedIn(): boolean {
    return Boolean(this.deps.account());
  }

  private async ensureSession(): Promise<SpacesCloudSession> {
    const config = this.deps.config;
    if (!config) throw new CloudError("Settings sync is not configured", 0);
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
        if (typeof body.jwt !== "string" || typeof body.userId !== "string" || typeof body.email !== "string" || typeof body.expiresAt !== "number") {
          throw new CloudError("Spaces session response was malformed", 502);
        }
        if (body.email.toLowerCase() !== account) throw new CloudError("Spaces session is for another account", 409);
        const session = { userId: body.userId, email: body.email.toLowerCase(), jwt: body.jwt, expiresAt: body.expiresAt };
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
      throw new CloudError(`Supabase ${response.status}`, response.status, response.status >= 500);
    }
    return response;
  }

  private async rest(path: string, init: RequestInit = {}): Promise<Response> {
    const config = this.deps.config!;
    for (let attempt = 0; ; attempt += 1) {
      const session = await this.ensureSession();
      try {
        return await this.send(`${config.restUrl}/${path}`, {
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

  async userId(): Promise<string> {
    return (await this.ensureSession()).userId;
  }

  async pullSettings(cursor: string): Promise<Record<string, unknown>[]> {
    const filter = cursor ? `&server_updated_at=gt.${encodeURIComponent(cursor)}` : "";
    const response = await this.rest(`user_settings?select=*${filter}&order=server_updated_at.asc`);
    const rows = (await response.json()) as unknown;
    return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
  }

  async pullPlugins(cursor: string): Promise<Record<string, unknown>[]> {
    const filter = cursor ? `&server_updated_at=gt.${encodeURIComponent(cursor)}` : "";
    const response = await this.rest(`user_plugin_configs?select=*${filter}&order=server_updated_at.asc`);
    const rows = (await response.json()) as unknown;
    return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
  }

  async pushSettings(rows: Record<string, unknown>[]): Promise<void> {
    if (rows.length === 0) return;
    await this.rest("user_settings?on_conflict=user_id,scope,setting_key", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(rows),
    });
  }

  async pushPlugins(rows: Record<string, unknown>[]): Promise<void> {
    if (rows.length === 0) return;
    await this.rest("user_plugin_configs?on_conflict=user_id,plugin_id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(rows),
    });
  }

  async pullPluginSecrets(cursor: string): Promise<Record<string, unknown>[]> {
    const filter = cursor ? `&server_updated_at=gt.${encodeURIComponent(cursor)}` : "";
    const response = await this.rest(`user_plugin_secrets?select=*${filter}&order=server_updated_at.asc`);
    const rows = (await response.json()) as unknown;
    return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
  }

  async pushPluginSecret(row: Record<string, unknown>): Promise<void> {
    await this.rest("user_plugin_secrets?on_conflict=user_id,plugin_id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(row),
    });
  }

  async deletePluginSecret(pluginId: string): Promise<void> {
    await this.rest(`user_plugin_secrets?plugin_id=eq.${encodeURIComponent(pluginId)}`, { method: "DELETE" });
  }

  async deleteAllPluginSecrets(userId: string): Promise<void> {
    await this.rest(`user_plugin_secrets?user_id=eq.${encodeURIComponent(userId)}`, { method: "DELETE" });
  }

  async patchPluginSecretFlags(pluginId: string, hasSecret: boolean, secretUpdatedAt: string): Promise<void> {
    await this.rest(`user_plugin_configs?plugin_id=eq.${encodeURIComponent(pluginId)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ has_secret: hasSecret, secret_updated_at: secretUpdatedAt }),
    });
  }
}

export function cloudErrorStatus(error: unknown): { offline: boolean; unconfigured: boolean } {
  if (error instanceof CloudError) return { offline: error.offline, unconfigured: error.status === 0 && !error.offline };
  return { offline: false, unconfigured: false };
}
