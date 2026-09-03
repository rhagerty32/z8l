/** True when Z8L_UI_PREVIEW=1 — login-free sample mailbox for nightly UI polish. */
export function isUiPreviewEnv(): boolean {
  const raw = import.meta.env.Z8L_UI_PREVIEW;
  return raw === true || raw === "true" || raw === "1";
}
