export type MailWakeReason = "wake" | "unlock" | "online";

export type MailWakeTarget = {
  poll(reason: MailWakeReason): Promise<void> | void;
  reconnectPush(): void;
};

export type PowerMonitorLike = {
  on(event: "resume" | "unlock-screen", listener: () => void): void;
};

/**
 * Sleep, lock, and a dropped network all stall Gmail push. Wake, unlock, and
 * reconnect sync mail and revive the relay socket immediately.
 */
export function bindMailWake(input: {
  powerMonitor: PowerMonitorLike;
  target: MailWakeTarget;
  onOnline?: (listener: () => void) => void;
}): void {
  const run = (reason: MailWakeReason) => {
    input.target.reconnectPush();
    void input.target.poll(reason);
  };
  input.powerMonitor.on("resume", () => run("wake"));
  input.powerMonitor.on("unlock-screen", () => run("unlock"));
  input.onOnline?.(() => run("online"));
}
