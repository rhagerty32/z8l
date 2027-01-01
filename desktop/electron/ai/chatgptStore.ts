import fs from "node:fs";
import path from "node:path";
import { secretFile } from "../secretFile.js";
import { userDataDir } from "../paths.js";
import { newHostId } from "./chatgptOAuth.js";
import { accessTokenForRecord, type ChatGptRecord, type ChatGptSignInStore } from "./chatgptSignIn.js";
import { AiProviderError } from "./types.js";
import type { AiFetch } from "./http.js";

const credentials = secretFile(() => path.join(userDataDir(), "ai-chatgpt.bin"));

function hostPath(): string {
  return path.join(userDataDir(), "chatgpt-host.json");
}

export function loadChatGptHostId(): string {
  try {
    const raw = JSON.parse(fs.readFileSync(hostPath(), "utf8")) as { id?: string };
    if (typeof raw.id === "string" && raw.id.startsWith("urn:uuid:")) return raw.id;
  } catch {
    /* create */
  }
  const id = newHostId();
  fs.mkdirSync(path.dirname(hostPath()), { recursive: true });
  fs.writeFileSync(hostPath(), JSON.stringify({ id }), { mode: 0o600 });
  return id;
}

function parseRecord(raw: string | null): ChatGptRecord | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as ChatGptRecord;
    if (!value || typeof value !== "object" || typeof value.clientId !== "string") return null;
    return {
      email: typeof value.email === "string" ? value.email : "",
      issuer: typeof value.issuer === "string" ? value.issuer : "",
      subject: typeof value.subject === "string" ? value.subject : "",
      clientId: value.clientId,
      hostId: typeof value.hostId === "string" && value.hostId ? value.hostId : loadChatGptHostId(),
      idToken: typeof value.idToken === "string" ? value.idToken : "",
      accessToken: typeof value.accessToken === "string" ? value.accessToken : "",
      refreshToken: typeof value.refreshToken === "string" ? value.refreshToken : "",
      tokenType: typeof value.tokenType === "string" ? value.tokenType : "Bearer",
      expiresAt: typeof value.expiresAt === "number" ? value.expiresAt : 0,
      earliestRefreshAt: typeof value.earliestRefreshAt === "number" ? value.earliestRefreshAt : null,
      scopes: Array.isArray(value.scopes) ? value.scopes.filter((item) => typeof item === "string") : [],
      savedAt: typeof value.savedAt === "string" ? value.savedAt : "",
      sharing: value.sharing === true,
    };
  } catch {
    return null;
  }
}

export function loadChatGptRecord(): ChatGptRecord | null {
  return parseRecord(credentials.load());
}

export function saveChatGptRecord(record: ChatGptRecord): void {
  credentials.save(JSON.stringify(record));
}

export function clearChatGptRecord(): void {
  credentials.clear();
}

export function chatgptDiskStore(): ChatGptSignInStore {
  return {
    hostId: loadChatGptHostId,
    load: loadChatGptRecord,
    save: saveChatGptRecord,
  };
}

export function chatgptPublicSnapshot(record = loadChatGptRecord()): {
  email: string;
  sharing: boolean;
  signedIn: boolean;
  clientId: boolean;
} {
  return {
    email: record?.email ?? "",
    sharing: Boolean(record?.sharing && record.accessToken),
    signedIn: Boolean(record?.accessToken && record.sharing),
    clientId: Boolean(record?.clientId),
  };
}

export async function loadChatGptAccessToken(fetchImpl: AiFetch): Promise<string> {
  const store = chatgptDiskStore();
  const record = store.load();
  if (!record?.clientId) {
    throw new AiProviderError("session_expired", "Sign in with ChatGPT to draft replies.", "Continue with ChatGPT in Settings › AI.");
  }
  if (!record.accessToken && !record.refreshToken) {
    throw new AiProviderError("session_expired", "Your ChatGPT connection expired.", "Sign in with ChatGPT again.");
  }
  const next = await accessTokenForRecord({ record, fetchImpl, store });
  return next.accessToken;
}
