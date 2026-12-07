/* Turns one TailscaleSnapshot into two independent statuses (Tailscale network + Teammates channel) with plain reasons.
   Pure, so every state is unit-tested. */
import type { TailscaleSnapshot } from "./desktopApi";

export type Tone = "ok" | "wait" | "problem" | "off";
export type Action = { label: string; href?: string; ipc?: "openTailscale" | "retryPresence"; primary?: boolean };
export type StatusRow = { tone: Tone; chip: string; value: string; detail: string; action?: Action };
export type TailscaleCard = { network: StatusRow; teammates: StatusRow; empty: { title: string; detail: string } };

export const GET_TAILSCALE = "https://tailscale.com/download";
export const ADMIN_MACHINES = "https://login.tailscale.com/admin/machines";

const STATUS_CHECK_FAILED = "z8l asked Tailscale for its status and got no answer. Tailscale may be quit or still starting.";

/** Detail line for "Can't reach Tailscale", sharper when main told us why the status check failed. */
function statusFailedDetail(kind: TailscaleSnapshot["statusError"]): string {
  if (kind === "timeout") return "z8l asked Tailscale for its status and it didn’t answer within 4 seconds. Tailscale may be busy or still starting.";
  if (kind === "parse") return "z8l asked Tailscale for its status and couldn’t read the answer.";
  if (kind === "gui") return "Tailscale answered z8l’s status check by opening itself instead of reporting status. z8l retries every 30 seconds. If it keeps happening, quit and reopen Tailscale.";
  if (kind === "daemon") return "Tailscale’s background service isn’t running. Open Tailscale and turn it on, or restart it from the menu bar. z8l checks again on its own.";
  return STATUS_CHECK_FAILED;
}

/** Detail line for "Not listening", certain when main told us the port was taken. */
function notListeningDetail(code: string | null | undefined): string {
  const base = "z8l couldn’t open its teammate channel on this Mac, so you can’t see teammates and they can’t see you.";
  if (!code) return `${base} Another copy of z8l is usually the cause.`;
  if (code === "EADDRINUSE") return `${base} Another copy of z8l, or another app, is already using port 18781. z8l keeps trying.`;
  return `${base} The error was ${code}. z8l keeps trying.`;
}

/** `wasConnected` is renderer memory for this session. `ts.lastConnectedAt` covers a window reload during an outage. */
export function tailscaleCard(ts: TailscaleSnapshot, wasConnected: boolean, checking: boolean): TailscaleCard {
  const online = (ts.activeUsers ?? []).length;
  const where = ts.self ? [ts.self.hostname, ts.self.ip, ts.tailnet].filter(Boolean).join(" · ") : "";
  const paused: StatusRow = { tone: "off", chip: "Teammates paused", value: "Paused", detail: "Starts again once Tailscale is connected." };
  const emptyDown = { title: "No teammates yet", detail: "Teammates show up here once Tailscale is connected." };

  if (checking || ts.checked === false) {
    return {
      network: { tone: "wait", chip: "Checking Tailscale…", value: "Checking…", detail: "Looking for Tailscale on this Mac." },
      teammates: { tone: "wait", chip: "Checking teammates…", value: "Checking…", detail: "" },
      empty: emptyDown,
    };
  }
  const connectedBefore = wasConnected || Boolean(ts.lastConnectedAt);
  let network: StatusRow;
  if (!ts.cliFound) {
    network = { tone: "off", chip: "Tailscale not installed", value: "Not installed", detail: "z8l uses Tailscale to find teammates who have z8l open. Install it, sign in, and this card fills in.", action: { label: "Get Tailscale", href: GET_TAILSCALE, primary: true } };
    return { network, teammates: { ...paused, chip: "Teammates off", value: "Off", detail: "Needs Tailscale." }, empty: emptyDown };
  }
  switch (ts.backendState) {
    case "Running":
      network = ts.connected
        ? { tone: "ok", chip: "Tailscale connected", value: ts.self?.loginName ? `Connected as ${ts.self.loginName}` : "Connected", detail: where }
        : { tone: "wait", chip: "Tailscale connecting…", value: "Connected, waiting for an address", detail: "Tailscale is running but hasn’t given this Mac an address yet." };
      break;
    case "Starting":
    case "NoState":
      network = connectedBefore
        ? { tone: "wait", chip: "Tailscale reconnecting…", value: "Reconnecting…", detail: "Tailscale dropped for a moment. z8l checks again every 5 seconds." }
        : { tone: "wait", chip: "Tailscale connecting…", value: "Connecting…", detail: "Tailscale is starting up. z8l checks again every 5 seconds." };
      break;
    case "NeedsLogin":
      network = { tone: "problem", chip: "Tailscale signed out", value: "Signed out", detail: "Sign in to Tailscale on this Mac to join your team’s network.", action: { label: "Open Tailscale", ipc: "openTailscale", primary: true } };
      break;
    case "NeedsMachineAuth":
      network = { tone: "wait", chip: "Tailscale waiting for approval", value: "Waiting for approval", detail: "Your Tailscale admin needs to approve this Mac before it can join.", action: { label: "Open admin console", href: ADMIN_MACHINES } };
      break;
    case "Stopped":
      network = { tone: "off", chip: "Tailscale off", value: "Turned off", detail: "Tailscale is installed but switched off. Turn it on from the menu bar.", action: { label: "Open Tailscale", ipc: "openTailscale" } };
      break;
    default:
      // "unknown" with the CLI present = `tailscale status --json` threw, timed out or returned junk.
      network = { tone: "problem", chip: "Can’t reach Tailscale", value: "Status check failed", detail: statusFailedDetail(ts.statusError), action: { label: "Open Tailscale", ipc: "openTailscale" } };
  }
  if (!ts.connected) {
    const coming = ts.backendState === "Starting" || ts.backendState === "NoState";
    const approval = ts.backendState === "NeedsMachineAuth";
    const teammates = coming
      ? { ...paused, tone: "wait" as const, detail: connectedBefore ? "Back as soon as Tailscale reconnects." : "Starts as soon as Tailscale connects." }
      : approval
        ? { ...paused, detail: "Starts once this Mac is approved." }
        : paused;
    return { network, teammates, empty: emptyDown };
  }
  const teammates: StatusRow = ts.listening
    ? { tone: "ok", chip: "Teammates listening", value: online ? `Listening · ${online} online` : "Listening · nobody else online", detail: online ? `Anyone on ${ts.tailnet ?? "your tailnet"} with z8l open shows up below.` : `Teammates show up here when they open z8l on ${ts.tailnet ?? "your tailnet"}.` }
    : { tone: "problem", chip: "Teammates not listening", value: "Not listening", detail: notListeningDetail(ts.listenError), action: { label: "Try again", ipc: "retryPresence" } };
  const empty = ts.listening
    ? { title: "No teammates online", detail: "Nobody else has z8l open right now." }
    : { title: "Teammates hidden", detail: "Fix “Not listening” above to see who’s online." };
  return { network, teammates, empty };
}
