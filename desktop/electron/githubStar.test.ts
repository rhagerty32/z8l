import assert from "node:assert/strict";
import test from "node:test";
import {
  allowedSupportUrl,
  GITHUB_URL,
  httpStatus,
  interpretStarCheck,
  interpretStarPut,
  resolveGhBinary,
  starredPath,
  VENMO_URL,
} from "./githubStar.js";

test("the starred path accepts owner/name and rejects a walk out of it", () => {
  assert.equal(starredPath("rhagerty32/z8l"), "user/starred/rhagerty32/z8l");
  assert.equal(starredPath("a/b c"), "user/starred/a/b%20c");
  assert.equal(starredPath("only"), undefined);
  assert.equal(starredPath("a/b/c"), undefined);
  assert.equal(starredPath("../z8l"), undefined);
  assert.equal(starredPath("a/.."), undefined);
  assert.equal(starredPath("a/."), undefined);
});

test("only a 204 counts as starred", () => {
  assert.equal(httpStatus("HTTP/2.0 204 No Content\n"), 204);
  assert.equal(httpStatus("HTTP/1.1 404 Not Found\n"), 404);
  assert.equal(httpStatus("To get started with GitHub CLI, please run: gh auth login"), null);
  assert.equal(interpretStarCheck(204), true);
  assert.equal(interpretStarCheck(404), false);
  assert.equal(interpretStarCheck(401), false);
  assert.equal(interpretStarCheck(null), null);
  assert.equal(interpretStarPut(204), true);
  assert.equal(interpretStarPut(404), false);
  assert.equal(interpretStarPut(null), false);
});

test("gh is found on PATH and then in the Homebrew locations", async () => {
  const files = new Set(["/opt/homebrew/bin/gh"]);
  assert.equal(await resolveGhBinary("/usr/bin:/bin", async (file) => files.has(file)), "/opt/homebrew/bin/gh");
  assert.equal(
    await resolveGhBinary("/Users/ryan/bin:/usr/bin", async (file) => file === "/Users/ryan/bin/gh"),
    "/Users/ryan/bin/gh",
  );
  assert.equal(await resolveGhBinary("/usr/bin", async () => false), null);
});

test("support links are the repo and the Venmo profile", () => {
  assert.equal(allowedSupportUrl(GITHUB_URL), true);
  assert.equal(allowedSupportUrl(VENMO_URL), true);
  assert.equal(allowedSupportUrl("https://github.com/rhagerty32/z8l/issues"), false);
  assert.equal(allowedSupportUrl("https://account.venmo.com/u/other"), false);
});
