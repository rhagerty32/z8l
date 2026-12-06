import type { Kv, KvListPage } from "./scheduleLogic.ts";

type Row = { key: string; value?: string };

/** KV-shaped access over `public.schedule_kv`. Service role only; RLS blocks everyone else. */
export function scheduleKv(supabaseUrl: string, serviceKey: string): Kv {
  const rest = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const response = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
      ...init,
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    });
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`schedule store ${response.status}: ${detail}`);
    }
    return response;
  };

  return {
    async get(key: string): Promise<string | null> {
      const response = await rest(`schedule_kv?key=eq.${encodeURIComponent(key)}&select=value`);
      const rows = (await response.json()) as Row[];
      return rows[0]?.value ?? null;
    },
    async put(key: string, value: string): Promise<void> {
      await rest("schedule_kv?on_conflict=key", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({ key, value }),
      });
    },
    async delete(key: string): Promise<void> {
      await rest(`schedule_kv?key=eq.${encodeURIComponent(key)}`, { method: "DELETE" });
    },
    async list(opts: { prefix?: string; cursor?: string }): Promise<KvListPage> {
      const prefix = opts.prefix ?? "";
      const response = await rest(
        `schedule_kv?select=key&key=like.${encodeURIComponent(prefix)}*&limit=1000`,
      );
      const rows = (await response.json()) as Row[];
      return { keys: rows.map((row) => ({ name: row.key })), list_complete: true };
    },
  };
}
