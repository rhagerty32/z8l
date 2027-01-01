import type { AiCliId, AiConnectionStatus, AiDetection, AiSetupEvent } from "./desktopApi";
import { isUiPreviewEnv } from "./uiPreview";

export type AiSetupPreviewStep =
  | "detect"
  | "chatgpt"
  | "chatgpt-signin"
  | "chatgpt-connected"
  | "chatgpt-declined"
  | "chatgpt-ineligible"
  | "chatgpt-limit"
  | "chatgpt-welcome"
  | "cli-install"
  | "cli-signin"
  | "codex-missing"
  | "codex-connected"
  | "claude"
  | "claude-signin"
  | "claude-connected"
  | "cursor"
  | "cursor-signin"
  | "cursor-connected"
  | "key"
  | "key-validating"
  | "key-error"
  | "key-connected"
  | "models"
  | "connected"
  | "prompt"
  | "using-plan"
  | "resignin"
  | "off";

const STEPS: AiSetupPreviewStep[] = [
  "detect",
  "chatgpt",
  "chatgpt-signin",
  "chatgpt-connected",
  "chatgpt-declined",
  "chatgpt-ineligible",
  "chatgpt-limit",
  "chatgpt-welcome",
  "cli-install",
  "cli-signin",
  "codex-missing",
  "codex-connected",
  "claude",
  "claude-signin",
  "claude-connected",
  "cursor",
  "cursor-signin",
  "cursor-connected",
  "key",
  "key-validating",
  "key-error",
  "key-connected",
  "models",
  "connected",
  "prompt",
  "using-plan",
  "resignin",
];

export function aiSetupPreviewStep(): AiSetupPreviewStep {
  if (!isUiPreviewEnv() || typeof window === "undefined") return "off";
  const raw = (new URLSearchParams(window.location.search).get("aiSetup") ?? "").trim().toLowerCase();
  return STEPS.includes(raw as AiSetupPreviewStep) ? (raw as AiSetupPreviewStep) : "off";
}

export function aiPromptPreview(): boolean {
  if (!isUiPreviewEnv() || typeof window === "undefined") return false;
  const raw = (new URLSearchParams(window.location.search).get("aiPrompt") ?? "").trim().toLowerCase();
  const step = aiSetupPreviewStep();
  return raw === "1" || raw === "on" || step === "prompt";
}

function cli(
  id: AiCliId,
  name: string,
  installed: boolean,
  signedIn: boolean,
  account = "",
  plan = "",
  command = "",
  oneClickLabel = "",
): AiDetection["clis"][number] {
  return {
    id,
    name,
    binary: id === "cursor" ? "cursor-agent" : id,
    installed,
    signedIn,
    account,
    plan,
    installCommand: command,
    oneClickLabel,
  };
}

export function previewDetection(step: AiSetupPreviewStep = "detect"): AiDetection {
  const codexInstalled = step !== "cli-install" && step !== "codex-missing";
  const codexSignedIn = step === "detect" || step === "codex-connected";
  const claudeInstalled = step !== "claude";
  const claudeSignedIn = step === "claude-connected";
  const cursorInstalled = step !== "cursor";
  const cursorSignedIn = step === "cursor-connected";
  return {
    clis: [
      cli(
        "codex",
        "Codex CLI",
        codexInstalled,
        codexSignedIn,
        codexSignedIn ? "you@example.com" : "",
        codexSignedIn ? "Plus" : "",
        "curl -fsSL https://chatgpt.com/codex/install.sh | CODEX_NON_INTERACTIVE=1 sh",
        codexSignedIn ? "Use Codex CLI (already signed in)" : "Use Codex CLI",
      ),
      cli(
        "claude",
        "Claude plan (Claude Code)",
        claudeInstalled,
        claudeSignedIn,
        claudeSignedIn ? "you@example.com" : "",
        "",
        "curl -fsSL https://claude.ai/install.sh | bash",
        claudeSignedIn ? "Use your Claude plan (Claude Code is signed in)" : "Use your Claude plan",
      ),
      cli(
        "cursor",
        "Cursor plan",
        cursorInstalled,
        cursorSignedIn,
        "",
        "",
        "Install Cursor, then turn on the Agent CLI.",
        cursorSignedIn ? "Use your Cursor plan (Agent CLI is signed in)" : "Use your Cursor plan",
      ),
    ],
    envKeys: [
      { kind: "openai", varName: "OPENAI_API_KEY", found: true, oneClickLabel: "Use OPENAI_API_KEY from this Mac" },
      { kind: "anthropic", varName: "ANTHROPIC_API_KEY", found: false, oneClickLabel: "Use ANTHROPIC_API_KEY from this Mac" },
      { kind: "gemini", varName: "GEMINI_API_KEY", found: false, oneClickLabel: "Use GEMINI_API_KEY from this Mac" },
    ],
    apple: { available: false, help: "Apple Intelligence isn’t available on this Mac." },
  };
}

function baseStatus(kind: AiConnectionStatus["kind"], label: string, extra: Partial<AiConnectionStatus> = {}): AiConnectionStatus {
  return {
    kind,
    label,
    ready: false,
    needsSetup: true,
    needsSignIn: false,
    model: "",
    autocompleteModel: "",
    keyLast4: "",
    baseUrl: "",
    ...extra,
  };
}

export function previewStatus(step: AiSetupPreviewStep): AiConnectionStatus {
  if (step === "chatgpt-connected" || step === "chatgpt-welcome" || step === "connected" || step === "models" || step === "using-plan") {
    return baseStatus("chatgpt", "Connected: ChatGPT plan", {
      ready: true,
      needsSetup: false,
      model: "gpt-5.2",
      autocompleteModel: "gpt-5.2-mini",
      account: "you@example.com",
      usingChatGptPlan: true,
      showWelcome: step === "chatgpt-welcome",
    });
  }
  if (step === "codex-connected") {
    return baseStatus("codex", "Connected: ChatGPT plan via Codex", {
      ready: true,
      needsSetup: false,
      model: "gpt-5.1-codex",
      autocompleteModel: "gpt-5.1-codex-mini",
    });
  }
  if (step === "claude-connected") {
    return baseStatus("claude", "Connected: Claude plan (you@example.com)", {
      ready: true,
      needsSetup: false,
      model: "sonnet",
      autocompleteModel: "haiku",
      account: "you@example.com",
    });
  }
  if (step === "cursor-connected") {
    return baseStatus("cursor", "Connected: Cursor plan via Agent CLI", {
      ready: true,
      needsSetup: false,
      model: "auto",
      autocompleteModel: "auto",
    });
  }
  if (step === "key-connected") {
    return baseStatus("openai", "Connected: OpenAI key ···9f3a", {
      ready: true,
      needsSetup: false,
      model: "gpt-4o",
      autocompleteModel: "gpt-4o-mini",
      keyLast4: "9f3a",
    });
  }
  if (step === "resignin") {
    return baseStatus("chatgpt", "ChatGPT isn’t signed in", {
      ready: false,
      needsSetup: false,
      needsSignIn: true,
      model: "gpt-5.2",
      autocompleteModel: "gpt-5.2-mini",
    });
  }
  return baseStatus("none", "Set up AI to draft replies");
}

export function previewSetupEvent(step: AiSetupPreviewStep): AiSetupEvent | null {
  if (step === "cli-install") {
    return {
      phase: "install",
      status: "running",
      message: "Installing Codex…",
      command: "curl -fsSL https://chatgpt.com/codex/install.sh | CODEX_NON_INTERACTIVE=1 sh",
    };
  }
  if (step === "cli-signin" || step === "claude-signin" || step === "cursor-signin" || step === "chatgpt-signin") {
    return {
      phase: "signin",
      status: "waiting",
      message: "Finish in the browser. We’ll continue when you’re signed in.",
      url: "https://auth.openai.com/api/accounts/authorize",
    };
  }
  return null;
}

export function previewCliId(step: AiSetupPreviewStep): AiCliId {
  if (step.startsWith("claude")) return "claude";
  if (step.startsWith("cursor")) return "cursor";
  return "codex";
}
