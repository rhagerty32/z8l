import { generateDraftReply, generateSummary as generateAppleSummary } from "../appleIntelligence.js";
import { completeOpenAi, parseDraftJson, testOpenAiKey } from "./openai.js";
import { completeAnthropic, testAnthropicKey } from "./anthropic.js";
import { completeGemini, testGeminiKey } from "./gemini.js";
import { completeCodex } from "./codexCli.js";
import { completeClaude } from "./claudeCli.js";
import { completeCursor } from "./cursorCli.js";
import { completeChatGpt, listChatGptModels } from "./chatgptResponses.js";
import { errorFromUnknown, toTestResult, type AiFetch } from "./http.js";
import { extractJsonObject, asRecord, asString } from "./jsonParse.js";
import {
  AiProviderError,
  type AiCompleteMode,
  type AiKeyKind,
  type AiProviderConfig,
  type AiTestResult,
  type DraftReplyResult,
  type GeneratedSummary,
} from "./types.js";
import { defaultCliIo, type CliIo } from "./cli.js";

export type CompleteDeps = {
  fetchImpl: AiFetch;
  io?: CliIo;
  config: AiProviderConfig;
  keys?: Partial<Record<AiKeyKind, string>>;
  accessToken?: string;
};

const globalFetch: AiFetch = (input, init) => fetch(input, init);

function modelFor(config: AiProviderConfig, mode: AiCompleteMode): string {
  return mode === "suggest" ? config.autocompleteModel || config.model : config.model;
}

function keyFor(kind: AiKeyKind, deps: CompleteDeps): string {
  const key = deps.keys?.[kind] ?? "";
  if (!key) {
    throw new AiProviderError(
      "invalid_key",
      "No API key saved for this provider.",
      "Add a key in Settings › AI.",
    );
  }
  return key;
}

async function completeRaw(
  prompt: string,
  mode: AiCompleteMode,
  deps: CompleteDeps,
): Promise<string> {
  const config = deps.config;
  const fetchImpl = deps.fetchImpl;
  const io = deps.io ?? defaultCliIo;
  const model = modelFor(config, mode);
  switch (config.kind) {
    case "openai":
      return completeOpenAi({ key: keyFor("openai", deps), model, prompt, mode, fetchImpl });
    case "openai-compat":
      return completeOpenAi({
        key: keyFor("openai-compat", deps),
        model,
        prompt,
        mode,
        fetchImpl,
        baseUrl: config.baseUrl,
      });
    case "anthropic":
      return completeAnthropic({ key: keyFor("anthropic", deps), model, prompt, mode, fetchImpl });
    case "gemini":
      return completeGemini({ key: keyFor("gemini", deps), model, prompt, mode, fetchImpl });
    case "chatgpt": {
      const accessToken = deps.accessToken?.trim() ?? "";
      if (!accessToken) {
        throw new AiProviderError(
          "session_expired",
          "Your ChatGPT connection expired.",
          "Sign in with ChatGPT again.",
        );
      }
      return completeChatGpt({ accessToken, model, prompt, mode, fetchImpl });
    }
    case "codex":
      return completeCodex({ prompt, model, mode, io });
    case "claude":
      return completeClaude({ prompt, model, mode, io });
    case "cursor":
      return completeCursor({ prompt, model, mode, io });
    case "apple":
    case "none":
      throw new AiProviderError(
        "unknown",
        "No AI provider is set.",
        "Set one up in Settings › AI.",
      );
  }
}

export async function completeDraft(prompt: string, deps: CompleteDeps): Promise<DraftReplyResult> {
  const config = deps.config;
  if (config.kind === "none" || config.kind === "apple") {
    return generateDraftReply(prompt);
  }
  const raw = await completeRaw(prompt, "draft", deps);
  return parseDraftJson(raw);
}

export async function completeSuggest(prompt: string, deps: CompleteDeps): Promise<DraftReplyResult> {
  const config = deps.config;
  if (config.kind === "none" || config.kind === "apple") {
    return generateDraftReply(prompt);
  }
  const raw = await completeRaw(prompt, "suggest", deps);
  return parseDraftJson(raw);
}

export async function completeSummary(prompt: string, deps: CompleteDeps): Promise<GeneratedSummary> {
  const config = deps.config;
  if (config.kind === "none" || config.kind === "apple") {
    return generateAppleSummary(prompt);
  }
  const raw = await completeRaw(prompt, "summary", deps);
  const parsed = asRecord(extractJsonObject(raw));
  const summary = asString(parsed?.summary) || parseDraftJson(raw).body;
  if (!summary.trim()) {
    throw new AiProviderError("unknown", "The provider returned an empty summary.", "Try again in a moment.");
  }
  return { summary: summary.trim() };
}

export async function testSavedConnection(deps: CompleteDeps): Promise<AiTestResult> {
  const config = deps.config;
  const fetchImpl = deps.fetchImpl;
  try {
    switch (config.kind) {
      case "openai":
        await testOpenAiKey(keyFor("openai", deps), config.model, fetchImpl);
        return { ok: true };
      case "openai-compat":
        await testOpenAiKey(keyFor("openai-compat", deps), config.model, fetchImpl, config.baseUrl);
        return { ok: true };
      case "anthropic":
        await testAnthropicKey(keyFor("anthropic", deps), config.model, fetchImpl);
        return { ok: true };
      case "gemini":
        await testGeminiKey(keyFor("gemini", deps), config.model, fetchImpl);
        return { ok: true };
      case "chatgpt": {
        const accessToken = deps.accessToken?.trim() ?? "";
        if (!accessToken) {
          throw new AiProviderError(
            "session_expired",
            "Your ChatGPT connection expired.",
            "Sign in with ChatGPT again.",
          );
        }
        await listChatGptModels(accessToken, fetchImpl);
        return { ok: true };
      }
      case "codex":
      case "claude":
      case "cursor":
        await completeRaw('Reply with {"kind":"thanks","body":"ok","signOff":""}', "suggest", deps);
        return { ok: true };
      default:
        return { ok: false, code: "unknown", message: "No provider to test.", fix: "Pick a provider first." };
    }
  } catch (error) {
    return toTestResult(error);
  }
}

export async function testPastedKey(input: {
  kind: AiKeyKind;
  key: string;
  model: string;
  baseUrl?: string;
  fetchImpl: AiFetch;
}): Promise<AiTestResult> {
  try {
    if (input.kind === "openai") await testOpenAiKey(input.key, input.model, input.fetchImpl);
    else if (input.kind === "openai-compat") {
      await testOpenAiKey(input.key, input.model, input.fetchImpl, input.baseUrl);
    } else if (input.kind === "anthropic") await testAnthropicKey(input.key, input.model, input.fetchImpl);
    else await testGeminiKey(input.key, input.model, input.fetchImpl);
    return { ok: true };
  } catch (error) {
    return toTestResult(error);
  }
}

export function completeErrorMessage(error: unknown): string {
  return errorFromUnknown(error).message;
}

export { globalFetch };
