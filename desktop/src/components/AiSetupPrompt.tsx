import { Sparkles } from "lucide-react";
import { actions } from "../store";
import { aiPromptPreview, aiSetupPreviewStep } from "../aiSetupPreview";

export function AiSetupPrompt({
  needsSetup,
  needsSignIn,
}: {
  needsSetup: boolean;
  needsSignIn: boolean;
}) {
  const preview = aiPromptPreview();
  const previewSignIn = aiSetupPreviewStep() === "resignin";
  if (aiSetupPreviewStep() === "using-plan") return null;
  if (!preview && !previewSignIn && !needsSetup && !needsSignIn) return null;
  const signIn = previewSignIn || (needsSignIn && !needsSetup);
  return (
    <div className="ai-inline-prompt" data-ai-step={signIn ? "resignin" : "prompt"}>
      <Sparkles size={14} strokeWidth={1.75} aria-hidden />
      <p>
        {signIn
          ? "AI signed out. Sign in again to keep drafting replies."
          : "Set up AI to draft replies and suggest as you type."}
      </p>
      <button
        className="primary-chip"
        type="button"
        onClick={() => actions().openSettings("ai")}
      >
        {signIn ? "Sign in" : "Set up"}
      </button>
    </div>
  );
}
