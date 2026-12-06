import assert from "node:assert/strict";
import test from "node:test";
import { accountChoices } from "./accountSwitcher.ts";

test("preview lists the current mailbox, connect, and manage", () => {
  const rows = accountChoices({
    uiPreview: true,
    dataMode: "dummy",
    accountName: "Ryan",
    accountEmail: "ryan@z8l.app",
    google: null,
  });
  assert.deepEqual(
    rows.map((row) => [row.id, row.checked, row.action]),
    [
      ["current", true, "stay"],
      ["connect", false, "manage"],
      ["manage", false, "manage"],
    ],
  );
  assert.equal(rows[0].label, "Ryan");
  assert.match(rows[1].detail, /preview/);
});

test("a connected Google account stays on that account", () => {
  const rows = accountChoices({
    uiPreview: false,
    dataMode: "real",
    accountName: "Ryan",
    accountEmail: "ryan@z8l.app",
    google: { displayName: "Ryan", email: "ryan@gmail.com" },
  });
  assert.deepEqual(
    rows.map((row) => [row.id, row.action]),
    [
      ["google", "stay"],
      ["manage", "manage"],
    ],
  );
  assert.equal(rows.find((row) => row.checked)?.id, "google");
});

test("local mail offers the connected Google account", () => {
  const rows = accountChoices({
    uiPreview: false,
    dataMode: "dummy",
    accountName: "Ryan",
    accountEmail: "ryan@z8l.app",
    google: { displayName: "Ryan", email: "ryan@gmail.com" },
  });
  assert.equal(rows.find((row) => row.id === "google")?.action, "google");
  assert.equal(rows[0].checked, true);
});
