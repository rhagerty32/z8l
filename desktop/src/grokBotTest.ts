import type { GrokBotConfig } from "./grokBotConfig.ts";

export type GrokBotTestState =
  | { phase: "idle" }
  | { phase: "sending" }
  | { phase: "ok"; status: number; message: string; detail: string }
  | { phase: "error"; message: string; status?: number; failure?: string; field?: "url" | "key" };

type WebhookApi = {
  postWebhook?: (payload: { url: string; key: string; kind: "test" }) => Promise<{
    ok: boolean;
    status?: number;
    error?: string;
    failure?: string;
  }>;
};

/** Which field to send the user to when the test cannot start. */
export function grokBotTestBlocker(config: Pick<GrokBotConfig, "postUrl" | "key">): "url" | "key" | null {
  if (!config.postUrl.trim()) return "url";
  if (!config.key.trim()) return "key";
  return null;
}

/**
 * Send the test message and describe how it went. Resolves to `ok` or `error`, never `sending`.
 * The key goes to the main process and is never part of the result.
 */
export async function runGrokBotTest(
  api: WebhookApi | null | undefined,
  config: Pick<GrokBotConfig, "postUrl" | "key">,
): Promise<GrokBotTestState> {
  const blocker = grokBotTestBlocker(config);
  if (blocker === "url") return { phase: "error", message: "Paste the webhook URL first.", field: "url" };
  if (blocker === "key") return { phase: "error", message: "Paste the key first.", field: "key" };
  if (!api?.postWebhook) {
    return { phase: "error", message: "The test only works in the z8l desktop app." };
  }
  try {
    const result = await api.postWebhook({ url: config.postUrl.trim(), key: config.key, kind: "test" });
    if (result.ok) {
      const status = result.status ?? 200;
      return {
        phase: "ok",
        status,
        message: `Delivered (${status})`,
        detail: "Look for the reply in your Grok Bot chat.",
      };
    }
    return {
      phase: "error",
      message: result.error ?? "The test did not go through.",
      status: result.status,
      failure: result.failure,
      field: result.failure === "auth" ? "key" : result.failure === "not-found" || result.failure === "invalid" ? "url" : undefined,
    };
  } catch {
    return { phase: "error", message: "Could not reach Grok Bot. Check the URL and your connection.", failure: "network" };
  }
}
