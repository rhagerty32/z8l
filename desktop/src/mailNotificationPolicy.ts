/** A focused window is already showing the mail. Apple push covers every other case. */
export function shouldShowLocalMailBanner(
  policy: { focused: boolean; remote: boolean } | null,
  windowFocused = false,
): boolean {
  if (policy) return !policy.focused && !policy.remote;
  return !windowFocused;
}

/** Map a native/browser notification attempt onto the HTML5 permission states Settings shows. */
export function permissionFromShowResult(result: {
  ok: boolean;
  reason?: string | null;
}): NotificationPermission {
  if (result.ok) return "granted";
  if (result.reason === "denied" || result.reason === "unsupported") return "denied";
  return "default";
}
