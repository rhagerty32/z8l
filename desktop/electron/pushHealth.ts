import type { PushStatus } from "./gmailPush.js";

export type PushHealthState = "connected" | "reconnecting" | "disconnected" | "stalled";

/** Sleep, unlock, and a short socket blip stay quiet. A real drop shows after this wait. */
export const PUSH_HEALTH_GRACE_MS = 10_000;

/** A joined socket that has not answered a heartbeat for this long counts as stalled. */
export const PUSH_HEARTBEAT_STALL_MS = 75_000;

export type PushHealthSnapshot = {
  state: PushHealthState;
  visible: boolean;
  unhealthySince: number | null;
  detail?: string;
};

export function pushHealthFromRelay(
  status: Pick<PushStatus, "state">,
  socket: { joined: boolean; lastHeartbeatAt: number | null; now: number },
): PushHealthState {
  if (status.state === "off") return "disconnected";
  if (status.state === "error") return "disconnected";
  if (status.state === "active" && socket.joined) {
    if (socket.lastHeartbeatAt != null && socket.now - socket.lastHeartbeatAt >= PUSH_HEARTBEAT_STALL_MS) {
      return "stalled";
    }
    return "connected";
  }
  if (status.state === "starting" || status.state === "needs-consent") return "reconnecting";
  return socket.joined ? "connected" : "reconnecting";
}

export function pushHealthVisible(
  health: { state: PushHealthState; unhealthySince: number | null },
  now: number,
  graceMs = PUSH_HEALTH_GRACE_MS,
): boolean {
  if (health.state === "connected") return false;
  if (health.unhealthySince == null) return false;
  return now - health.unhealthySince >= graceMs;
}

export function createPushHealthMonitor(options: {
  now?: () => number;
  graceMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  onChange?: (snapshot: PushHealthSnapshot) => void;
}) {
  const now = options.now ?? (() => Date.now());
  const graceMs = options.graceMs ?? PUSH_HEALTH_GRACE_MS;
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  let state: PushHealthState = "connected";
  let unhealthySince: number | null = null;
  let detail: string | undefined;
  let timer: unknown = null;

  const snapshot = (): PushHealthSnapshot => ({
    state,
    visible: pushHealthVisible({ state, unhealthySince }, now(), graceMs),
    unhealthySince,
    detail,
  });

  let lastEmitted = "";
  const emit = () => {
    // note() is called on a 2s health tick; broadcasting an unchanged snapshot
    // wakes every renderer for nothing. Only material changes go out (the
    // grace timer below still fires the visibility flip).
    const snap = snapshot();
    const key = `${snap.state}|${snap.visible}|${snap.unhealthySince}|${snap.detail ?? ""}`;
    if (key === lastEmitted) return;
    lastEmitted = key;
    options.onChange?.(snap);
  };

  const arm = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
    if (state === "connected" || unhealthySince == null) return;
    const wait = Math.max(0, graceMs - (now() - unhealthySince));
    timer = setTimer(() => {
      timer = null;
      emit();
    }, wait);
  };

  return {
    note(next: PushHealthState, nextDetail?: string) {
      detail = nextDetail;
      if (next === "connected") {
        state = "connected";
        unhealthySince = null;
        if (timer !== null) clearTimer(timer);
        timer = null;
        emit();
        return;
      }
      if (state === "connected" || unhealthySince == null) unhealthySince = now();
      state = next;
      arm();
      emit();
    },
    snapshot,
  };
}
