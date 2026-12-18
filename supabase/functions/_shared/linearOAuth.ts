import { RelayError } from "./errors.ts";
import { bearer } from "./google.ts";

/** Fixed loopback redirect. The caller cannot choose a different one. */
export const LINEAR_REDIRECT_URI = "http://127.0.0.1:53821/linear/oauth";

export type LinearExchange = {
  accessToken: string;
  userId: string;
  userName: string;
  organizationName: string;
};

export type LinearOAuthDeps = {
  clientId: string;
  clientSecret: string;
  verifyUser(token: string): Promise<{ email: string }>;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
};

/**
 * POST `{ code }` with `Authorization: Bearer <Google access token>`.
 * The Linear client secret stays here. The user token is returned to the app that started the loopback flow.
 */
export async function handleLinearOAuth(request: Request, deps: LinearOAuthDeps): Promise<Response> {
  if (request.method !== "POST") return json({ error: "method not allowed" }, 405);
  if (!deps.clientId || !deps.clientSecret) return json({ error: "Linear sign-in is not configured." }, 500);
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
  if (!code || code.length > 2048) return json({ error: "code is required" }, 400);

  let response: Response;
  try {
    response = await deps.fetch("https://api.linear.app/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: deps.clientId,
        client_secret: deps.clientSecret,
        code,
        redirect_uri: LINEAR_REDIRECT_URI,
      }),
    });
  } catch {
    return json({ error: "Could not reach Linear." }, 503);
  }
  const payload = (await response.json().catch(() => null)) as {
    access_token?: string;
    error?: string;
    error_description?: string;
  } | null;
  const accessToken = payload?.access_token?.trim() ?? "";
  if (!response.ok || !accessToken) {
    return json({ error: payload?.error_description || payload?.error || "Linear token exchange failed." }, 400);
  }

  let userId = "";
  let userName = "";
  let organizationName = "";
  try {
    const viewer = await deps.fetch("https://api.linear.app/graphql", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "query { viewer { id name organization { name } } }",
      }),
    });
    const profile = (await viewer.json()) as {
      data?: { viewer?: { id?: string; name?: string; organization?: { name?: string } } };
    };
    userId = profile.data?.viewer?.id ?? "";
    userName = profile.data?.viewer?.name ?? "";
    organizationName = profile.data?.viewer?.organization?.name ?? "";
  } catch {
    /* the token is still usable */
  }

  const session: LinearExchange = { accessToken, userId, userName, organizationName };
  return json(session, 200);
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}
