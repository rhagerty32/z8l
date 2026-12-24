export type DictationModelState = "idle" | "downloading" | "verifying" | "ready" | "error";

export type DictationEngineName = "parakeet" | "apple";

export type DictationEngineChoice = {
  engine: DictationEngineName;
  fallback: boolean;
  reason: string;
};

/**
 * Pick the dictation engine. Parakeet runs only when the verified model is
 * ready and the helper did not already fail to start it. Every other state
 * uses Apple Speech so dictation still works offline.
 */
export function selectDictationEngine(input: {
  preference?: "enhanced" | "apple";
  modelState: DictationModelState;
  parakeetStartFailed?: boolean;
  helperHasParakeet?: boolean;
}): DictationEngineChoice {
  if (input.preference === "apple") {
    return { engine: "apple", fallback: false, reason: "Apple Speech selected" };
  }
  if (input.parakeetStartFailed) {
    return { engine: "apple", fallback: true, reason: "helper startup failure" };
  }
  if (input.helperHasParakeet === false) {
    return { engine: "apple", fallback: true, reason: "helper has no Parakeet engine" };
  }
  if (input.modelState === "ready") {
    return { engine: "parakeet", fallback: false, reason: "Parakeet ready" };
  }
  if (input.modelState === "downloading" || input.modelState === "verifying") {
    return { engine: "apple", fallback: true, reason: "model downloading" };
  }
  if (input.modelState === "error") {
    return { engine: "apple", fallback: true, reason: "offline or error" };
  }
  return { engine: "apple", fallback: true, reason: "not downloaded" };
}

export function shouldStartParakeetDownload(input: {
  modelState: DictationModelState;
  online: boolean;
  failedRecently: boolean;
}): boolean {
  if (!input.online || input.failedRecently) return false;
  return input.modelState === "idle" || input.modelState === "error";
}

export function dictationEngineLabel(engine: DictationEngineName): string {
  return engine === "parakeet" ? "Parakeet TDT v3 (on-device)" : "Apple Speech";
}

export function parakeetDownloadLabel(percent: number | null): string {
  if (percent == null || !Number.isFinite(percent)) return "Downloading enhanced dictation…";
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  return `Downloading enhanced dictation… ${clamped}%`;
}
