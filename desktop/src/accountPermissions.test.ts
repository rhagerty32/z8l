import assert from "node:assert/strict";
import test from "node:test";
import {
  ACCOUNT_PREVIEW_SCOPES,
  accountPermissionRows,
  accountPermissionSummary,
} from "./accountPermissions.ts";

const SIGN_IN = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/contacts.readonly",
  "https://www.googleapis.com/auth/contacts.other.readonly",
  "https://www.googleapis.com/auth/calendar.events",
];

test("account permissions list mail, filters, contacts, calendar, and Drive", () => {
  const rows = accountPermissionRows(SIGN_IN);
  assert.deepEqual(
    rows.map((row) => row.id),
    ["mail", "filters", "contacts", "calendar", "drive"],
  );
  assert.equal(rows.find((row) => row.id === "filters")?.title, "Filters");
  assert.equal(rows.find((row) => row.id === "mail")?.detail, "Read and send your email");
});

test("an older sign-in without gmail.settings.basic leaves filters ungranted", () => {
  const rows = accountPermissionRows([...SIGN_IN, "https://www.googleapis.com/auth/drive.file"]);
  assert.equal(rows.find((row) => row.id === "mail")?.granted, true);
  assert.equal(rows.find((row) => row.id === "filters")?.granted, false);
  assert.equal(rows.find((row) => row.id === "contacts")?.granted, true);
  assert.equal(rows.find((row) => row.id === "calendar")?.granted, true);
  assert.equal(rows.find((row) => row.id === "drive")?.granted, true);
  assert.equal(accountPermissionSummary(rows), "4 of 5 allowed");
});

test("a current sign-in with settings, calendar, and Drive marks every permission granted", () => {
  const rows = accountPermissionRows([
    ...SIGN_IN,
    "https://www.googleapis.com/auth/gmail.settings.basic",
    "https://www.googleapis.com/auth/drive.file",
  ]);
  assert.equal(rows.every((row) => row.granted), true);
  assert.equal(accountPermissionSummary(rows), "5 of 5 allowed");
});

test("preview scopes grant every listed permission", () => {
  const rows = accountPermissionRows(ACCOUNT_PREVIEW_SCOPES);
  assert.equal(rows.every((row) => row.granted), true);
});
