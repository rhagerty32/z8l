import assert from "node:assert/strict";
import test from "node:test";
import { contactLinks, monthYearLabel, relativeDayLabel, typicalReplyLabel } from "./contactPageData.ts";
import type { Person } from "./types.ts";

const person: Person = {
  name: "Michael Baggott",
  email: "michael.baggott@buffalosabres.com",
  initials: "MB",
  color: "green",
  website: "sabres.com",
  signatureText:
    "Michael Baggott\nVP Ticket Operations\nhttps://www.linkedin.com/in/michaelbaggott\nhttps://x.com/mbaggott_sabres\nhttps://sabres.com/tickets",
};

test("links come from the record and signature, social first, deduped", () => {
  assert.deepEqual(contactLinks(person), [
    { kind: "linkedin", label: "linkedin.com/in/michaelbaggott", href: "https://www.linkedin.com/in/michaelbaggott" },
    { kind: "x", label: "@mbaggott_sabres", href: "https://x.com/mbaggott_sabres" },
    { kind: "website", label: "sabres.com", href: "https://sabres.com" },
    { kind: "website", label: "sabres.com/tickets", href: "https://sabres.com/tickets" },
  ]);
});

test("stat labels", () => {
  assert.equal(monthYearLabel("2025-03-14T10:00:00.000Z"), "Mar 2025");
  assert.equal(monthYearLabel(null), "—");
  const now = new Date("2026-12-20T12:00:00");
  assert.equal(relativeDayLabel("2026-12-20T09:00:00", now), "Today");
  assert.equal(relativeDayLabel("2026-12-18T09:00:00", now), "2d ago");
  assert.equal(relativeDayLabel("2026-11-21T09:00:00", now), "Nov 21");
  assert.equal(typicalReplyLabel(0.5), "~30 min");
  assert.equal(typicalReplyLabel(4), "~4 hrs");
  assert.equal(typicalReplyLabel(72), "~3 days");
  assert.equal(typicalReplyLabel(null), "—");
});
