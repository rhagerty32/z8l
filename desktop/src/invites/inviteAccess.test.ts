// Connect Calendar race: a pre-grant status read that answers late must not undo the grant.
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:") && !/\.[cm]?[jt]sx?$/.test(specifier)) {
      for (const ext of [".ts", ".tsx"]) {
        const candidate = new URL(specifier + ext, context.parentURL);
        if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

type Status = { granted: boolean; access: "none" | "read" | "events" };
const pending: ((s: Status) => void)[] = [];
(globalThis as unknown as { window: unknown }).window = {
  z8l: {
    calendarStatus: () => new Promise<Status>((resolve) => pending.push(resolve)),
    calendarGrant: async () => ({ ok: true }),
  },
};

const access = await import("./inviteAccess.ts");

test("access: a slow pre-grant read landing after Connect Calendar does not flip rows back to none", async () => {
  const stale = access.refreshInviteAccess();
  const granted = access.grantInviteCalendar();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(pending.length, 2, "the grant asks again instead of reusing the stale read");
  pending[1]!({ granted: true, access: "events" });
  assert.equal(await granted, true);
  assert.equal(access.getInviteAccess().access, "events");
  pending[0]!({ granted: false, access: "none" });
  await stale;
  assert.equal(access.getInviteAccess().access, "events", "older answer dropped");
});

test("access: plain refreshes still share one in-flight read", async () => {
  const before = pending.length;
  const a = access.refreshInviteAccess();
  const b = access.refreshInviteAccess();
  assert.equal(a, b);
  assert.equal(pending.length, before + 1);
  pending.at(-1)!({ granted: true, access: "read" });
  await a;
  assert.equal(access.getInviteAccess().access, "read");
});
