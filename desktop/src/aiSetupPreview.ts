import type { AiConnectionStatus, AiDetection, AiSetupEvent } from "./desktopApi";
import { isUiPreviewEnv } from "./uiPreview";

export type AiSetupPreviewStep =
  | "detect"
  | "cli-install"
  | "cli-signin"
  | "key"
  | "key-error"
  | "connected"
  | "prompt"
  | "resignin"
  | "off";

export function aiSetupPreviewStep(): AiSetupPreviewStep {
  if (!isUiPreviewEnv() || typeof window === "undefined") return "off";
  const raw = (new URLSearchParams(window.location.search).get("aiSetup") ?? "").trim().toLowerCase();
  if (
    raw === "detect" ||
    raw === "cli-install" ||
    raw === "cli-signin" ||
    raw === "key" ||
    raw === "key-error" ||
    raw === "connected" ||
    raw === "prompt" ||
    raw === "resignin"
  ) {
    return raw;
  }
  return "off";
}

export function aiPromptPreview(): boolean {
  if (!isUiPreviewEnv() || typeof window === "undefined") return false;
  const raw = (new URLSearchParams(window.location.search).get("aiPrompt") ?? "").trim().toLowerCase();
  return raw === "1" || raw === "on" || aiSetupPreviewStep() === "prompt";
}

export function previewDetection(step: AiSetupPreviewStep = "detect"): AiDetection {
  const codexInstalled = step !== "cli-install";
  const codexSignedIn = step === "detect" || step === "connected";
  return {
    clis: [
      {
        id: "codex",
        name: "ChatGPT plan (Codex)",
        binary: "codex",
        installed: codexInstalled,
        signedIn: codexSignedIn,
        account: codexSignedIn ? "you@example.com" : "",
        plan: codexSignedIn ? "Plus" : "",
        installCommand: "curl -fsSL https://chatgpt.com/codex/install.sh | CODEX_NON_INTERACTIVE=1 sh",
        oneClickLabel: codexSignedIn
          ? "Use your ChatGPT plan (Codex is signed in)"
          : "Use your ChatGPT plan",
      },
      {
        id: "claude",
        name: "Claude plan (Claude Code)",
        binary: "claude",
        installed: false,
        signedIn: false,
        account: "",
        plan: "",
        installCommand: "curl -fsSL https://claude.ai/install.sh | bash",
        oneClickLabel: "Use your Claude plan",
      },
      {
        id: "cursor",
        name: "Cursor plan",
        binary: "cursor-agent",
        installed: false,
        signedIn: false,
        account: "",
        plan: "",
        installCommand: "Install Cursor, then turn on the Agent CLI.",
        oneClickLabel: "Use your Cursor plan",
      },
    ],
    envKeys: [
      { kind: "openai", varName: "OPENAI_API_KEY", found: true, oneClickLabel: "Use OPENAI_API_KEY from this Mac" },
      { kind: "anthropic", varName: "ANTHROPIC_API_KEY", found: false, oneClickLabel: "Use ANTHROPIC_API_KEY from this Mac" },
      { kind: "gemini", varName: "GEMINI_API_KEY", found: false, oneClickLabel: "Use GEMINI_API_KEY from this Mac" },
    ],
    apple: { available: false, help: "Apple Intelligence isn’t available on this Mac." },
  };
}

export function previewStatus(step: AiSetupPreviewStep): AiConnectionStatus {
  if (step === "connected") {
    return {
      kind: "codex",
      label: "Connected: ChatGPT plan via Codex",
      ready: true,
      needsSetup: false,
      needsSignIn: false,
      model: "gpt-5.1-codex",
      autocompleteModel: "gpt-5.1-codex-mini",
      keyLast4: "",
      baseUrl: "",
    };
  }
  if (step === "resignin") {
    return {
      kind: "codex",
      label: "Codex isn’t signed in",
      ready: false,
      needsSetup: false,
      needsSignIn: true,
      model: "gpt-5.1-codex",
      autocompleteModel: "gpt-5.1-codex-mini",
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

export function previewSetupEvent(step: AiSetupPreviewStep): AiSetupEvent | null {
  if (step === "cli-install") {
    return {
      phase: "install",
      status: "running",
      message: "Installing Codex…",
      command: "curl -fsSL https://chatgpt.com/codex/install.sh | CODEX_NON_INTERACTIVE=1 sh",
    };
  }
  if (step === "cli-signin") {
    return {
      phase: "signin",
      status: "waiting",
      message: "Finish in the browser. We’ll continue when you’re signed in.",
      url: "https://auth.openai.com/oauth/authorize",
    };
  }
  return null;
}
