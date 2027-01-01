import { shell, type IpcMain, type WebContents } from "electron";
import { loadAiConfig, saveAiConfig, clearAiConfig } from "./config.js";
import { clearAllAiKeys, clearAiKey, loadAiKeys, saveAiKey } from "./credentials.js";
import { detectAi, readEnvKey } from "./detect.js";
import { completeSummary, globalFetch, testPastedKey, testSavedConnection, type CompleteDeps } from "./complete.js";
import { allowedAiUrl, errorFromUnknown } from "./http.js";
import { validateBaseUrl, validatePastedKey } from "./keyValidate.js";
import { cancelAiLogin, installVendorCli, loginVendorCli } from "./setup.js";
import { cancelChatGptSignIn, logoutChatGpt, signInWithChatGpt } from "./chatgptSignIn.js";
import { chatgptDiskStore, loadChatGptAccessToken } from "./chatgptStore.js";
import { listChatGptModels, pickDefaultModels } from "./chatgptResponses.js";
import { aiConnectionStatus } from "./status.js";
import { logoutCodex } from "./codexCli.js";
import {
  DEFAULT_MODELS,
  withDefaults,
  type AiCliId,
  type AiKeyKind,
} from "./types.js";

const KEY_KINDS: AiKeyKind[] = ["openai", "anthropic", "gemini", "openai-compat"];
const CLI_IDS: AiCliId[] = ["codex", "claude", "cursor"];

function emit(sender: WebContents, payload: unknown): void {
  if (!sender.isDestroyed()) sender.send("z8l:ai-setup", payload);
}

export async function aiCompleteDeps(): Promise<CompleteDeps> {
  const config = loadAiConfig();
  const accessToken = config.kind === "chatgpt" ? await loadChatGptAccessToken(globalFetch) : undefined;
  return { fetchImpl: globalFetch, keys: loadAiKeys(), config, accessToken };
}

export function registerAiIpc(ipcMain: IpcMain): void {
  ipcMain.handle("z8l:ai-detect", () => detectAi());
  ipcMain.handle("z8l:ai-status", () => aiConnectionStatus());

  ipcMain.handle("z8l:ai-validate-key", (_event, payload: unknown) => {
    const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const kind = KEY_KINDS.includes(body.kind as AiKeyKind) ? (body.kind as AiKeyKind) : "openai";
    return validatePastedKey(kind, typeof body.key === "string" ? body.key : "");
  });

  ipcMain.handle("z8l:ai-test-key", async (_event, payload: unknown) => {
    const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const kind = KEY_KINDS.includes(body.kind as AiKeyKind) ? (body.kind as AiKeyKind) : "openai";
    const key = typeof body.key === "string" ? body.key.trim() : "";
    const hint = validatePastedKey(kind, key);
    if (!hint.ok) return { ok: false, code: "invalid_key", message: hint.message, fix: "Paste a valid key." };
    const defaults = DEFAULT_MODELS[kind];
    return testPastedKey({
      kind,
      key,
      model: typeof body.model === "string" && body.model.trim() ? body.model.trim() : defaults.model,
      baseUrl: typeof body.baseUrl === "string" ? body.baseUrl : undefined,
      fetchImpl: globalFetch,
    });
  });

  ipcMain.handle("z8l:ai-set-key", async (_event, payload: unknown) => {
    const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const kind = KEY_KINDS.includes(body.kind as AiKeyKind) ? (body.kind as AiKeyKind) : null;
    if (!kind) return { ok: false, code: "unknown", message: "Unknown provider.", fix: "Pick OpenAI, Anthropic, or Gemini." };
    const key = typeof body.key === "string" ? body.key.trim() : "";
    const hint = validatePastedKey(kind, key);
    if (!hint.ok) return { ok: false, code: "invalid_key", message: hint.message, fix: "Paste a valid key." };
    let baseUrl = "";
    if (kind === "openai-compat") {
      const urlHint = validateBaseUrl(typeof body.baseUrl === "string" ? body.baseUrl : "");
      if (!urlHint.ok) return { ok: false, code: "unknown", message: urlHint.message, fix: "Use an https API base URL." };
      baseUrl = String(body.baseUrl).trim().replace(/\/+$/, "");
    }
    const defaults = DEFAULT_MODELS[kind];
    const tested = await testPastedKey({
      kind,
      key,
      model: defaults.model,
      baseUrl,
      fetchImpl: globalFetch,
    });
    if (!tested.ok) return tested;
    saveAiKey(kind, key);
    saveAiConfig(withDefaults(kind, { baseUrl }));
    return { ok: true, status: await aiConnectionStatus() };
  });

  ipcMain.handle("z8l:ai-use-env-key", async (_event, payload: unknown) => {
    const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const kind = KEY_KINDS.includes(body.kind as AiKeyKind) ? (body.kind as AiKeyKind) : "openai";
    const key = readEnvKey(kind);
    if (!key) {
      return {
        ok: false,
        code: "invalid_key",
        message: "That environment variable isn’t set.",
        fix: "Paste a key instead, or export it in your shell and reopen z8l.",
      };
    }
    const defaults = DEFAULT_MODELS[kind];
    const tested = await testPastedKey({ kind, key, model: defaults.model, fetchImpl: globalFetch });
    if (!tested.ok) return tested;
    saveAiKey(kind, key);
    saveAiConfig(withDefaults(kind));
    return { ok: true, status: await aiConnectionStatus() };
  });

  ipcMain.handle("z8l:ai-use-cli", async (event, payload: unknown) => {
    const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const id = CLI_IDS.includes(body.id as AiCliId) ? (body.id as AiCliId) : null;
    if (!id) return { ok: false, message: "Unknown CLI." };
    try {
      const detection = await detectAi();
      const cli = detection.clis.find((row) => row.id === id);
      if (!cli?.installed) {
        return {
          ok: false,
          needsInstall: true,
          message:
            id === "cursor"
              ? "Cursor Agent CLI isn’t installed."
              : `${cli?.name ?? "That CLI"} isn’t installed yet.`,
          fix:
            id === "cursor"
              ? "Install Cursor, then turn on the Agent CLI."
              : "Confirm install on the next step. We’ll run it for you.",
        };
      }
      if (!cli.signedIn) {
        await loginVendorCli(id, (next) => emit(event.sender, next));
      }
      saveAiConfig(withDefaults(id));
      return { ok: true, status: await aiConnectionStatus() };
    } catch (error) {
      const mapped = errorFromUnknown(error);
      emit(event.sender, { phase: "signin", status: "error", message: mapped.message });
      return { ok: false, code: mapped.code, message: mapped.message, fix: mapped.fix };
    }
  });

  ipcMain.handle("z8l:ai-install-cli", async (event, payload: unknown) => {
    const id = payload === "codex" || payload === "claude" ? payload : null;
    if (!id) return { ok: false, message: "Cursor needs the Cursor app." };
    try {
      await installVendorCli(id, (next) => emit(event.sender, next));
      return { ok: true, detection: await detectAi() };
    } catch (error) {
      const mapped = errorFromUnknown(error);
      emit(event.sender, { phase: "install", status: "error", message: mapped.message, command: "" });
      return { ok: false, message: mapped.message, fix: mapped.fix };
    }
  });

  ipcMain.handle("z8l:ai-login", async (event, payload: unknown) => {
    const id = CLI_IDS.includes(payload as AiCliId) ? (payload as AiCliId) : null;
    if (!id) return { ok: false, message: "Unknown CLI." };
    try {
      await loginVendorCli(id, (next) => emit(event.sender, next));
      saveAiConfig(withDefaults(id));
      return { ok: true, status: await aiConnectionStatus() };
    } catch (error) {
      const mapped = errorFromUnknown(error);
      emit(event.sender, { phase: "signin", status: "error", message: mapped.message });
      return { ok: false, code: mapped.code, message: mapped.message, fix: mapped.fix };
    }
  });

  ipcMain.handle("z8l:ai-cancel-login", () => {
    cancelAiLogin();
    cancelChatGptSignIn();
    return { ok: true };
  });

  ipcMain.handle("z8l:ai-chatgpt-signin", async (event, payload: unknown) => {
    const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    try {
      const record = await signInWithChatGpt({
        fetchImpl: globalFetch,
        openUrl: (url) => shell.openExternal(url),
        store: chatgptDiskStore(),
        emit: (next) => emit(event.sender, next),
        forceConsent: body.forceConsent === true,
        newAccount: body.newAccount === true,
      });
      const listed = await listChatGptModels(record.accessToken, globalFetch).catch(() => []);
      const picked = pickDefaultModels(listed);
      const current = loadAiConfig();
      saveAiConfig(
        withDefaults("chatgpt", {
          model: picked.model,
          autocompleteModel: picked.autocompleteModel,
          chatgptWelcomeSeen: current.chatgptWelcomeSeen,
        }),
      );
      return { ok: true, status: await aiConnectionStatus() };
    } catch (error) {
      const mapped = errorFromUnknown(error);
      emit(event.sender, { phase: "signin", status: "error", message: mapped.message });
      if (mapped.code === "plan_declined") {
        const current = loadAiConfig();
        saveAiConfig(withDefaults("chatgpt", { chatgptWelcomeSeen: current.chatgptWelcomeSeen }));
      }
      return { ok: false, code: mapped.code, message: mapped.message, fix: mapped.fix };
    }
  });

  ipcMain.handle("z8l:ai-chatgpt-welcome", async () => {
    const current = loadAiConfig();
    saveAiConfig({ ...current, chatgptWelcomeSeen: true });
    return { ok: true, status: await aiConnectionStatus() };
  });

  ipcMain.handle("z8l:ai-logout", async () => {
    const config = loadAiConfig();
    try {
      if (config.kind === "codex") await logoutCodex();
      if (config.kind === "chatgpt") await logoutChatGpt({ fetchImpl: globalFetch, store: chatgptDiskStore() });
    } catch {
      /* still clear local choice */
    }
    clearAllAiKeys();
    clearAiConfig();
    return { ok: true, status: await aiConnectionStatus() };
  });

  ipcMain.handle("z8l:ai-clear-key", async (_event, payload: unknown) => {
    const kind = KEY_KINDS.includes(payload as AiKeyKind) ? (payload as AiKeyKind) : null;
    if (kind) clearAiKey(kind);
    const config = loadAiConfig();
    if (kind && config.kind === kind) clearAiConfig();
    return { ok: true, status: await aiConnectionStatus() };
  });

  ipcMain.handle("z8l:ai-set-models", (_event, payload: unknown) => {
    const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const current = loadAiConfig();
    const next = saveAiConfig({
      ...current,
      model: typeof body.model === "string" ? body.model.trim() : current.model,
      autocompleteModel:
        typeof body.autocompleteModel === "string" ? body.autocompleteModel.trim() : current.autocompleteModel,
    });
    return next;
  });

  ipcMain.handle("z8l:ai-test", async () => testSavedConnection(await aiCompleteDeps()));

  ipcMain.handle("z8l:ai-open-url", (_event, url: unknown) => {
    if (typeof url !== "string" || !allowedAiUrl(url)) return { ok: false };
    return shell.openExternal(url).then(
      () => ({ ok: true }),
      () => ({ ok: false }),
    );
  });

  ipcMain.handle("z8l:ai-copy-command", async (_event, command: unknown) => {
    if (typeof command !== "string" || !command.trim()) return { ok: false };
    const { clipboard } = await import("electron");
    clipboard.writeText(command.trim());
    return { ok: true };
  });
}

export async function generateAiSummary(prompt: string) {
  return completeSummary(prompt, await aiCompleteDeps());
}
