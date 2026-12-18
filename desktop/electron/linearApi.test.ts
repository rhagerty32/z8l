import assert from "node:assert/strict";
import test from "node:test";
import { linearNewIssueUrl } from "./linearDraft.js";

test("a meeting note opens Linear's own new-issue screen", () => {
  const url = new URL(
    linearNewIssueUrl({
      urlKey: "spot",
      teamKey: "OP",
      title: "Provide a scope of work",
      description: "Assignee: Trystan Henry\n\n[Trystan Henry] Provide a scope of work: for the Buffalo Sabres project.",
    }),
  );
  assert.equal(url.protocol, "linear:");
  assert.equal(url.hostname, "linear.app");
  assert.equal(url.pathname, "/spot/team/OP/new");
  assert.equal(url.searchParams.get("title"), "Provide a scope of work");
  assert.match(url.searchParams.get("description") ?? "", /Trystan Henry/);
});
