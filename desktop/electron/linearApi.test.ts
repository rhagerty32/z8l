import assert from "node:assert/strict";
import test from "node:test";
import { createLinearIssue, linearDraftUrl, updateLinearIssueTeam, type LinearRequestOpts } from "./linearApi.js";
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

type GraphqlBody = { query?: string; variables?: Record<string, unknown> };

function jsonResponse(data: unknown, errors?: Array<{ message: string }>) {
  return new Response(JSON.stringify(errors ? { data, errors } : { data }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function linearClient(
  graphql: (body: GraphqlBody) => unknown,
): LinearRequestOpts {
  return {
    token: "lin_test_token",
    fetchImpl: async (url, init) => {
      const href = String(url);
      if (href.includes("api.linear.app/graphql")) {
        return jsonResponse(graphql(JSON.parse(String(init?.body ?? "{}")) as GraphqlBody));
      }
      return new Response(null, { status: 200 });
    },
  };
}

test("creating an issue sends the selected default team", async () => {
  const calls: GraphqlBody[] = [];
  const result = await createLinearIssue(
    { teamId: "ops", title: "Login loop", filename: "thread.md", markdown: "The iPad looped." },
    linearClient((body) => {
      calls.push(body);
      if (body.query?.includes("fileUpload")) {
        return {
          fileUpload: {
            uploadFile: { uploadUrl: "https://upload.test/file", assetUrl: "https://asset.test/thread.md", headers: [] },
          },
        };
      }
      if (body.query?.includes("issueCreate")) {
        return {
          issueCreate: {
            issue: {
              id: "issue-1",
              identifier: "OPS-1",
              url: "https://linear.app/z8l/issue/OPS-1",
              team: { id: "ops", name: "Ops", key: "OPS" },
            },
          },
        };
      }
      throw new Error(`unexpected query: ${body.query}`);
    }),
  );
  const create = calls.find((call) => call.query?.includes("issueCreate"));
  const input = create?.variables?.input as { teamId?: string; title?: string };
  assert.equal(input?.teamId, "ops");
  assert.equal(input?.title, "Login loop");
  assert.equal(result.id, "issue-1");
  assert.equal(result.identifier, "OPS-1");
  assert.equal(result.url, "https://linear.app/z8l/issue/OPS-1");
  assert.deepEqual(result.team, { id: "ops", name: "Ops", key: "OPS" });
});

test("moving an issue updates the identifier, URL, and team", async () => {
  let variables: Record<string, unknown> | undefined;
  const result = await updateLinearIssueTeam(
    "issue-1",
    "ops",
    linearClient((body) => {
      if (!body.query?.includes("issueUpdate")) throw new Error(`unexpected query: ${body.query}`);
      variables = body.variables;
      return {
        issueUpdate: {
          success: true,
          issue: {
            id: "issue-1",
            identifier: "OPS-34",
            url: "https://linear.app/z8l/issue/OPS-34",
            team: { id: "ops", name: "Ops", key: "OPS" },
          },
        },
      };
    }),
  );
  assert.equal(variables?.id, "issue-1");
  assert.deepEqual(variables?.input, { teamId: "ops" });
  assert.equal("stateId" in ((variables?.input as object) ?? {}), false);
  assert.equal(result.identifier, "OPS-34");
  assert.equal(result.url, "https://linear.app/z8l/issue/OPS-34");
  assert.deepEqual(result.team, { id: "ops", name: "Ops", key: "OPS" });
});

test("a failed team move leaves the original issue", async () => {
  await assert.rejects(
    () =>
      updateLinearIssueTeam(
        "issue-1",
        "ops",
        linearClient(() => ({ issueUpdate: { success: false } })),
      ),
    /did not move the issue/,
  );
});

test("a draft URL opens on the preferred team", async () => {
  const url = new URL(
    await linearDraftUrl(
      { title: "Login loop", description: "The iPad looped.", teamId: "ops" },
      linearClient(() => ({
        organization: { urlKey: "z8l" },
        teams: {
          nodes: [
            { id: "eng", key: "ENG" },
            { id: "ops", key: "OPS" },
          ],
        },
      })),
    ),
  );
  assert.equal(url.pathname, "/z8l/team/OPS/new");
});
