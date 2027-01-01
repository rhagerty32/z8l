/**
 * Shared types for BYOK / BYOS AI. Keys never appear here — only kinds,
 * labels, last-4, and plain-language errors.
 */

export type AiProviderKind =
  | "none"
  | "openai"
  | "anthropic"
  | "gemini"
  | "openai-compat"
  | "chatgpt"
  | "codex"
  | "claude"
  | "cursor"
  | "apple";

export type AiKeyKind = "openai" | "anthropic" | "gemini" | "openai-compat";
export type AiCliId = "codex" | "claude" | "cursor";
export type AiCompleteMode = "draft" | "suggest" | "summary";

export type AiErrorCode =
  | "invalid_key"
  | "no_billing"
  | "rate_limited"
  | "model_unavailable"
  | "session_expired"
  | "cli_missing"
  | "plan_declined"
  | "not_eligible"
  | "usage_limit"
  | "network"
  | "unknown";

export class AiProviderError extends Error {
  readonly code: AiErrorCode;
  readonly fix: string;
  constructor(code: AiErrorCode, message: string, fix: string) {
    super(message);
    this.name = "AiProviderError";
    this.code = code;
    this.fix = fix;
  }
}

export type AiProviderConfig = {
  kind: AiProviderKind;
  model: string;
  autocompleteModel: string;
  /** OpenAI-compatible base URL only. Empty otherwise. */
  baseUrl: string;
  chatgptWelcomeSeen?: boolean;
};

export const DEFAULT_AI_CONFIG: AiProviderConfig = {
  kind: "none",
  model: "",
  autocompleteModel: "",
  baseUrl: "",
};

export const CHATGPT_USAGE_URL = "https://chatgpt.com/#settings/Usage";

export const DEFAULT_MODELS: Record<
  Exclude<AiProviderKind, "none" | "apple">,
  { model: string; autocompleteModel: string }
> = {
  openai: { model: "gpt-4o", autocompleteModel: "gpt-4o-mini" },
  anthropic: { model: "claude-sonnet-4-5", autocompleteModel: "claude-haiku-4-5" },
  gemini: { model: "gemini-2.0-flash", autocompleteModel: "gemini-2.0-flash-lite" },
  "openai-compat": { model: "gpt-4o-mini", autocompleteModel: "gpt-4o-mini" },
  chatgpt: { model: "gpt-5.2", autocompleteModel: "gpt-5.2-mini" },
  codex: { model: "gpt-5.1-codex", autocompleteModel: "gpt-5.1-codex-mini" },
  claude: { model: "sonnet", autocompleteModel: "haiku" },
  cursor: { model: "auto", autocompleteModel: "auto" },
};

export type AiCliDetection = {
  id: AiCliId;
  name: string;
  binary: string;
  installed: boolean;
  signedIn: boolean;
  account: string;
  plan: string;
  installCommand: string;
  oneClickLabel: string;
};

export type AiEnvKeyDetection = {
  kind: AiKeyKind;
  varName: string;
  found: boolean;
  oneClickLabel: string;
};

export type AiDetection = {
  clis: AiCliDetection[];
  envKeys: AiEnvKeyDetection[];
  apple: { available: boolean; help: string };
};

export type AiConnectionStatus = {
  kind: AiProviderKind;
  /** Short line for Settings, e.g. "Connected: ChatGPT plan". */
  label: string;
  ready: boolean;
  needsSetup: boolean;
  needsSignIn: boolean;
  model: string;
  autocompleteModel: string;
  keyLast4: string;
  baseUrl: string;
  account?: string;
  usingChatGptPlan?: boolean;
  showWelcome?: boolean;
};

export type AiSetupEvent = {
  phase: "install" | "signin" | "idle";
  status: "running" | "url" | "waiting" | "ok" | "error";
  message: string;
  url?: string;
  command?: string;
};

export type DraftReplyResult = {
  kind: string;
  body: string;
  signOff: string;
};

export type GeneratedSummary = {
  summary: string;
};

export type AiTestResult =
  | { ok: true }
  | { ok: false; code: AiErrorCode; message: string; fix: string };

export type AiKeyHint = {
  ok: boolean;
  message: string;
};

export const KEY_PAGES: Record<AiKeyKind, { label: string; url: string }> = {
  openai: { label: "OpenAI API keys", url: "https://platform.openai.com/api-keys" },
  anthropic: { label: "Anthropic API keys", url: "https://console.anthropic.com/settings/keys" },
  gemini: { label: "Google AI Studio keys", url: "https://aistudio.google.com/apikey" },
  "openai-compat": { label: "Your provider’s key page", url: "" },
};

export const ENV_KEY_VARS: Record<AiKeyKind, string> = {
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  gemini: "GEMINI_API_KEY",
  "openai-compat": "OPENAI_API_KEY",
};

export function last4(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length < 4) return "";
  return trimmed.slice(-4);
}

const PROVIDER_KINDS: AiProviderKind[] = [
  "none",
  "openai",
  "anthropic",
  "gemini",
  "openai-compat",
  "chatgpt",
  "codex",
  "claude",
  "cursor",
  "apple",
];

export function sanitizeAiConfig(value: unknown): AiProviderConfig {
  if (!value || typeof value !== "object") return { ...DEFAULT_AI_CONFIG };
  const raw = value as Record<string, unknown>;
  const kind = PROVIDER_KINDS.includes(raw.kind as AiProviderKind) ? (raw.kind as AiProviderKind) : "none";
  const model = typeof raw.model === "string" ? raw.model : "";
  const autocompleteModel = typeof raw.autocompleteModel === "string" ? raw.autocompleteModel : "";
  const baseUrl = typeof raw.baseUrl === "string" ? raw.baseUrl.trim() : "";
  const chatgptWelcomeSeen = raw.chatgptWelcomeSeen === true;
  return withDefaults(kind, { model, autocompleteModel, baseUrl, chatgptWelcomeSeen });
}

export function withDefaults(kind: AiProviderKind, current?: Partial<AiProviderConfig>): AiProviderConfig {
  if (kind === "none" || kind === "apple") {
    return {
      kind,
      model: "",
      autocompleteModel: "",
      baseUrl: current?.baseUrl?.trim() ?? "",
      chatgptWelcomeSeen: current?.chatgptWelcomeSeen === true,
    };
  }
  const defaults = DEFAULT_MODELS[kind];
  return {
    kind,
    model: current?.model?.trim() || defaults.model,
    autocompleteModel: current?.autocompleteModel?.trim() || defaults.autocompleteModel,
    baseUrl: kind === "openai-compat" ? (current?.baseUrl?.trim() ?? "") : "",
    chatgptWelcomeSeen: current?.chatgptWelcomeSeen === true,
  };
}

export function connectedLabel(input: {
  kind: AiProviderKind;
  account?: string;
  plan?: string;
  keyLast4?: string;
}): string {
  switch (input.kind) {
    case "chatgpt":
      return "Connected: ChatGPT plan";
    case "codex": {
      const plan = input.plan?.trim();
      if (plan) return `Connected: ${plan} plan via Codex`;
      return "Connected: ChatGPT plan via Codex";
    }
    case "claude":
      return input.account
        ? `Connected: Claude plan (${input.account})`
        : "Connected: Claude plan via Claude Code";
    case "cursor":
      return "Connected: Cursor plan via Agent CLI";
    case "openai":
      return input.keyLast4 ? `Connected: OpenAI key ···${input.keyLast4}` : "Connected: OpenAI";
    case "anthropic":
      return input.keyLast4 ? `Connected: Anthropic key ···${input.keyLast4}` : "Connected: Anthropic";
    case "gemini":
      return input.keyLast4 ? `Connected: Gemini key ···${input.keyLast4}` : "Connected: Gemini";
    case "openai-compat":
      return "Connected: OpenAI-compatible API";
    case "apple":
      return "Connected: On-device Apple Intelligence";
    default:
      return "Not connected";
  }
}
