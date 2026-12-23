import http from "node:http";
import { timedFetch } from "./fetchTimeout.js";
import { shell } from "electron";
import { linearConfig, relayConfig } from "./config.js";
import { validAccessToken } from "./oauth.js";
import { randomURLSafe } from "./pkce.js";
import { linearTokenStore, type LinearSession } from "./linearToken.js";
import { authDonePage } from "./authPage.js";
import { focusAppAfterAuth } from "./focusApp.js";

export const LINEAR_OAUTH_PORT = 53821;
export const LINEAR_OAUTH_PATH = "/linear/oauth";
export const LINEAR_REDIRECT_URI = `http://127.0.0.1:${LINEAR_OAUTH_PORT}${LINEAR_OAUTH_PATH}`;

export class LinearAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LinearAuthError";
  }
}

type Pending = {
  reject: (error: Error) => void;
  server: http.Server;
  timer: ReturnType<typeof setTimeout>;
};

let pending: Pending | null = null;

const SUCCESS_HTML = authDonePage("Linear connected");

export function cancelLinearSignIn(): void {
  failPending(new LinearAuthError("Linear sign-in was canceled."));
}

function failPending(error: Error): void {
  const current = pending;
  pending = null;
  if (!current) return;
  clearTimeout(current.timer);
  current.server.close();
  current.reject(error);
}

export function linearOAuthConfigured(): boolean {
  return linearConfig.isConfigured();
}

export async function signInWithLinear(): Promise<LinearSession> {
  const clientID = linearConfig.clientID();
  if (!linearConfig.isConfigured() || !clientID) {
    const packaged = Boolean(process.resourcesPath) && !process.defaultApp;
    throw new LinearAuthError(
      packaged
        ? "This build cannot connect Linear."
        : "Add LINEAR_CLIENT_ID to desktop/.env. The Linear secret stays in Supabase.",
    );
  }

  cancelLinearSignIn();
  const state = randomURLSafe();
  const code = await waitForCode(state);
  const secret = linearConfig.clientSecret();
  const session = secret ? await exchangeCode({ clientID, clientSecret: secret, code }) : await exchangeViaSupabase(code);
  linearTokenStore.save(session);
  return session;
}

async function exchangeViaSupabase(code: string): Promise<LinearSession> {
  const relay = relayConfig.get();
  if (!relay) throw new LinearAuthError("This build has no Supabase URL, so Linear cannot connect.");
  const googleToken = await validAccessToken();
  const response = await timedFetch(`${relay.functionsUrl}/linear-oauth`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${googleToken}`,
      apikey: relay.anonKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ code }),
  });
  const payload = (await response.json().catch(() => null)) as Partial<LinearSession> & { error?: string } | null;
  if (!response.ok || !payload?.accessToken) {
    throw new LinearAuthError(payload?.error || "Linear token exchange failed.");
  }
  return {
    accessToken: payload.accessToken,
    userId: payload.userId ?? "",
    userName: payload.userName ?? "",
    organizationName: payload.organizationName ?? "",
  };
}

function waitForCode(state: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const host = req.headers.host ?? `127.0.0.1:${LINEAR_OAUTH_PORT}`;
      const url = new URL(req.url ?? "/", `http://${host}`);
      if (url.pathname !== LINEAR_OAUTH_PATH) {
        res.writeHead(404);
        res.end();
        return;
      }
      const error = url.searchParams.get("error");
      const returnedState = url.searchParams.get("state");
      const code = url.searchParams.get("code");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(SUCCESS_HTML);
      focusAppAfterAuth();

      if (error === "access_denied") {
        failPending(new LinearAuthError("Linear sign-in was canceled."));
        return;
      }
      if (error) {
        failPending(new LinearAuthError(url.searchParams.get("error_description") ?? error));
        return;
      }
      if (returnedState !== state || !code) {
        failPending(new LinearAuthError("Linear returned an invalid sign-in response."));
        return;
      }
      const current = pending;
      pending = null;
      if (!current) return;
      clearTimeout(current.timer);
      current.server.close();
      resolve(code);
    });

    server.on("error", (error) => {
      const message =
        (error as NodeJS.ErrnoException).code === "EADDRINUSE"
          ? `Port ${LINEAR_OAUTH_PORT} is in use. Close other z8l windows and try again.`
          : error instanceof Error
            ? error.message
            : String(error);
      failPending(new LinearAuthError(message));
    });

    server.listen(LINEAR_OAUTH_PORT, "127.0.0.1", () => {
      const authURL = authorizationURL({ clientID: linearConfig.clientID()!, state });
      const timer = setTimeout(() => {
        failPending(
          new LinearAuthError("Linear sign-in timed out. Finish the prompt in your browser, then return to z8l."),
        );
      }, 300_000);
      pending = { reject, server, timer };
      console.log("[z8l] Opening Linear OAuth in your default browser:\n" + authURL);
      void shell.openExternal(authURL).catch(() => {
        failPending(new LinearAuthError("Could not open your default browser to connect Linear."));
      });
    });
  });
}

function authorizationURL(args: { clientID: string; state: string }): string {
  const url = new URL("https://linear.app/oauth/authorize");
  url.searchParams.set("client_id", args.clientID);
  url.searchParams.set("redirect_uri", LINEAR_REDIRECT_URI);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "read,write");
  url.searchParams.set("state", args.state);
  url.searchParams.set("prompt", "consent");
  return url.toString();
}

async function exchangeCode(args: {
  clientID: string;
  clientSecret: string;
  code: string;
}): Promise<LinearSession> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: args.clientID,
    client_secret: args.clientSecret,
    code: args.code,
    redirect_uri: LINEAR_REDIRECT_URI,
  });
  const response = await timedFetch("https://api.linear.app/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const payload = (await response.json().catch(() => null)) as { access_token?: string; error_description?: string; error?: string } | null;
  const token = payload?.access_token?.trim();
  if (!response.ok || !token) {
    throw new LinearAuthError(payload?.error_description || payload?.error || "Linear token exchange failed.");
  }
  const viewer = await viewerProfile(token);
  return {
    accessToken: token,
    userId: viewer.id,
    userName: viewer.name,
    organizationName: viewer.organization,
  };
}

async function viewerProfile(token: string): Promise<{ id: string; name: string; organization: string }> {
  const response = await timedFetch("https://api.linear.app/graphql", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: "query { viewer { id name organization { name } } }" }),
  });
  const payload = (await response.json().catch(() => null)) as {
    data?: { viewer?: { id?: string; name?: string; organization?: { name?: string } } };
  } | null;
  return {
    id: payload?.data?.viewer?.id ?? "",
    name: payload?.data?.viewer?.name ?? "",
    organization: payload?.data?.viewer?.organization?.name ?? "",
  };
}
