import assert from "node:assert/strict";
import test from "node:test";
import { crashFingerprint, normalizedFrames, scrubLogTail, scrubText } from "./crashScrub.js";

test("scrubber redacts emails, tokens and ids but keeps the stack readable", () => {
  const stack = [
    "TypeError: cannot read thread 18c9f2a1b3d4e5f6 for ryan.hagerty+test@example.com",
    "    at openThread (/Users/ryan/Library/Application Support/z8l-desktop/app.asar/dist/main.js:1234:56)",
    "    at async syncMailbox (file:///Applications/z8l.app/Contents/Resources/app.asar/dist/syncWorker.js:88:9)",
    "    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)",
  ].join("\n");
  const scrubbed = scrubText(stack, { homeDir: "/Users/ryan" });
  assert.ok(!scrubbed.includes("ryan.hagerty"), "email local part gone");
  assert.ok(!scrubbed.includes("example.com"), "email domain gone");
  assert.ok(!scrubbed.includes("18c9f2a1b3d4e5f6"), "gmail thread id gone");
  assert.ok(!scrubbed.includes("/Users/ryan"), "home dir gone");
  assert.match(scrubbed, /\[email\]/);
  assert.match(scrubbed, /\[id\]/);
  // The useful part survives: error, function names, files, line numbers.
  assert.match(scrubbed, /TypeError: cannot read thread/);
  assert.match(scrubbed, /at openThread \(~\/Library\/Application Support\/z8l-desktop\/app\.asar\/dist\/main\.js:1234:56\)/);
  assert.match(scrubbed, /at async syncMailbox/);
  assert.match(scrubbed, /node:internal\/process\/task_queues:95:5/);
});

test("scrubber redacts bearer, google, JWT and key=value secrets", () => {
  const line = [
    "Authorization: Bearer abcDEF1234567890tokenvalue",
    "refresh ya29.AHES6ZRnFakeGoogleTokenValue_123-abc",
    "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturepart123",
    "api_key=sk-live-1234567890abcdef",
    'client_secret: "shhh-do-not-send"',
    "GET https://gmail.googleapis.com/gmail/v1/users/me/messages/18c9f2a1b3d4e5f6?access_token=ya29.secret&format=full",
  ].join("\n");
  const scrubbed = scrubText(line);
  for (const secret of [
    "abcDEF1234567890tokenvalue",
    "ya29.AHES6ZRnFakeGoogleTokenValue_123-abc",
    "eyJhbGciOiJIUzI1NiJ9",
    "sk-live-1234567890abcdef",
    "shhh-do-not-send",
    "access_token=ya29.secret",
    "18c9f2a1b3d4e5f6",
  ]) {
    assert.ok(!scrubbed.includes(secret), `${secret} redacted`);
  }
  assert.match(scrubbed, /Bearer \[redacted\]/);
  assert.match(scrubbed, /api_key=\[redacted\]/);
});

test("scrubber redacts plugin-sync QR payloads, recovery keys, and ciphertext fields", () => {
  const line = [
    "pair z8l-sync://v1?k=abcdefghijklmnopqrstuvwxyz0123456789ABCDE&fp=0123456789abcdef&kv=1",
    "recovery Z8L1-0000-1111-2222-3333-4444-5555-6666-7777-8888-9999-AAAA-BBBB-CCCC",
    '{"ciphertext":"YWJjZGVmZ2hpamtsbW5vcA==","nonce":"MTIzNDU2Nzg5MDEy"}',
  ].join("\n");
  const scrubbed = scrubText(line);
  assert.ok(!scrubbed.includes("z8l-sync://"));
  assert.ok(!scrubbed.includes("Z8L1-0000"));
  assert.ok(!scrubbed.includes("YWJjZGVmZ2hpamtsbW5vcA=="));
  assert.ok(!scrubbed.includes("MTIzNDU2Nzg5MDEy"));
});

test("scrubber redacts uuids and opaque ids, keeps long identifiers", () => {
  const scrubbed = scrubText(
    "install 3f8a2c1e-4b5d-4e6f-8a9b-0c1d2e3f4a5b msg AAbC123dEf456GhI789jKl012 in normalizeConversationListForDisplay",
  );
  assert.ok(!scrubbed.includes("3f8a2c1e-4b5d-4e6f-8a9b-0c1d2e3f4a5b"));
  assert.ok(!scrubbed.includes("AAbC123dEf456GhI789jKl012"));
  assert.match(scrubbed, /normalizeConversationListForDisplay/);
});

test("log tail keeps only the last lines, scrubbed", () => {
  const raw = Array.from({ length: 80 }, (_, i) => `line ${i} user${i}@example.com`).join("\n");
  const tail = scrubLogTail(raw, 50);
  const lines = tail.split("\n");
  assert.equal(lines.length, 50);
  assert.match(lines[0], /^line 30 /);
  assert.ok(!tail.includes("@example.com"));
});

test("fingerprint groups the same crash across builds and machines", () => {
  const a = crashFingerprint({
    errorType: "renderer-error",
    errorName: "TypeError",
    message: "boom for alice@example.com",
    stack: [
      "TypeError: boom",
      "    at openThread (file:///Applications/z8l.app/dist/assets/index-Ab3dEf56Gh.js:1:2345)",
      "    at renderWithHooks (file:///Applications/z8l.app/dist/assets/index-Ab3dEf56Gh.js:2:99)",
    ].join("\n"),
  });
  const b = crashFingerprint({
    errorType: "renderer-error",
    errorName: "TypeError",
    message: "boom for bob@example.com",
    stack: [
      "TypeError: boom",
      "    at openThread (file:///Users/someone/dev/z8l/dist/assets/index-Zz9Yy8Xx7W.js:7:111)",
      "    at renderWithHooks (file:///Users/someone/dev/z8l/dist/assets/index-Zz9Yy8Xx7W.js:8:222)",
    ].join("\n"),
  });
  assert.equal(a, b);
  assert.match(a, /^[0-9a-f]{64}$/);

  const different = crashFingerprint({
    errorType: "renderer-error",
    errorName: "TypeError",
    stack: "TypeError: boom\n    at closeThread (file:///x/index-Ab3dEf56Gh.js:1:1)",
  });
  assert.notEqual(a, different);

  const noStack = crashFingerprint({ errorType: "render-process-gone", message: "crashed exit 139" });
  const noStack2 = crashFingerprint({ errorType: "render-process-gone", message: "crashed exit 11" });
  assert.equal(noStack, noStack2, "numbers do not split a group");
});

test("normalized frames strip paths, hashes and positions", () => {
  assert.deepEqual(
    normalizedFrames(
      "Error: x\n    at async syncMailbox (/Users/ryan/app/dist/syncWorker.js:88:9)\n    at node:internal/main/run_main_module:28:49",
    ),
    ["async syncMailbox (syncWorker.js)", "<anonymous> (run_main_module)"],
  );
});
