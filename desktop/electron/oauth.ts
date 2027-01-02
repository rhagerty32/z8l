import http from "node:http";
import { timedFetchText, OAUTH_FETCH_TIMEOUT_MS } from "./fetchTimeout.js";
import { BrowserWindow, session, shell } from "electron";
import { focusAppAfterAuth } from "./focusApp.js";
import { googleConfig, googleMissingClientMessage } from "./config.js";
import { buildAuthorizationURL, buildDriveFolderPickerURL } from "./oauthUrl.js";
import { makePKCE, randomURLSafe } from "./pkce.js";
import { tokenStore } from "./tokenStore.js";
import type { GoogleSession } from "./types.js";
import { authDonePage } from "./authPage.js";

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
  window?: BrowserWindow;
};

const DRIVE_PICK_PARTITION = "persist:z8l-drive-pick";

function chromeUserAgent(): string {
  const chrome = process.versions.chrome ?? "0.0.0.0";
  return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome} Safari/537.36`;
}

function isInAppPickUrl(url: string): boolean {
  if (url.startsWith("data:") || url === "about:blank") return true;
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  if (host === "127.0.0.1" || host === "localhost") return true;
  const allowed = [".google.com", ".googleapis.com", ".gstatic.com", ".googleusercontent.com"];
  return allowed.some((suffix) => host === suffix.slice(1) || host.endsWith(suffix));
}

let pending: Pending | null = null;
/** Bumped on every cancel so a loopback that binds late cannot reopen the browser. */
let signInEpoch = 0;

const SUCCESS_HTML = authDonePage("All set");

export function cancelGoogleSignIn(): void {
  signInEpoch += 1;
  failPending(new GoogleAuthError("Sign-in was canceled."));
}

function failPending(error: Error): void {
  const current = pending;
  pending = null;
  if (!current) return;
  clearTimeout(current.timer);
  current.server.close();
  const pickWindow = current.window;
  if (pickWindow && !pickWindow.isDestroyed()) {
    pickWindow.removeAllListeners("closed");
    pickWindow.close();
  }
  current.reject(error);
}

export async function signInWithGoogle(): Promise<GoogleSession> {
  const clientID = googleConfig.clientID();
  if (!clientID) {
    throw new GoogleAuthError(googleMissingClientMessage());
  }

  cancelGoogleSignIn();
  const epoch = signInEpoch;
  const pkce = makePKCE();
  const state = randomURLSafe();
  const { code, redirectUri } = await waitForCode({
    state,
    challenge: pkce.challenge,
    clientID,
    scopes: googleConfig.scopes,
    epoch,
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

/**
 * Ask Google for scopes the current sign-in does not have yet. Keeps the refresh token when
 * Google does not issue a new one. No-op when those scopes are already stored.
 */
export async function grantScopes(scopes: string[]): Promise<void> {
  const session = tokenStore.load();
  if (!session) throw new GoogleAuthError("Not signed in with Google.");
  const missing = scopes.filter((scope) => !session.scopes.includes(scope));
  if (missing.length === 0) return;
  const clientID = googleConfig.clientID();
  if (!clientID) throw new GoogleAuthError(googleMissingClientMessage());

  cancelGoogleSignIn();
  const epoch = signInEpoch;
  const pkce = makePKCE();
  const state = randomURLSafe();
  // Ask for the scopes already stored plus the new one. prompt=consent issues a new refresh
  // token, and that token only covers the scopes in this request. openid/email
  // are always requested so the consenter's identity can be verified below:
  // loginHint is only a hint, and picking account B in the consent screen used
  // to save B's tokens onto A's session, syncing B's mail labelled as A.
  const requested = [...new Set([...session.scopes, ...missing, "openid", "email"])];
  const { code, redirectUri } = await waitForCode({
    state,
    challenge: pkce.challenge,
    clientID,
    scopes: requested,
    loginHint: session.email,
    epoch,
  });
  const tokens = await exchangeCode({
    clientID,
    code,
    redirectUri,
    verifier: pkce.verifier,
  });
  const granted = (tokens.scope ?? "").split(/\s+/).filter(Boolean);
  const nextScopes = [...new Set([...session.scopes, ...granted])];
  if (missing.some((scope) => !nextScopes.includes(scope))) {
    throw new GoogleAuthError("Google did not grant the extra access.");
  }
  await verifyConsenter(tokens, session.email);
  const current = tokenStore.load();
  if (!current || current.email.toLowerCase() !== session.email.toLowerCase()) {
    throw new GoogleAuthError("The signed-in account changed during the grant. Nothing was saved.");
  }
  tokenStore.save({
    ...current,
    accessToken: tokens.access_token,
    expiry: Date.now() + tokens.expires_in * 1000,
    refreshToken: tokens.refresh_token || current.refreshToken,
    scopes: nextScopes,
  });
}

/**
 * Open Google's folder picker in a z8l window. The returned token is only for this pick.
 * It is not saved, so the Gmail sign-in stays as it is.
 */
export async function pickDriveFolder(): Promise<{ id: string; accessToken: string } | null> {
  const session = tokenStore.load();
  if (!session) throw new GoogleAuthError("Not signed in with Google.");
  const clientID = googleConfig.clientID();
  if (!clientID) throw new GoogleAuthError(googleMissingClientMessage());
  cancelGoogleSignIn();
  const pkce = makePKCE();
  const state = randomURLSafe();
  const picked = await waitForDrivePick({
    state,
    challenge: pkce.challenge,
    clientID,
    loginHint: session.email,
  });
  if (!picked) return null;
  const tokens = await exchangeCode({
    clientID,
    code: picked.code,
    redirectUri: picked.redirectUri,
    verifier: pkce.verifier,
  });
  await verifyPickerAccount(tokens.access_token, session.email);
  return { id: picked.id, accessToken: tokens.access_token };
}

const HANDOFF_HTML = `<!doctype html>
<meta charset="utf-8">
<title>Choose a Drive folder</title>
<body style="margin:0;font:16px/1.45 -apple-system,BlinkMacSystemFont,sans-serif;background:#fff;color:#1a1a1a">
  <main style="padding:28px 24px;max-width:28rem">
    <h1 style="font-size:20px;font-weight:650;margin:0 0 8px">Finish in your browser</h1>
    <p style="margin:0">This sign-in page blocked the window in z8l. Complete the check in your browser. This window closes after you choose a folder.</p>
  </main>
</body>`;

function showPickHandoff(win: BrowserWindow, url: string): void {
  void shell.openExternal(url);
  if (win.isDestroyed()) return;
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(HANDOFF_HTML)}`);
}

function openDrivePickWindow(onCancel: () => void): BrowserWindow {
  const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find((win) => !win.isDestroyed());
  const ses = session.fromPartition(DRIVE_PICK_PARTITION);
  ses.setUserAgent(chromeUserAgent());
  const win = new BrowserWindow({
    parent: parent && !parent.isDestroyed() ? parent : undefined,
    width: 480,
    height: 720,
    title: "Choose a Drive folder",
    autoHideMenuBar: true,
    backgroundColor: "#ffffff",
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      partition: DRIVE_PICK_PARTITION,
    },
  });
  let handedOff = false;
  let dismissOnBlur = false;
  let armBlurAt = 0;
  const handOff = (url: string) => {
    if (handedOff || isInAppPickUrl(url)) return;
    handedOff = true;
    dismissOnBlur = false;
    armBlurAt = Date.now() + 700;
    showPickHandoff(win, url);
    setTimeout(() => {
      if (!win.isDestroyed()) dismissOnBlur = win.isFocused();
    }, 700);
  };
  win.on("focus", () => {
    if (Date.now() < armBlurAt) return;
    dismissOnBlur = true;
  });
  win.on("blur", () => {
    if (!dismissOnBlur || win.isDestroyed()) return;
    win.close();
  });
  win.webContents.on("will-navigate", (event) => {
    if (event.isMainFrame === false) return;
    if (isInAppPickUrl(event.url)) return;
    event.preventDefault();
    handOff(event.url);
  });
  win.webContents.on("will-redirect", (event) => {
    if (event.isMainFrame === false) return;
    if (isInAppPickUrl(event.url)) return;
    event.preventDefault();
    handOff(event.url);
  });
  win.webContents.setWindowOpenHandler(({ url: next }) => {
    if (isInAppPickUrl(next)) void win.loadURL(next);
    else handOff(next);
    return { action: "deny" };
  });
  win.on("closed", onCancel);
  return win;
}

function waitForDrivePick(args: {
  state: string;
  challenge: string;
  clientID: string;
  loginHint: string;
}): Promise<{ code: string; redirectUri: string; id: string } | null> {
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
      const folderId = url.searchParams.get("picked_file_ids")?.split(",")[0]?.trim() ?? "";
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(error ? authDonePage("No folder chosen") : authDonePage("Folder chosen"));
      focusAppAfterAuth();
      const current = pending;
      pending = null;
      if (!current) return;
      clearTimeout(current.timer);
      const addr = current.server.address();
      current.server.close();
      const pickWindow = current.window;
      if (pickWindow && !pickWindow.isDestroyed()) {
        pickWindow.removeAllListeners("closed");
        pickWindow.close();
      }
      if (error === "access_denied" || !code || !/^[a-zA-Z0-9_-]{10,}$/.test(folderId)) {
        resolve(null);
        return;
      }
      if (returnedState !== args.state || !addr || typeof addr === "string") {
        reject(new GoogleAuthError("Google returned an invalid folder choice."));
        return;
      }
      resolve({ code, redirectUri: `http://127.0.0.1:${addr.port}/oauth2redirect`, id: folderId });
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
      const authURL = buildDriveFolderPickerURL({
        clientID: args.clientID,
        redirectURI: redirectUri,
        state: args.state,
        challenge: args.challenge,
        loginHint: args.loginHint,
      });
      const timer = setTimeout(() => {
        failPending(new GoogleAuthError("Folder choice timed out. Finish the prompt in the folder window."));
      }, 300_000);
      const pickWindow = openDrivePickWindow(() => {
        if (pending?.window !== pickWindow) return;
        const current = pending;
        pending = null;
        clearTimeout(current.timer);
        current.server.close();
        resolve(null);
      });
      pending = { reject, server, timer, window: pickWindow };
      void pickWindow.loadURL(authURL).catch(() => {
        failPending(new GoogleAuthError("Could not open the folder window."));
      });
    });
  });
}

/** Whether a scope is already granted. Never opens a consent window. */
export function hasGrantedScope(scope: string): boolean {
  return tokenStore.load()?.scopes.includes(scope) ?? false;
}

/** Forget one stored scope so the next grant asks Google again. The refresh token stays. */
export function dropGrantedScope(scope: string): void {
  const session = tokenStore.load();
  if (!session || !session.scopes.includes(scope)) return;
  tokenStore.save({ ...session, scopes: session.scopes.filter((item) => item !== scope) });
}

function waitForCode(args: {
  state: string;
  challenge: string;
  clientID: string;
  scopes: string[];
  loginHint?: string;
  epoch: number;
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
      focusAppAfterAuth();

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
      if (args.epoch !== signInEpoch) {
        server.close();
        reject(new GoogleAuthError("Sign-in was canceled."));
        return;
      }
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

/** One in-flight refresh per account+refresh-token; concurrent callers share it. */
const refreshFlights = new Map<string, Promise<GoogleSession>>();

export function refreshAccessToken(session: GoogleSession): Promise<GoogleSession> {
  const key = `${session.email.toLowerCase()}\u0000${session.refreshToken}`;
  const existing = refreshFlights.get(key);
  if (existing) return existing;
  const flight = refreshAccessTokenOnce(session).finally(() => {
    if (refreshFlights.get(key) === flight) refreshFlights.delete(key);
  });
  refreshFlights.set(key, flight);
  return flight;
}

async function refreshAccessTokenOnce(session: GoogleSession): Promise<GoogleSession> {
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
  const latest = tokenStore.load();
  // Signed out (or switched account) while the refresh was in flight: saving
  // would resurrect the old session over the sign-out.
  if (!latest || latest.email.toLowerCase() !== session.email.toLowerCase()) {
    throw new GoogleAuthError("Not signed in with Google.");
  }
  // A grant can replace the refresh token while this refresh is in flight. Saving the old
  // result would wipe the new scopes and put back an access token that lacks them.
  if (latest.refreshToken && session.refreshToken && latest.refreshToken !== session.refreshToken) {
    return refreshAccessToken(latest);
  }
  const fromRefresh = (payload.scope ?? "").split(/\s+/).filter(Boolean);
  const next: GoogleSession = {
    ...latest,
    accessToken: payload.access_token,
    expiry: Date.now() + payload.expires_in * 1000,
    refreshToken: payload.refresh_token || latest.refreshToken,
    scopes: fromRefresh.length ? [...new Set([...latest.scopes, ...fromRefresh])] : latest.scopes,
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
  // The body is read inside the deadline. Headers-then-text left a stalled
  // body hanging every sync at its head (validAccessToken) forever.
  const response = await timedFetchText(
    "https://oauth2.googleapis.com/token",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    },
    OAUTH_FETCH_TIMEOUT_MS,
    "Google sign-in",
  );
  if (!response.ok) {
    // Never surface Google's raw payload; keep only the machine code so the
    // renderer can show human copy with a reconnect action.
    let code = "";
    try {
      const parsed = JSON.parse(response.text) as { error?: unknown };
      if (typeof parsed.error === "string" && /^[a-z0-9_.-]+$/i.test(parsed.error)) code = parsed.error;
    } catch { /* non-JSON body: status only */ }
    throw new GoogleAuthError(
      code === "invalid_grant"
        ? "Google sign-in expired (invalid_grant). Reconnect Google to resume syncing."
        : `Google sign-in failed${code ? ` (${code})` : ` (HTTP ${response.status})`}. Try again.`,
    );
  }
  let payload: Partial<TokenResponse>;
  try {
    payload = JSON.parse(response.text) as Partial<TokenResponse>;
  } catch {
    throw new GoogleAuthError("Google returned an unreadable token response.");
  }
  if (
    typeof payload.access_token !== "string" ||
    !payload.access_token ||
    typeof payload.expires_in !== "number" ||
    !Number.isFinite(payload.expires_in) ||
    payload.expires_in <= 0
  ) {
    throw new GoogleAuthError("Google returned an incomplete token response.");
  }
  return payload as TokenResponse;
}

/**
 * The account that actually consented must be the signed-in account. Throws
 * (and the caller saves nothing) on a mismatch or when identity cannot be
 * verified at all.
 */
async function verifyConsenter(tokens: TokenResponse, expectedEmail: string): Promise<void> {
  const profile = await loadProfile(tokens.access_token, tokens.id_token);
  if (profile.email.toLowerCase() !== expectedEmail.toLowerCase()) {
    throw new GoogleAuthError(
      `That grant was for ${profile.email}, not ${expectedEmail}. Nothing was saved; try again and pick ${expectedEmail}.`,
    );
  }
}

/**
 * Folder-picker tokens carry only drive.file, so userinfo may not answer.
 * tokeninfo still names the account when Google returns an email for the
 * token; a named mismatch is refused, an unnamed token is left to the picker
 * flow (the folder id it returns is useless to another account's token).
 */
async function verifyPickerAccount(accessToken: string, expectedEmail: string): Promise<void> {
  let email: string | undefined;
  try {
    const response = await timedFetchText(
      "https://oauth2.googleapis.com/tokeninfo",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ access_token: accessToken }),
      },
      OAUTH_FETCH_TIMEOUT_MS,
      "Google profile",
    );
    if (response.ok) {
      email = (JSON.parse(response.text) as { email?: string }).email;
    }
  } catch {
    return;
  }
  if (email && email.toLowerCase() !== expectedEmail.toLowerCase()) {
    throw new GoogleAuthError(
      `That folder was picked as ${email}, not ${expectedEmail}. Nothing was saved.`,
    );
  }
}

async function loadProfile(
  accessToken: string,
  idToken?: string,
): Promise<{ email: string; name: string; picture?: string }> {
  try {
    const response = await timedFetchText(
      "https://openidconnect.googleapis.com/v1/userinfo",
      { headers: { Authorization: `Bearer ${accessToken}` } },
      OAUTH_FETCH_TIMEOUT_MS,
      "Google profile",
    );
    if (response.ok) {
      const payload = JSON.parse(response.text) as { email?: string; name?: string; picture?: string };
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
