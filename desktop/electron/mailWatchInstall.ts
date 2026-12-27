import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { googleConfig } from "./config.js";
import { isDevBuild } from "./devBuild.js";
import { app } from "electron";

const LABEL = "app.z8l.desktop.mailwatch";

function plistPath(): string {
  return path.join(os.homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
}

function domain(): string {
  return `gui/${process.getuid?.() ?? os.userInfo().uid}`;
}

function xmlEscape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function agentPath(): string {
  const parts = [process.env.PATH, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
  return parts.filter((part): part is string => Boolean(part)).join(":");
}

function agentPlist(): string {
  const desktop = googleConfig.desktopRoot;
  const binary = process.execPath;
  const log = path.join(os.homedir(), "Library", "Logs", "z8l-mailwatch.log");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>${LABEL}</string>
	<key>ProgramArguments</key>
	<array>
		<string>${xmlEscape(binary)}</string>
		<string>${xmlEscape(desktop)}</string>
		<string>--mailwatch</string>
	</array>
	<key>WorkingDirectory</key>
	<string>${xmlEscape(desktop)}</string>
	<key>EnvironmentVariables</key>
	<dict>
		<key>PATH</key>
		<string>${xmlEscape(agentPath())}</string>
	</dict>
	<key>RunAtLoad</key>
	<true/>
	<key>KeepAlive</key>
	<true/>
	<key>ThrottleInterval</key>
	<integer>10</integer>
	<key>LimitLoadToSessionType</key>
	<string>Aqua</string>
	<key>StandardOutPath</key>
	<string>${xmlEscape(log)}</string>
	<key>StandardErrorPath</key>
	<string>${xmlEscape(log)}</string>
</dict>
</plist>
`;
}

function launchctl(args: string[]): void {
  const result = spawnSync("launchctl", args, { encoding: "utf8" });
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "").trim();
    if (/already|No such process|not found|Could not find service|Input\/output error/i.test(detail)) return;
    console.log(`[z8l] mailwatch launchctl ${args[0]}: ${detail || result.status}`);
  }
}

/** Register or remove the quit-time watcher. Safe to call on every launch. */
export function syncMailWatchAgent(enabled: boolean): void {
  if (process.platform !== "darwin") return;
  if (process.argv.includes("--mailwatch")) return;
  // A local build must not replace the installed app's quit-time watcher.
  if (isDevBuild({ isPackaged: app.isPackaged, defaultApp: process.defaultApp })) return;
  const file = plistPath();
  const target = `${domain()}/${LABEL}`;
  if (!enabled) {
    launchctl(["bootout", target]);
    try {
      fs.unlinkSync(file);
    } catch {
      /* already gone */
    }
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.mkdirSync(path.join(os.homedir(), "Library", "Logs"), { recursive: true });
  const next = agentPlist();
  const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  if (current !== next) {
    launchctl(["bootout", target]);
    fs.writeFileSync(file, next, { mode: 0o644 });
  }
  launchctl(["bootstrap", domain(), file]);
  launchctl(["enable", target]);
}
