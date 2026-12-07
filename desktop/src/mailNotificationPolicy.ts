/** A focused window is already showing the mail. Apple push covers every other case. */
export function shouldShowLocalMailBanner(
  policy: { focused: boolean; remote: boolean } | null,
  windowFocused = false,
): boolean {
  if (policy) return !policy.focused && !policy.remote;
  return !windowFocused;
}
