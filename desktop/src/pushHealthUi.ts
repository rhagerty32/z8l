export type PushHealthView = {
  state: "connected" | "reconnecting" | "disconnected" | "stalled";
  visible: boolean;
  detail?: string;
};

/** Hidden while healthy. A visible drop offers one reconnect that also checks mail. */
export function pushHealthAction(
  health: PushHealthView,
): { label: string; reconnect: true; checkMail: true } | null {
  if (!health.visible || health.state === "connected") return null;
  return { label: "Reconnect", reconnect: true, checkMail: true };
}
