/**
 * Sign in with ChatGPT (open-source ChatGPT plan usage).
 * Official contract: https://developers.openai.com/siwc/token-sharing-open-source/sign-in.md
 * T3 Code (MIT, Copyright (c) 2026 T3 Tools Inc.) uses the same endpoints and scopes.
 */
import crypto from "node:crypto";
import { OAUTH_FETCH_TIMEOUT_MS, fetchTextWithTimeout } from "../fetchTimeout.js";
import { jsonFetch, type AiFetch } from "./http.js";
import { AiProviderError } from "./types.js";

export const SIWC = {
  issuer: "https://auth.openai.com",
  discovery: "https://auth.openai.com/.well-known/openid-configuration",
  authorize: "https://auth.openai.com/api/accounts/authorize",
  token: "https://auth.openai.com/api/accounts/oauth/token",
  jwks: "https://auth.openai.com/.well-known/jwks.json",
  resource: "https://api.openai.com/v1",
  dynamicClient: "dynamic_agent_client",
  agentName: "z8l",
  scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
  requiredScope: "chatgpt.tokens.use.direct",
  usageUrl: "https://chatgpt.com/#settings/Usage",
  identityScopes: ["openid", "profile", "email"] as const,
} as const;

export type SiwcDiscovery = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  revocation_endpoint?: string;
};

export const DOCUMENTED_DISCOVERY: SiwcDiscovery = {
  issuer: SIWC.issuer,
  authorization_endpoint: SIWC.authorize,
  token_endpoint: SIWC.token,
  jwks_uri: SIWC.jwks,
};

export type Pkce = { state: string; nonce: string; verifier: string; challenge: string };

export function randomValue(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function createPkce(): Pkce {
  const verifier = randomValue(64);
  return {
    state: randomValue(),
    nonce: randomValue(),
    verifier,
    challenge: crypto.createHash("sha256").update(verifier).digest("base64url"),
  };
}

export function parseScopes(scope: string | undefined): string[] {
  return (scope ?? "").split(/[+\s]+/).map((item) => item.trim()).filter(Boolean);
}

export function hasPlanUsage(scopes: string[]): boolean {
  return scopes.includes(SIWC.requiredScope);
}

function sameIssuerOrigin(url: string, issuer: string): boolean {
  try {
    return new URL(url).origin === new URL(issuer).origin;
  } catch {
    return false;
  }
}

export function validateDiscovery(raw: SiwcDiscovery): SiwcDiscovery {
  if (raw.issuer !== SIWC.issuer) {
    throw new AiProviderError("network", "ChatGPT sign-in configuration could not be verified.", "Try again in a moment.");
  }
  const urls = [raw.authorization_endpoint, raw.token_endpoint, raw.jwks_uri, raw.revocation_endpoint].filter(
    (item): item is string => Boolean(item),
  );
  if (urls.some((url) => !sameIssuerOrigin(url, raw.issuer))) {
    throw new AiProviderError("network", "ChatGPT sign-in configuration could not be verified.", "Try again in a moment.");
  }
  return raw;
}

export async function discoverSiwc(fetchImpl: AiFetch, discoveryUrl = SIWC.discovery): Promise<SiwcDiscovery> {
  try {
    const raw = await jsonFetch<SiwcDiscovery>(
      fetchImpl,
      discoveryUrl,
      { method: "GET" },
      OAUTH_FETCH_TIMEOUT_MS,
      "ChatGPT discovery",
    );
    return validateDiscovery({
      issuer: raw.issuer,
      authorization_endpoint: raw.authorization_endpoint,
      token_endpoint: raw.token_endpoint,
      jwks_uri: raw.jwks_uri,
      revocation_endpoint: typeof raw.revocation_endpoint === "string" ? raw.revocation_endpoint : undefined,
    });
  } catch (error) {
    if (error instanceof AiProviderError && error.message.includes("could not be verified")) throw error;
    return DOCUMENTED_DISCOVERY;
  }
}

export type AuthorizeInput = {
  endpoints: SiwcDiscovery;
  redirectUri: string;
  pkce: Pkce;
  hostId: string;
  clientId?: string;
  email?: string;
  idTokenHint?: string;
  forceConsent?: boolean;
};

export function buildAuthorizeUrl(input: AuthorizeInput): string {
  const firstTime = !input.clientId;
  const params = new URLSearchParams({
    client_id: input.clientId || SIWC.dynamicClient,
    ext_agent_host_id: input.hostId,
    response_type: "code",
    redirect_uri: input.redirectUri,
    scope: SIWC.scope,
    resource: SIWC.resource,
    state: input.pkce.state,
    nonce: input.pkce.nonce,
    code_challenge_method: "S256",
    code_challenge: input.pkce.challenge,
  });
  if (firstTime) params.set("agent_name_hint", SIWC.agentName);
  else {
    if (input.email) params.set("login_hint", input.email);
    if (input.idTokenHint) params.set("id_token_hint", input.idTokenHint);
    if (input.forceConsent) params.set("prompt", "consent");
  }
  const url = new URL(input.endpoints.authorization_endpoint);
  url.search = params.toString();
  return url.toString();
}

export type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  id_token?: string;
  token_type: string;
  expires_in: number;
  scope?: string;
  earliest_refresh_at?: number | string;
  error?: string;
};

function tokenError(body: TokenResponse | null, status: number): AiProviderError {
  const code = body?.error ?? "";
  if (code === "invalid_grant" || code === "invalid_refresh_token" || code === "token_expired" || code === "refresh_token_expired" || code === "refresh_token_invalidated" || code === "refresh_token_reused") {
    return new AiProviderError(
      "session_expired",
      "Your ChatGPT connection expired.",
      "Sign in with ChatGPT again.",
    );
  }
  if (code === "invalid_client") {
    return new AiProviderError("unknown", "ChatGPT didn’t recognize this app registration.", "Sign in with ChatGPT again.");
  }
  if (status >= 500 || status === 429) {
    return new AiProviderError("network", "Couldn’t reach ChatGPT sign-in.", "Try again in a moment.");
  }
  return new AiProviderError("unknown", "ChatGPT sign-in could not be completed.", "Start again.");
}

async function tokenRequest(fetchImpl: AiFetch, endpoint: string, body: URLSearchParams): Promise<TokenResponse> {
  const response = await fetchTextWithTimeout(
    fetchImpl,
    endpoint,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: body.toString(),
    },
    OAUTH_FETCH_TIMEOUT_MS,
    "ChatGPT token",
  );
  let payload: TokenResponse | null = null;
  try {
    payload = response.text.trim() ? (JSON.parse(response.text) as TokenResponse) : null;
  } catch {
    payload = null;
  }
  if (!response.ok || !payload?.access_token || typeof payload.expires_in !== "number") {
    throw tokenError(payload, response.status);
  }
  return payload;
}

export async function exchangeAuthorizationCode(input: {
  fetchImpl: AiFetch;
  tokenEndpoint: string;
  clientId: string;
  code: string;
  verifier: string;
  redirectUri: string;
}): Promise<TokenResponse> {
  try {
    return await tokenRequest(
      input.fetchImpl,
      input.tokenEndpoint,
      new URLSearchParams({
        grant_type: "authorization_code",
        client_id: input.clientId,
        code: input.code,
        code_verifier: input.verifier,
        redirect_uri: input.redirectUri,
        resource: SIWC.resource,
      }),
    );
  } catch (error) {
    if (error instanceof AiProviderError && error.code === "invalid_key") {
      throw new AiProviderError(
        "session_expired",
        "This sign-in code expired.",
        "Sign in with ChatGPT again.",
      );
    }
    throw error;
  }
}

export async function refreshAccessToken(input: {
  fetchImpl: AiFetch;
  tokenEndpoint: string;
  clientId: string;
  refreshToken: string;
}): Promise<TokenResponse> {
  return tokenRequest(
    input.fetchImpl,
    input.tokenEndpoint,
    new URLSearchParams({
      grant_type: "refresh_token",
      client_id: input.clientId,
      refresh_token: input.refreshToken,
      resource: SIWC.resource,
    }),
  );
}

export async function revokeRefreshToken(input: {
  fetchImpl: AiFetch;
  revocationEndpoint: string;
  clientId: string;
  refreshToken: string;
}): Promise<boolean> {
  try {
    const response = await fetchTextWithTimeout(
      input.fetchImpl,
      input.revocationEndpoint,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          token: input.refreshToken,
          token_type_hint: "refresh_token",
          client_id: input.clientId,
        }).toString(),
      },
      OAUTH_FETCH_TIMEOUT_MS,
      "ChatGPT revoke",
    );
    return response.status === 200;
  } catch {
    return false;
  }
}

export function parseCallback(url: URL, expectedState: string, savedClientId?: string): {
  code: string;
  clientId: string;
  scopes: string[];
} {
  const state = url.searchParams.get("state") ?? "";
  if (state !== expectedState) {
    throw new AiProviderError("unknown", "ChatGPT sign-in could not be verified.", "Start again.");
  }
  const error = url.searchParams.get("error");
  if (error === "access_denied") {
    throw new AiProviderError(
      "plan_declined",
      "ChatGPT plan use isn’t enabled.",
      "Sign in again and allow “Use your ChatGPT plan”, or use Codex or an API key.",
    );
  }
  if (error) {
    throw new AiProviderError("unknown", "ChatGPT sign-in could not be completed.", "Start again.");
  }
  const code = url.searchParams.get("code") ?? "";
  const issued = url.searchParams.get("client_id") ?? "";
  if (savedClientId && issued && issued !== savedClientId) {
    throw new AiProviderError("unknown", "ChatGPT returned a different app registration.", "Start again. Your saved connection is unchanged.");
  }
  const clientId = savedClientId || issued;
  if (!code || !clientId || clientId === SIWC.dynamicClient || !clientId.startsWith("oaiapp_")) {
    throw new AiProviderError("unknown", "ChatGPT registration is incomplete.", "Sign in with ChatGPT again.");
  }
  return { code, clientId, scopes: parseScopes(url.searchParams.get("scope") ?? "") };
}

export function earliestRefreshAt(value: unknown, _now?: number): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value > 1e12 ? value : value * 1000;
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function hostIdFromUuid(id: string): string {
  const trimmed = id.trim();
  if (trimmed.startsWith("urn:uuid:")) return trimmed;
  return `urn:uuid:${trimmed}`;
}

export function newHostId(): string {
  return hostIdFromUuid(crypto.randomUUID());
}
