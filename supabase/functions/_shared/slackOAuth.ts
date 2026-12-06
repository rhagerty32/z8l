import { RelayError } from "./errors.ts";
import { bearer } from "./google.ts";

/** Fixed loopback redirect. The caller cannot choose a different one. */
export const SLACK_REDIRECT_URI = "http://127.0.0.1:53821/slack/oauth";

export type SlackExchange = {
  accessToken: string;
  userId: string;
  teamId: string;
  teamName: string;
  userName: string;
};

export type SlackOAuthDeps = {
  clientId: string;
  clientSecret: string;
  verifyUser(token: string): Promise<{ email: string }>;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
};

/**
 * POST `{ code }` with `Authorization: Bearer <Google access token>`.
 * The Slack client secret stays here. The user token is returned to the app that started the loopback flow.
 */
export async function handleSlackOAuth(request: Request, deps: SlackOAuthDeps): Promise<Response> {
  if (request.method !== "POST") return json({ error: "method not allowed" }, 405);
  if (!deps.clientId || !deps.clientSecret) return json({ error: "Slack sign-in is not configured." }, 500);
  try {
    await deps.verifyUser(bearer(request.headers.get("authorization")));
  } catch (error) {
    if (error instanceof RelayError) return json({ error: error.message }, error.status);
    return json({ error: "Unauthorized" }, 401);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const code = body && typeof body === "object" && typeof (body as { code?: unknown }).code === "string"
    ? (body as { code: string }).code.trim()
    : "";
  if (!code || code.length > 512) return json({ error: "code is required" }, 400);

  let response: Response;
  try {
    response = await deps.fetch("https://slack.com/api/oauth.v2.access", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: deps.clientId,
        client_secret: deps.clientSecret,
        code,
        redirect_uri: SLACK_REDIRECT_URI,
      }),
    });
  } catch {
    return json({ error: "Could not reach Slack." }, 503);
  }
  const payload = (await response.json().catch(() => null)) as {
    ok?: boolean;
    error?: string;
    authed_user?: { access_token?: string; id?: string };
    team?: { id?: string; name?: string };
  } | null;
  if (!response.ok || !payload?.ok) {
    return json({ error: payload?.error || "Slack token exchange failed." }, 400);
  }
  const accessToken = payload.authed_user?.access_token?.trim() ?? "";
  if (!accessToken) return json({ error: "Slack did not return a user token." }, 400);

  let userName = "";
  let teamName = payload.team?.name ?? "";
  try {
    const test = await deps.fetch("https://slack.com/api/auth.test", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/x-www-form-urlencoded" },
    });
    const profile = (await test.json()) as { ok?: boolean; user?: string; team?: string };
    if (profile.ok) {
      userName = profile.user ?? "";
      teamName = profile.team ?? teamName;
    }
  } catch {
    /* the token is still usable */
  }

  const session: SlackExchange = {
    accessToken,
    userId: payload.authed_user?.id ?? "",
    teamId: payload.team?.id ?? "",
    teamName,
    userName,
  };
  return json(session, 200);
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}
