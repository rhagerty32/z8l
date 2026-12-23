import assert from "node:assert/strict";
import test from "node:test";
import { GmailAPIError } from "./gmailApi.js";
import {
  applyLabelIds,
  bytesToSize,
  deserializeMailFilter,
  emptyMailFilterDraft,
  isGmailSettingsScopeError,
  mailFilterMatchesQuery,
  mailFilterSearchQuery,
  parseMailFilterDraft,
  replaceGmailFilter,
  serializeMailFilter,
  sizeToBytes,
  verifiedForwardingAddresses,
} from "./gmailFilters.js";

const labels = [
  { id: "Label_1", name: "Receipts" },
  { id: "Label_2", name: "Urgent" },
];

test("size units convert with 1024-byte kilobytes in both directions", () => {
  assert.equal(sizeToBytes(5, "mb"), 5 * 1024 * 1024);
  assert.equal(sizeToBytes(10, "kb"), 10 * 1024);
  assert.equal(sizeToBytes(250, "bytes"), 250);
  assert.deepEqual(bytesToSize(5 * 1024 * 1024), { value: 5, unit: "mb" });
  assert.deepEqual(bytesToSize(10 * 1024), { value: 10, unit: "kb" });
  assert.deepEqual(bytesToSize(250), { value: 250, unit: "bytes" });
});

test("serialize maps criteria, system labels, user labels, size, and forwarding", () => {
  const draft = parseMailFilterDraft({
    from: "billing@stripe.com",
    to: "team@acme.co",
    subject: "invoice",
    includes: "dependabot",
    excludes: "urgent",
    hasAttachment: true,
    sizeComparison: "larger",
    sizeValue: "5",
    sizeUnit: "mb",
    addLabelIds: ["Label_1"],
    removeLabelIds: ["Label_2"],
    skipInbox: true,
    markRead: true,
    star: true,
    neverSpam: true,
    trash: true,
    forward: "Receipts@Acme.co",
  });
  const rule = serializeMailFilter(draft);
  assert.deepEqual(rule, {
    criteria: {
      from: "billing@stripe.com",
      to: "team@acme.co",
      subject: "invoice",
      query: "dependabot",
      negatedQuery: "urgent",
      hasAttachment: true,
      size: 5 * 1024 * 1024,
      sizeComparison: "larger",
    },
    action: {
      addLabelIds: ["STARRED", "TRASH", "Label_1"],
      removeLabelIds: ["INBOX", "UNREAD", "SPAM", "Label_2"],
      forward: "receipts@acme.co",
    },
  });
});

test("deserialize restores the form, label names, and list copy", () => {
  const view = deserializeMailFilter(
    {
      id: "f1",
      criteria: {
        from: "*@northline.co",
        subject: "invoice OR SOW",
        size: 10 * 1024,
        sizeComparison: "smaller",
      },
      action: {
        addLabelIds: ["Label_1", "STARRED"],
        removeLabelIds: ["INBOX", "UNREAD", "Label_2"],
        forward: "receipts@acme.co",
      },
    },
    labels,
  );
  assert.equal(view.from, "*@northline.co");
  assert.equal(view.subject, "invoice OR SOW");
  assert.equal(view.sizeComparison, "smaller");
  assert.equal(view.sizeValue, "10");
  assert.equal(view.sizeUnit, "kb");
  assert.equal(view.skipInbox, true);
  assert.equal(view.markRead, true);
  assert.equal(view.star, true);
  assert.deepEqual(view.addLabelIds, ["Label_1"]);
  assert.deepEqual(view.removeLabelIds, ["Label_2"]);
  assert.deepEqual(view.addLabelNames, ["Receipts"]);
  assert.equal(view.forward, "receipts@acme.co");
  assert.equal(view.criteriaLine, "From: *@northline.co · Subject: invoice OR SOW · Size < 10 KB");
  assert.deepEqual(
    view.pills.map((pill) => pill.text),
    ["Label: Receipts", "Remove: Urgent", "Archive", "Mark as read", "Star", "Forward → receipts@acme.co"],
  );
});

test("serialize and deserialize keep a Gmail inbox category action", () => {
  const draft = parseMailFilterDraft({
    from: "alerts@example.com",
    category: "updates",
  });
  const rule = serializeMailFilter(draft);
  assert.deepEqual(rule, {
    criteria: { from: "alerts@example.com" },
    action: {
      addLabelIds: ["CATEGORY_UPDATES"],
      removeLabelIds: ["CATEGORY_PERSONAL", "CATEGORY_SOCIAL", "CATEGORY_PROMOTIONS", "CATEGORY_FORUMS"],
    },
  });
  const view = deserializeMailFilter(
    { id: "f-cat", criteria: { from: "alerts@example.com" }, action: "error" in rule ? {} : rule.action },
    labels,
  );
  assert.equal(view.category, "updates");
  assert.deepEqual(
    view.pills.map((pill) => pill.text),
    ["Category: updates"],
  );
});

test("serialize rejects a filter with no criteria or no action", () => {
  assert.ok("error" in serializeMailFilter(emptyMailFilterDraft()));
  assert.ok("error" in serializeMailFilter({ ...emptyMailFilterDraft(), from: "a@b.co" }));
  assert.ok("error" in serializeMailFilter({ ...emptyMailFilterDraft(), skipInbox: true }));
});

test("applyLabelIds keeps add and remove actions and drops forwarding", () => {
  const ids = applyLabelIds({
    ...emptyMailFilterDraft(),
    from: "a@b.co",
    addLabelIds: ["Label_1"],
    skipInbox: true,
    forward: "receipts@acme.co",
  });
  assert.deepEqual(ids, { addLabelIds: ["Label_1"], removeLabelIds: ["INBOX"] });
});

test("search query covers to/cc/bcc, attachment, and size", () => {
  const query = mailFilterSearchQuery({
    ...emptyMailFilterDraft(),
    from: "noreply@notifications.github.com",
    to: "team@acme.co",
    includes: "dependabot",
    hasAttachment: true,
    sizeComparison: "larger",
    sizeValue: "5",
    sizeUnit: "mb",
  });
  assert.match(query, /from:noreply@notifications.github.com/);
  assert.match(query, /\{to:team@acme.co cc:team@acme.co bcc:team@acme.co\}/);
  assert.match(query, /dependabot/);
  assert.match(query, /has:attachment/);
  assert.match(query, /larger:5M/);
});

test("local search matches sender, subject, labels, and forwarding address", () => {
  const receipts = deserializeMailFilter(
    {
      id: "a",
      criteria: { from: "billing@stripe.com", subject: "invoice" },
      action: { addLabelIds: ["Label_1"], forward: "receipts@acme.co" },
    },
    labels,
  );
  const github = deserializeMailFilter(
    {
      id: "b",
      criteria: { from: "noreply@notifications.github.com", query: "dependabot" },
      action: { removeLabelIds: ["INBOX"] },
    },
    labels,
  );
  assert.equal(mailFilterMatchesQuery(receipts, "stripe"), true);
  assert.equal(mailFilterMatchesQuery(receipts, "invoice"), true);
  assert.equal(mailFilterMatchesQuery(receipts, "Receipts"), true);
  assert.equal(mailFilterMatchesQuery(receipts, "receipts@acme.co"), true);
  assert.equal(mailFilterMatchesQuery(receipts, "dependabot"), false);
  assert.equal(mailFilterMatchesQuery(github, "dependabot"), true);
  assert.equal(mailFilterMatchesQuery(github, "github"), true);
  assert.equal(mailFilterMatchesQuery(github, "stripe invoice"), false);
});

test("verified forwarding keeps only accepted addresses", () => {
  assert.deepEqual(
    verifiedForwardingAddresses([
      { email: "Receipts@Acme.co", verificationStatus: "accepted" },
      { email: "pending@acme.co", verificationStatus: "pending" },
      { email: "receipts@acme.co", verificationStatus: "accepted" },
    ]),
    ["receipts@acme.co"],
  );
});

test("missing-scope 403s are detected and quota 403s are not", () => {
  assert.equal(
    isGmailSettingsScopeError(
      new GmailAPIError(403, "Request had insufficient authentication scopes.", { reason: "insufficientPermissions" }),
    ),
    true,
  );
  assert.equal(
    isGmailSettingsScopeError(
      new GmailAPIError(403, "Insufficient Permission", { reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }),
    ),
    true,
  );
  assert.equal(
    isGmailSettingsScopeError(new GmailAPIError(403, "Quota exceeded", { reason: "quotaExceeded" })),
    false,
  );
  assert.equal(isGmailSettingsScopeError(new GmailAPIError(401, "Invalid Credentials")), false);
});

test("safe edit creates first and does not delete the old filter when create fails", async () => {
  const calls: string[] = [];
  const failed = await replaceGmailFilter({
    create: async () => {
      calls.push("create");
      throw new Error("Gmail rejected that filter.");
    },
    deleteOld: async () => {
      calls.push("delete");
    },
  });
  assert.equal(failed.ok, false);
  assert.deepEqual(calls, ["create"]);

  calls.length = 0;
  const saved = await replaceGmailFilter({
    create: async () => {
      calls.push("create");
      return { id: "new" };
    },
    deleteOld: async () => {
      calls.push("delete");
    },
  });
  assert.equal(saved.ok, true);
  if (saved.ok) {
    assert.equal(saved.deletedOld, true);
    assert.deepEqual(saved.created, { id: "new" });
  }
  assert.deepEqual(calls, ["create", "delete"]);
});

test("safe edit keeps the new filter when deleting the old one fails", async () => {
  const result = await replaceGmailFilter({
    create: async () => ({ id: "new" }),
    deleteOld: async () => {
      throw new Error("gone");
    },
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.deletedOld, false);
    assert.equal(result.created.id, "new");
    assert.match(result.deleteError ?? "", /gone/);
  }
});
