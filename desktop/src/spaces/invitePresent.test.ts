import assert from "node:assert/strict";
import test from "node:test";
import { presentInvite } from "./invitePresent.ts";

test("a pulled invite reads its name and rules from the nested preview", () => {
  const invite = presentInvite({
    id: "30000000-0000-4000-8000-000000000001",
    space_id: "space-1",
    status: "pending",
    invited_email: "cooper@spotparking.com",
    preview: {
      invite_id: "30000000-0000-4000-8000-000000000001",
      space_id: "space-1",
      name: "EPGS",
      description: "Evolution Parking",
      org_domain: "spotparking.com",
      inviter_email: "ryan@spotparking.com",
      member_count: 4,
      rules: { domains: ["evolutionpgs.com"], emails: ["ada@x.com"], exclusions: [] },
    },
  });
  assert.equal(invite?.id, "30000000-0000-4000-8000-000000000001");
  assert.equal(invite?.name, "EPGS");
  assert.equal(invite?.inviter_email, "ryan@spotparking.com");
  assert.deepEqual(invite?.rules?.domains, ["evolutionpgs.com"]);
});

test("a fixture invite already flat stays flat", () => {
  const invite = presentInvite({
    invite_id: "abc",
    name: "EPGS",
    status: "pending",
    rules: { domains: ["evolutionpgs.com"], emails: [], exclusions: [] },
  });
  assert.equal(invite?.name, "EPGS");
  assert.equal(invite?.rules?.domains[0], "evolutionpgs.com");
});
