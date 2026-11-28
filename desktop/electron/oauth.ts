import http from "node:http";
import { shell } from "electron";
import { googleConfig, PUBSUB_SCOPE } from "./config.js";
import { buildAuthorizationURL } from "./oauthUrl.js";
import { makePKCE, randomURLSafe } from "./pkce.js";
import { tokenStore } from "./tokenStore.js";
import type { GoogleSession } from "./types.js";

export class GoogleAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoogleAuthError";
  }
}

type Pending = {
  reject: (error: Error) => void;
  server: http.Server;
  timer: ReturnType<typeof setTimeout>;
};

let pending: Pending | null = null;

const SUCCESS_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>z8l</title>
<style>
  body { font: 16px/1.4 -apple-system, BlinkMacSystemFont, sans-serif; background: #111; color: #eee;
    display: grid; place-items: center; min-height: 100vh; margin: 0; }
  main { text-align: center; max-width: 22rem; }
</style></head>
<body><main><h1>All set</h1><p>You can close this tab and return to z8l.</p></main></body></html>`;

export function cancelGoogleSignIn(): void {
  failPending(new GoogleAuthError("Sign-in was canceled."));
}

function failPending(error: Error): void {
  const current = pending;
  pending = null;
  if (!current) return;
  clearTimeout(current.timer);
  current.server.close();
  current.reject(error);
}

/**
 * Incremental consent for Gmail push: asks Google for the Pub/Sub scope only, for the account that is
 * already signed in, and only when the user clicks Enable. Sign-in itself never asks for it.
 * Nothing is saved unless Google granted the scope to the same account.
 */
export async function requestPubsubScope(): Promise<GoogleSession> {
  const clientID = googleConfig.clientID();
  if (!clientID) throw new GoogleAuthError("Google OAuth is not configured.");
  const session = tokenStore.load();
  if (!session) throw new GoogleAuthError("Connect Google first.");
  cancelGoogleSignIn();
  const pkce = makePKCE();
  const state = randomURLSafe();
  const { code, redirectUri } = await waitForCode({
    state,
    challenge: pkce.challenge,
    clientID,
    scopes: [PUBSUB_SCOPE],
    loginHint: session.email,
  });
  const tokens = await exchangeCode({ clientID, code, redirectUri, verifier: pkce.verifier });
  const granted = (tokens.scope ?? "").split(/\s+/).filter(Boolean);
  if (!granted.includes(PUBSUB_SCOPE)) {
    throw new GoogleAuthError("Google did not grant Pub/Sub access.");
  }
  const profile = await loadProfile(tokens.access_token, tokens.id_token);
  if (profile.email.toLowerCase() !== session.email.toLowerCase()) {
    throw new GoogleAuthError(`That was ${profile.email}, not ${session.email}. Gmail push was not turned on.`);
  }
  const next: GoogleSession = {
    ...session,
    accessToken: tokens.access_token,
    expiry: Date.now() + tokens.expires_in * 1000,
    refreshToken: tokens.refresh_token || session.refreshToken,
    scopes: [...new Set([...session.scopes, ...granted])],
  };
  tokenStore.save(next);
  return next;
}

export async function signInWithGoogle(): Promise<GoogleSession> {
  const clientID = googleConfig.clientID();
  if (!clientID) {
    throw new GoogleAuthError(
      "Add a Desktop OAuth client ID in desktop/.env (GOOGLE_CLIENT_ID). See desktop/.env.example.",
    );
  }

  cancelGoogleSignIn();
  const pkce = makePKCE();
  const state = randomURLSafe();
  const { code, redirectUri } = await waitForCode({
    state,
    challenge: pkce.challenge,
    clientID,
    scopes: googleConfig.scopes,
  });
  const tokens = await exchangeCode({
    clientID,
    code,
    redirectUri,
    verifier: pkce.verifier,
  });
  if (!tokens.refresh_token) {
    throw new GoogleAuthError(
      "Google did not return a refresh token. Sign in again and click Allow on the consent screen.",
    );
  }
  const profile = await loadProfile(tokens.access_token, tokens.id_token);
  const session: GoogleSession = {
    email: profile.email,
    name: profile.name,
    pictureURL: profile.picture,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiry: Date.now() + tokens.expires_in * 1000,
    scopes: (tokens.scope ?? googleConfig.scopes.join(" ")).split(/\s+/).filter(Boolean),
  };
  tokenStore.save(session);
  return session;
}

function waitForCode(args: {
  state: string;
  challenge: string;
  clientID: string;
  scopes: string[];
  loginHint?: string;
}): Promise<{ code: string; redirectUri: string }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const host = req.headers.host ?? "127.0.0.1";
      const url = new URL(req.url ?? "/", `http://${host}`);
      if (url.pathname !== "/oauth2redirect") {
        res.writeHead(404);
        res.end();
        return;
      }
      const error = url.searchParams.get("error");
      const returnedState = url.searchParams.get("state");
      const code = url.searchParams.get("code");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(SUCCESS_HTML);

      if (error === "access_denied") {
        failPending(new GoogleAuthError("Sign-in was canceled."));
        return;
      }
      if (error) {
        failPending(new GoogleAuthError(url.searchParams.get("error_description") ?? error));
        return;
      }
      if (returnedState !== args.state || !code) {
        failPending(new GoogleAuthError("Google returned an invalid sign-in response."));
        return;
      }
      const current = pending;
      pending = null;
      if (!current) return;
      clearTimeout(current.timer);
      const addr = current.server.address();
      current.server.close();
      if (!addr || typeof addr === "string") {
        current.reject(new GoogleAuthError("OAuth loopback closed unexpectedly."));
        return;
      }
      resolve({ code, redirectUri: `http://127.0.0.1:${addr.port}/oauth2redirect` });
    });

    server.on("error", (error) => {
      failPending(error instanceof Error ? error : new GoogleAuthError(String(error)));
    });

    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new GoogleAuthError("Could not bind the OAuth loopback port."));
        return;
      }
      const redirectUri = `http://127.0.0.1:${addr.port}/oauth2redirect`;
      const authURL = authorizationURL({
        clientID: args.clientID,
        redirectURI: redirectUri,
        state: args.state,
        challenge: args.challenge,
        scopes: args.scopes,
        loginHint: args.loginHint,
      });
      const timer = setTimeout(() => {
        failPending(
          new GoogleAuthError(
            "Sign-in timed out. Finish Google’s prompt in your browser, then return to z8l.",
          ),
        );
      }, 300_000);
      pending = { reject, server, timer };
      console.log("[z8l] Opening Google OAuth in your default browser:\n" + authURL);
      void shell.openExternal(authURL).catch(() => {
        failPending(new GoogleAuthError("Could not open your default browser to sign in with Google."));
      });
    });
  });
}

function authorizationURL(args: {
  clientID: string;
  redirectURI: string;
  state: string;
  challenge: string;
  scopes: string[];
  loginHint?: string;
}): string {
  return buildAuthorizationURL({
    clientID: args.clientID,
    redirectURI: args.redirectURI,
    state: args.state,
    challenge: args.challenge,
    scopes: args.scopes,
    incremental: args.loginHint ? { loginHint: args.loginHint } : undefined,
  });
}

type TokenResponse = {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  id_token?: string;
};

async function exchangeCode(args: {
  clientID: string;
  code: string;
  redirectUri: string;
  verifier: string;
}): Promise<TokenResponse> {
  const body = new URLSearchParams({
    client_id: args.clientID,
    code: args.code,
    code_verifier: args.verifier,
    grant_type: "authorization_code",
    redirect_uri: args.redirectUri,
  });
  const secret = googleConfig.clientSecret();
  if (secret) body.set("client_secret", secret);
  return postToken(body);
}

export async function refreshAccessToken(session: GoogleSession): Promise<GoogleSession> {
  const clientID = googleConfig.clientID();
  if (!clientID) throw new GoogleAuthError("Google OAuth is not configured.");
  const body = new URLSearchParams({
    client_id: clientID,
    refresh_token: session.refreshToken,
    grant_type: "refresh_token",
  });
  const secret = googleConfig.clientSecret();
  if (secret) body.set("client_secret", secret);
  const payload = await postToken(body);
  const next: GoogleSession = {
    ...session,
    accessToken: payload.access_token,
    expiry: Date.now() + payload.expires_in * 1000,
    refreshToken: payload.refresh_token || session.refreshToken,
  };
  tokenStore.save(next);
  return next;
}

export async function validAccessToken(forceRefresh = false): Promise<string> {
  const session = tokenStore.load();
  if (!session) throw new GoogleAuthError("Not signed in with Google.");
  if (!forceRefresh && session.expiry - Date.now() > 120_000) {
    return session.accessToken;
  }
  const next = await refreshAccessToken(session);
  return next.accessToken;
}

async function postToken(body: URLSearchParams): Promise<TokenResponse> {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new GoogleAuthError(`Google token exchange failed: ${text || response.status}`);
  }
  return JSON.parse(text) as TokenResponse;
}

async function loadProfile(
  accessToken: string,
  idToken?: string,
): Promise<{ email: string; name: string; picture?: string }> {
  try {
    const response = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (response.ok) {
      const payload = (await response.json()) as { email?: string; name?: string; picture?: string };
      if (payload.email) {
        return { email: payload.email, name: payload.name ?? payload.email, picture: payload.picture };
      }
    }
  } catch {
    /* fall through */
  }
  if (idToken) {
    const parsed = emailFromIDToken(idToken);
    if (parsed) return parsed;
  }
  throw new GoogleAuthError("Google did not return an email for this account.");
}

function emailFromIDToken(jwt: string): { email: string; name: string } | null {
  const parts = jwt.split(".");
  if (parts.length < 2) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as {
      email?: string;
      name?: string;
    };
    if (!payload.email) return null;
    return { email: payload.email, name: payload.name ?? payload.email };
  } catch {
    return null;
  }
}
