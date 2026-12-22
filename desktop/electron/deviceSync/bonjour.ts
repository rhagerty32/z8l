import { spawn, type ChildProcess } from "node:child_process";

/**
 * Bonjour advertisement via the macOS dns-sd CLI: `dns-sd -R <name>
 * _z8l-sync._tcp local <port> deviceId=... name=...`. This is only a
 * discovery fallback for a stale QR address / reconnects, so every failure
 * is graceful: no dns-sd (non-macOS, sandbox refusal) just means the phone
 * dials the QR addresses directly.
 */

export const BONJOUR_SERVICE = "_z8l-sync._tcp";

export function bonjourArgs(input: {
  deviceName: string;
  deviceId: string;
  port: number;
}): string[] {
  const name = `z8l ${input.deviceName}`.slice(0, 63);
  return [
    "-R",
    name,
    BONJOUR_SERVICE,
    "local",
    String(input.port),
    `deviceId=${input.deviceId}`,
    `name=${input.deviceName}`,
    "v=1",
  ];
}

export class BonjourAdvertiser {
  private child: ChildProcess | null = null;

  start(input: { deviceName: string; deviceId: string; port: number }): void {
    this.stop();
    if (process.platform !== "darwin") return;
    try {
      const child = spawn("dns-sd", bonjourArgs(input), { stdio: "ignore" });
      child.on("error", () => {
        if (this.child === child) this.child = null;
      });
      child.on("exit", () => {
        if (this.child === child) this.child = null;
      });
      child.unref();
      this.child = child;
    } catch {
      this.child = null;
    }
  }

  stop(): void {
    if (this.child) {
      try {
        this.child.kill();
      } catch {
        /* already gone */
      }
      this.child = null;
    }
  }

  get running(): boolean {
    return this.child !== null;
  }
}
