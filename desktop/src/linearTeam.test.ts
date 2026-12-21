import assert from "node:assert/strict";
import test from "node:test";
import {
  LINEAR_PREFS_KEY,
  applyLinearIssueTeamUpdate,
  linearIssueFromLink,
  linearTeamLabel,
  parseLinearPrefs,
  readLinearDefaultTeamId,
  resolveDefaultTeam,
  serializeLinearPrefs,
  writeLinearDefaultTeamId,
} from "./linearTeam.ts";

const eng = { id: "eng", key: "ENG", name: "Engineering" };
const ops = { id: "ops", key: "OPS", name: "Ops" };

test("an unset default team falls back to the first team", () => {
  assert.equal(resolveDefaultTeam([eng, ops], ""), eng);
  assert.equal(resolveDefaultTeam([eng, ops], "   "), eng);
  assert.equal(resolveDefaultTeam([eng, ops], null), eng);
  assert.equal(resolveDefaultTeam([eng, ops], undefined), eng);
});

test("a saved default team is kept when Linear still returns it", () => {
  assert.equal(resolveDefaultTeam([eng, ops], "ops"), ops);
  assert.equal(resolveDefaultTeam([eng, ops], " ops "), ops);
});

test("a missing saved team falls back to the first team", () => {
  assert.equal(resolveDefaultTeam([eng, ops], "gone"), eng);
  assert.equal(resolveDefaultTeam([], "eng"), null);
});

test("default team prefs persist and round-trip", () => {
  const memory = new Map<string, string>();
  const storage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
  };
  assert.equal(readLinearDefaultTeamId(storage), "");
  assert.equal(writeLinearDefaultTeamId(storage, "  eng  "), "eng");
  assert.equal(memory.get(LINEAR_PREFS_KEY), serializeLinearPrefs({ defaultTeamId: "eng" }));
  assert.equal(readLinearDefaultTeamId(storage), "eng");
  assert.deepEqual(parseLinearPrefs("{not json"), { defaultTeamId: "" });
  assert.deepEqual(parseLinearPrefs('{"defaultTeamId":1}'), { defaultTeamId: "" });
});

test("a created issue uses the selected default team", () => {
  const teamId = resolveDefaultTeam([eng, ops], "ops")?.id ?? "";
  assert.equal(teamId, "ops");
  const created = linearIssueFromLink({
    id: "issue-1",
    identifier: "OPS-1",
    url: "https://linear.app/z8l/issue/OPS-1",
    team: ops,
  });
  assert.deepEqual(created, {
    id: "issue-1",
    identifier: "OPS-1",
    url: "https://linear.app/z8l/issue/OPS-1",
    teamId: "ops",
    teamName: "Ops",
    teamKey: "OPS",
  });
});

test("moving an issue updates the identifier, URL, and team", () => {
  const created = linearIssueFromLink({
    id: "issue-1",
    identifier: "ENG-12",
    url: "https://linear.app/z8l/issue/ENG-12",
    team: eng,
  });
  assert.ok(created);
  assert.deepEqual(
    applyLinearIssueTeamUpdate(created, {
      id: "issue-1",
      identifier: "OPS-34",
      url: "https://linear.app/z8l/issue/OPS-34",
      team: ops,
    }),
    {
      id: "issue-1",
      identifier: "OPS-34",
      url: "https://linear.app/z8l/issue/OPS-34",
      teamId: "ops",
      teamName: "Ops",
      teamKey: "OPS",
    },
  );
});

test("a team label shows the name and key", () => {
  assert.equal(linearTeamLabel(eng), "Engineering (ENG)");
  assert.equal(linearTeamLabel({ key: "OPS", name: "OPS" }), "OPS");
  assert.equal(linearTeamLabel({ key: "", name: "Product" }), "Product");
});
