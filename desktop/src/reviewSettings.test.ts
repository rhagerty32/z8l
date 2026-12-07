import assert from "node:assert/strict";
import test from "node:test";

const mem = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (key: string) => mem.get(key) ?? null,
    setItem: (key: string, value: string) => void mem.set(key, value),
    removeItem: (key: string) => void mem.delete(key),
  },
});

const review = await import("./reviewWindow.ts");
const text = await import("./reviewSettingsText.ts");
const ACCOUNT = "ryan@z8l.app";

function seed() {
  review.resetReviewWindowForTests();
  review.saveReviewGroup({ id: "g1", accountId: ACCOUNT, name: "Reviewers", memberEmails: ["ada@firm.test"], isDefault: true });
  review.saveReviewGroup({ id: "g2", accountId: ACCOUNT, name: "Legal", memberEmails: [], isDefault: false });
}

test("renaming a group keeps spaces, survives a reload, and leaves the default alone", () => {
  seed();
  assert.equal(review.renameReviewGroup("g1", "  Design   team "), "Design team");
  review.reloadReviewWindowForTests();
  const groups = review.groupsFor(ACCOUNT);
  assert.deepEqual(groups.map((group) => [group.id, group.name, group.isDefault]), [
    ["g1", "Design team", true],
    ["g2", "Legal", false],
  ]);
  assert.equal(review.defaultGroup(ACCOUNT)?.id, "g1");
  assert.deepEqual(groups[0]?.memberEmails, ["ada@firm.test"]);
});

test("renaming the non-default group does not move the default", () => {
  seed();
  review.renameReviewGroup("g2", "Counsel");
  review.reloadReviewWindowForTests();
  assert.equal(review.defaultGroup(ACCOUNT)?.id, "g1");
  assert.equal(review.groupsFor(ACCOUNT).find((group) => group.id === "g2")?.name, "Counsel");
});

test("an empty rename keeps the old name instead of snapping to Reviewers", () => {
  seed();
  review.renameReviewGroup("g2", "Counsel");
  assert.equal(review.renameReviewGroup("g2", "   "), "Counsel");
  assert.equal(review.groupsFor(ACCOUNT).find((group) => group.id === "g2")?.name, "Counsel");
});

test("saving a group edits it in place, so the list order never changes", () => {
  seed();
  review.saveReviewGroup({ ...review.groupsFor(ACCOUNT)[0]!, memberEmails: ["ada@firm.test", "bo@firm.test"] });
  assert.deepEqual(review.groupsFor(ACCOUNT).map((group) => group.id), ["g1", "g2"]);
});

test("make default moves the flag, and only one group is ever the default", () => {
  seed();
  review.setDefaultReviewGroup("g2");
  const flags = review.groupsFor(ACCOUNT).map((group) => [group.id, group.isDefault]);
  assert.deepEqual(flags, [
    ["g1", false],
    ["g2", true],
  ]);
});

test("the last group cannot be deleted and deleting the default promotes another", () => {
  seed();
  assert.equal(review.deleteReviewGroup("g1"), true);
  assert.equal(review.defaultGroup(ACCOUNT)?.id, "g2");
  assert.equal(review.groupsFor(ACCOUNT).find((group) => group.id === "g2")?.isDefault, true);
  assert.equal(review.deleteReviewGroup("g2"), false);
  assert.equal(review.groupsFor(ACCOUNT).length, 1);
});

test("member input splits pasted lists and reports what is not an email", () => {
  assert.deepEqual(text.parseMemberInput("Ada@Firm.test, bo@firm.test; cy@firm.test\nada@firm.test"), {
    emails: ["ada@firm.test", "bo@firm.test", "cy@firm.test"],
    invalid: [],
  });
  assert.deepEqual(text.parseMemberInput('"Dean Smith" <dean@spotparking.com>, not-an-email, x@y'), {
    emails: ["dean@spotparking.com"],
    invalid: ["not-an-email", "x@y"],
  });
  assert.equal(text.isEmailAddress("maya@northline.co"), true);
  assert.equal(text.isEmailAddress("maya@northline"), false);
});

test("day ranges and the quiet hours summary read naturally", () => {
  assert.equal(text.describeDays([1, 2, 3, 4, 5]), "Mon–Fri");
  assert.equal(text.describeDays([1, 3, 5]), "Mon, Wed, Fri");
  assert.equal(text.describeDays([0, 6]), "Weekends");
  assert.equal(text.describeDays([0, 1, 2, 3, 4, 5, 6]), "Every day");
  assert.equal(text.describeDays([5, 6, 0]), "Fri–Sun");
  const quiet = { enabled: true, days: [1, 2, 3, 4, 5], start: "08:00", end: "18:00" };
  const winter = new Date("2026-12-07T21:00:00.000Z");
  assert.equal(text.quietHoursSummary(quiet, "America/Denver", winter), "Sends wait until Mon–Fri, 8:00 AM–6:00 PM MT.");
  assert.equal(text.quietHoursSummary({ ...quiet, enabled: false }, "America/Denver", winter), "Automatic sends go out whenever their timer ends.");
  assert.match(text.quietHoursSummary({ ...quiet, days: [] }, "America/Denver", winter), /No days are selected/);
});

test("zone labels say MT and ET all year, never MST or MDT", () => {
  const winter = new Date("2026-12-07T21:00:00.000Z");
  const summer = new Date("2026-07-07T21:00:00.000Z");
  assert.equal(review.zoneLabel(winter, "America/Denver"), "MT");
  assert.equal(review.zoneLabel(summer, "America/Denver"), "MT");
  assert.equal(review.zoneLabel(winter, "America/New_York"), "ET");
  assert.equal(review.zoneLabel(winter, "UTC"), "UTC");
  assert.equal(review.formatClock(new Date("2026-12-07T22:44:00.000Z"), "America/Denver"), "3:44 PM MT");
});
