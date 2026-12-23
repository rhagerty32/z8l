import http from "node:http";
import { timedFetch } from "./fetchTimeout.js";
import { shell } from "electron";
import { relayConfig, slackConfig } from "./config.js";
import { validAccessToken } from "./oauth.js";
import { randomURLSafe } from "./pkce.js";
import { slackTokenStore, type SlackSession } from "./slackToken.js";
import { authDonePage } from "./authPage.js";
import { focusAppAfterAuth } from "./focusApp.js";

export const SLACK_OAUTH_PORT = 53821;
export const SLACK_OAUTH_PATH = "/slack/oauth";
export const SLACK_REDIRECT_URI = `http://127.0.0.1:${SLACK_OAUTH_PORT}${SLACK_OAUTH_PATH}`;

const USER_SCOPES = [
  "chat:write",
  "channels:read",
  "groups:read",
  "im:read",
  "mpim:read",
  "users:read",
  "files:write",
];

export class SlackAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SlackAuthError";
  }
}

type Pending = {
  reject: (error: Error) => void;
  server: http.Server;
  timer: ReturnType<typeof setTimeout>;
};

let pending: Pending | null = null;

const SUCCESS_HTML = authDonePage("Slack connected");

export function cancelSlackSignIn(): void {
  failPending(new SlackAuthError("Slack sign-in was canceled."));
}

function failPending(error: Error): void {
  const current = pending;
  pending = null;
  if (!current) return;
  clearTimeout(current.timer);
  current.server.close();
  current.reject(error);
}

export function slackOAuthConfigured(): boolean {
  return slackConfig.isConfigured();
}

export async function signInWithSlack(): Promise<SlackSession> {
  const clientID = slackConfig.clientID();
  if (!slackConfig.isConfigured() || !clientID) {
    const packaged = Boolean(process.resourcesPath) && !process.defaultApp;
    throw new SlackAuthError(
      packaged
        ? "This build cannot connect Slack."
        : "Add SLACK_CLIENT_ID to desktop/.env. The Slack secret stays in Supabase.",
    );
  }

  cancelSlackSignIn();
  const state = randomURLSafe();
  const code = await waitForCode(state);
  const secret = slackConfig.clientSecret();
  const session = secret ? await exchangeCode({ clientID, clientSecret: secret, code }) : await exchangeViaSupabase(code);
  slackTokenStore.save(session);
  return session;
}

async function exchangeViaSupabase(code: string): Promise<SlackSession> {
  const relay = relayConfig.get();
  if (!relay) throw new SlackAuthError("This build has no Supabase URL, so Slack cannot connect.");
  const googleToken = await validAccessToken();
  const response = await timedFetch(`${relay.functionsUrl}/slack-oauth`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${googleToken}`,
      apikey: relay.anonKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ code }),
  });
  const payload = (await response.json().catch(() => null)) as Partial<SlackSession> & { error?: string } | null;
  if (!response.ok || !payload?.accessToken) {
    throw new SlackAuthError(payload?.error || "Slack token exchange failed.");
  }
  return {
    accessToken: payload.accessToken,
    userId: payload.userId ?? "",
    teamId: payload.teamId ?? "",
    teamName: payload.teamName ?? "",
    userName: payload.userName ?? "",
  };
}

function waitForCode(state: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const host = req.headers.host ?? `127.0.0.1:${SLACK_OAUTH_PORT}`;
      const url = new URL(req.url ?? "/", `http://${host}`);
      if (url.pathname !== SLACK_OAUTH_PATH) {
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
        failPending(new SlackAuthError("Slack sign-in was canceled."));
        return;
      }
      if (error) {
        failPending(new SlackAuthError(url.searchParams.get("error_description") ?? error));
        return;
      }
      if (returnedState !== state || !code) {
        failPending(new SlackAuthError("Slack returned an invalid sign-in response."));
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
          ? `Port ${SLACK_OAUTH_PORT} is in use. Close other z8l windows and try again.`
          : error instanceof Error
            ? error.message
            : String(error);
      failPending(new SlackAuthError(message));
    });

    server.listen(SLACK_OAUTH_PORT, "127.0.0.1", () => {
      const authURL = authorizationURL({ clientID: slackConfig.clientID()!, state });
      const timer = setTimeout(() => {
        failPending(
          new SlackAuthError("Slack sign-in timed out. Finish the prompt in your browser, then return to z8l."),
        );
      }, 300_000);
      pending = { reject, server, timer };
      console.log("[z8l] Opening Slack OAuth in your default browser:\n" + authURL);
      void shell.openExternal(authURL).catch(() => {
        failPending(new SlackAuthError("Could not open your default browser to connect Slack."));
      });
    });
  });
}

function authorizationURL(args: { clientID: string; state: string }): string {
  const url = new URL("https://slack.com/oauth/v2/authorize");
  url.searchParams.set("client_id", args.clientID);
  url.searchParams.set("user_scope", USER_SCOPES.join(","));
  url.searchParams.set("redirect_uri", SLACK_REDIRECT_URI);
  url.searchParams.set("state", args.state);
  return url.toString();
}

type OAuthResponse = {
  ok: boolean;
  error?: string;
  authed_user?: {
    id?: string;
    access_token?: string;
    scope?: string;
  };
  team?: { id?: string; name?: string };
};

async function exchangeCode(args: {
  clientID: string;
  clientSecret: string;
  code: string;
}): Promise<SlackSession> {
  const body = new URLSearchParams({
    client_id: args.clientID,
    client_secret: args.clientSecret,
    code: args.code,
    redirect_uri: SLACK_REDIRECT_URI,
  });
  const response = await timedFetch("https://slack.com/api/oauth.v2.access", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const payload = (await response.json()) as OAuthResponse;
  if (!payload.ok) {
    throw new SlackAuthError(payload.error ?? "Slack token exchange failed.");
  }
  const token = payload.authed_user?.access_token?.trim();
  if (!token) {
    throw new SlackAuthError("Slack did not return a user token. Check user token scopes on your Slack app.");
  }
  const session: SlackSession = {
    accessToken: token,
    userId: payload.authed_user?.id ?? "",
    teamId: payload.team?.id ?? "",
    teamName: payload.team?.name ?? "",
    userName: "",
  };
  const profile = await authTest(token);
  session.userName = profile.user ?? session.userName;
  session.teamName = profile.team ?? session.teamName;
  return session;
}

async function authTest(token: string): Promise<{ user: string; team: string }> {
  const response = await timedFetch("https://slack.com/api/auth.test", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
  });
  const payload = (await response.json()) as {
    ok: boolean;
    user?: string;
    team?: string;
    error?: string;
  };
  if (!payload.ok) {
    throw new SlackAuthError(payload.error ?? "Slack token verification failed.");
  }
  return { user: payload.user ?? "", team: payload.team ?? "" };
}
