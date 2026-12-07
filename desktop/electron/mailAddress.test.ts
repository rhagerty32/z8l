import assert from "node:assert/strict";
import test from "node:test";
import { parseFrom } from "./mailWatch.js";
import { cleanDisplayName, parseList, parseMailbox, parseSender, withoutVia } from "./mailAddress.js";

test("a quoted Last, First name stays one name", () => {
  assert.deepEqual(parseMailbox(`"Doe, Jane" <jane@x.com>`), { name: "Doe, Jane", email: "jane@x.com" });
  assert.deepEqual(parseList(`"Doe, Jane" <jane@x.com>, Bob <bob@y.com>`), [
    { name: "Doe, Jane", email: "jane@x.com" },
    { name: "Bob", email: "bob@y.com" },
  ]);
});

test("escaped quotes inside a name come out as plain quotes", () => {
  assert.deepEqual(parseMailbox(`"John \\"JJ\\" Smith" <jj@x.com>`), { name: `John "JJ" Smith`, email: "jj@x.com" });
  assert.deepEqual(parseList(`"John \\"JJ\\" Smith" <jj@x.com>, "Lee, Amy" <amy@x.com>`), [
    { name: `John "JJ" Smith`, email: "jj@x.com" },
    { name: "Lee, Amy", email: "amy@x.com" },
  ]);
});

test("a comment after a bare address is the name, not part of the address", () => {
  assert.deepEqual(parseMailbox("jdoe@x.com (John Doe)"), { name: "John Doe", email: "jdoe@x.com" });
});

test("encoded-word names are decoded", () => {
  assert.deepEqual(parseMailbox("=?UTF-8?B?Sm9zw6kgR2FyY8OtYQ==?= <jose@x.com>"), { name: "José García", email: "jose@x.com" });
  assert.equal(parseMailbox("=?utf-8?Q?Ren=C3=A9e_O'Brien?= <renee@x.com>")?.name, "Renée O'Brien");
});

test("a group is flattened to its members and an empty group is nothing", () => {
  assert.deepEqual(parseList("Team: a@x.com, b@y.com;"), [
    { name: null, email: "a@x.com" },
    { name: null, email: "b@y.com" },
  ]);
  assert.deepEqual(parseList("undisclosed-recipients:;"), []);
});

test("semicolons separate addresses", () => {
  assert.deepEqual(
    parseList("a@x.com; b@y.com").map((entry) => entry.email),
    ["a@x.com", "b@y.com"],
  );
});

test("addresses are lowercased and Google Groups quotes come off the name", () => {
  assert.deepEqual(parseMailbox("Jane Doe <JANE@X.COM>"), { name: "Jane Doe", email: "jane@x.com" });
  assert.equal(parseMailbox(`'Jane Doe' <jane@x.com>`)?.name, "Jane Doe");
  assert.equal(cleanDisplayName("  Jane   Doe "), "Jane Doe");
});

test("a bracket inside a quoted name is part of the name", () => {
  assert.deepEqual(parseMailbox(`"Mike via Spot <Support>" <support@spot.com>`), {
    name: "Mike via Spot <Support>",
    email: "support@spot.com",
  });
});

test("a sender with no address keeps its name", () => {
  assert.deepEqual(parseSender("MAILER-DAEMON"), { name: "MAILER-DAEMON", email: "" });
  assert.deepEqual(parseSender(`"Jane Doe" <>`), { name: "Jane Doe", email: "" });
  assert.equal(parseMailbox("MAILER-DAEMON"), null);
  assert.equal(parseSender(""), null);
});

test("via is dropped from a label only when a name comes before it", () => {
  assert.equal(withoutVia("Alice Ng via Eng"), "Alice Ng");
  assert.equal(withoutVia("via Eng"), "via Eng");
});

test("the notification parser reads the same forms", () => {
  assert.deepEqual(parseFrom(`"a<b" <c@d.com>`), { name: "a<b", email: "c@d.com" });
  assert.deepEqual(parseFrom("jdoe@x.com (John Doe)"), { name: "John Doe", email: "jdoe@x.com" });
  assert.deepEqual(parseFrom("Jane <jane@x.com>"), { name: "Jane", email: "jane@x.com" });
  assert.deepEqual(parseFrom("MAILER-DAEMON"), { name: "MAILER-DAEMON", email: "MAILER-DAEMON" });
});
