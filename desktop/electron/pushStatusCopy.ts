/** Words for the Gmail push status in Settings. Pure, shared by the form and its tests. */

/** What the form shows for a state. Only "error" reads as a problem; "off" is the normal, quiet case. */
export type PushStateName = "off" | "needs-consent" | "starting" | "active" | "error";

export function describePushState(
  state: PushStateName,
  detail?: string,
): { label: string; tone: "on" | "off" | "warn" | "error"; text: string } {
  switch (state) {
    case "active":
      return { label: "On", tone: "on", text: "Gmail tells z8l the moment mail changes. A slow check every 2 minutes backs it up." };
    case "starting":
      return { label: "Starting", tone: "warn", text: "Setting up the watch…" };
    case "needs-consent":
      return { label: "Needs permission", tone: "warn", text: "Click Enable push to give Google permission again. Mail keeps updating every minute." };
    case "error":
      return { label: "Error", tone: "error", text: `${detail ?? "Gmail push has a problem."} Mail keeps updating every minute.` };
    default:
      return { label: "Off", tone: "off", text: "z8l checks Gmail every minute. Push is optional." };
  }
}
