import { draftStatus as appleDraftStatus } from "../appleIntelligence.js";
import { loadAiConfig } from "./config.js";
import { aiKeyLast4, hasAiKey } from "./credentials.js";
import { chatgptPublicSnapshot } from "./chatgptStore.js";
import { detectAi } from "./detect.js";
import { connectedLabel, type AiConnectionStatus } from "./types.js";
import { defaultCliIo, type CliIo } from "./cli.js";

export async function aiConnectionStatus(io: CliIo = defaultCliIo): Promise<AiConnectionStatus> {
  const config = loadAiConfig();
  const apple = await appleDraftStatus();
  const detection = await detectAi(io);

  if (config.kind === "chatgpt") {
    const chatgpt = chatgptPublicSnapshot();
    return {
      kind: "chatgpt",
      label: chatgpt.signedIn
        ? connectedLabel({ kind: "chatgpt" })
        : chatgpt.clientId
          ? "ChatGPT isn’t signed in"
          : "Continue with ChatGPT",
      ready: chatgpt.signedIn,
      needsSetup: !chatgpt.clientId && !chatgpt.signedIn,
      needsSignIn: Boolean(chatgpt.clientId && !chatgpt.signedIn),
      model: config.model,
      autocompleteModel: config.autocompleteModel,
      keyLast4: "",
      baseUrl: "",
      account: chatgpt.email,
      usingChatGptPlan: chatgpt.signedIn,
      showWelcome: chatgpt.signedIn && config.chatgptWelcomeSeen !== true,
    };
  }
  if (config.kind === "codex") {
    const cli = detection.clis.find((row) => row.id === "codex");
    const signedIn = Boolean(cli?.signedIn);
    return {
      kind: "codex",
      label: signedIn
        ? connectedLabel({ kind: "codex", plan: cli?.plan, account: cli?.account })
        : "Codex isn’t signed in",
      ready: signedIn,
      needsSetup: !cli?.installed,
      needsSignIn: Boolean(cli?.installed && !signedIn),
      model: config.model,
      autocompleteModel: config.autocompleteModel,
      keyLast4: "",
      baseUrl: "",
    };
  }
  if (config.kind === "claude") {
    const cli = detection.clis.find((row) => row.id === "claude");
    const signedIn = Boolean(cli?.signedIn);
    return {
      kind: "claude",
      label: signedIn
        ? connectedLabel({ kind: "claude", account: cli?.account })
        : "Claude Code isn’t signed in",
      ready: signedIn,
      needsSetup: !cli?.installed,
      needsSignIn: Boolean(cli?.installed && !signedIn),
      model: config.model,
      autocompleteModel: config.autocompleteModel,
      keyLast4: "",
      baseUrl: "",
    };
  }
  if (config.kind === "cursor") {
    const cli = detection.clis.find((row) => row.id === "cursor");
    const signedIn = Boolean(cli?.signedIn);
    return {
      kind: "cursor",
      label: signedIn ? connectedLabel({ kind: "cursor" }) : "Cursor isn’t signed in",
      ready: signedIn,
      needsSetup: !cli?.installed,
      needsSignIn: Boolean(cli?.installed && !signedIn),
      model: config.model,
      autocompleteModel: config.autocompleteModel,
      keyLast4: "",
      baseUrl: "",
    };
  }
  if (config.kind === "openai" || config.kind === "anthropic" || config.kind === "gemini" || config.kind === "openai-compat") {
    const ready = hasAiKey(config.kind);
    return {
      kind: config.kind,
      label: ready
        ? connectedLabel({ kind: config.kind, keyLast4: aiKeyLast4(config.kind) })
        : "Add an API key to finish setup",
      ready,
      needsSetup: !ready,
      needsSignIn: false,
      model: config.model,
      autocompleteModel: config.autocompleteModel,
      keyLast4: ready ? aiKeyLast4(config.kind) : "",
      baseUrl: config.baseUrl,
    };
  }

  if (apple.available) {
    return {
      kind: "apple",
      label: connectedLabel({ kind: "apple" }),
      ready: true,
      needsSetup: false,
      needsSignIn: false,
      model: "",
      autocompleteModel: "",
      keyLast4: "",
      baseUrl: "",
    };
  }

  return {
    kind: "none",
    label: "Set up AI to draft replies",
    ready: false,
    needsSetup: true,
    needsSignIn: false,
    model: "",
    autocompleteModel: "",
    keyLast4: "",
    baseUrl: "",
  };
}

export async function aiDraftStatus(io: CliIo = defaultCliIo): Promise<{
  available: boolean;
  help: string;
  needsSetup: boolean;
  needsSignIn: boolean;
  connectedLabel: string;
  usingChatGptPlan: boolean;
}> {
  const status = await aiConnectionStatus(io);
  if (status.ready) {
    return {
      available: true,
      help: status.label,
      needsSetup: false,
      needsSignIn: false,
      connectedLabel: status.label,
      usingChatGptPlan: status.usingChatGptPlan === true,
    };
  }
  if (status.needsSignIn) {
    return {
      available: false,
      help: "Sign in again to keep using AI.",
      needsSetup: false,
      needsSignIn: true,
      connectedLabel: status.label,
      usingChatGptPlan: false,
    };
  }
  return {
    available: false,
    help: "Set up AI to draft replies, suggestions, and summaries.",
    needsSetup: true,
    needsSignIn: false,
    connectedLabel: status.label,
    usingChatGptPlan: false,
  };
}
