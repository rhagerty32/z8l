import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * Battery guard (memory-battery bench, Dec 2026): no sub-second setInterval
 * may run unconditionally in main or renderer code. Sub-second polling is
 * how an idle mail app ends up waking the CPU several times a second forever
 * (a 500ms COUNT(*) poll shipped exactly that way). Demand-driven timers
 * with a named constant are fine; a bare literal under 1000ms is not.
 * Allowlist entries need a comment here saying why they cannot be slower.
 */
const ALLOWLIST = new Set<string>([
  // Settings > Devices pairing countdown, only while that sheet is open.
  "src/components/SettingsDevices.tsx:250",
]);

function* sources(dir: string): Generator<string> {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* sources(full);
    else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.includes(".test.")) yield full;
  }
}

test("no bare sub-second setInterval in electron/ or src/", () => {
  const here = path.dirname(fileURLToPath(import.meta.url)); // electron-dist/
  const root = path.resolve(here, "..");
  const offenders: string[] = [];
  for (const area of ["electron", "src"]) {
    for (const file of sources(path.join(root, area))) {
      const rel = path.relative(root, file);
      const text = fs.readFileSync(file, "utf8");
      for (const match of text.matchAll(/setInterval\([^)]*?,\s*(\d[\d_]*)\s*\)/g)) {
        const ms = Number(match[1].replaceAll("_", ""));
        if (ms < 1000 && !ALLOWLIST.has(`${rel}:${ms}`)) offenders.push(`${rel}: setInterval ${ms}ms`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});
