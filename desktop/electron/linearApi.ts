import { linearNewIssueUrl } from "./linearDraft.js";
import { timedFetch, UPLOAD_FETCH_TIMEOUT_MS, type FetchImpl } from "./fetchTimeout.js";

export { linearNewIssueUrl };

export type LinearIssue = {
  id: string;
  identifier: string;
  title: string;
  url: string;
  state: string;
  teamId: string;
};

export type LinearTeam = {
  id: string;
  key: string;
  name: string;
};

export type LinearBrowse = {
  teams: LinearTeam[];
  issues: LinearIssue[];
};

export type LinearFile = {
  filename: string;
  markdown: string;
};

export type LinearAttachInput = LinearFile & {
  issueId: string;
};

export type LinearCreateInput = LinearFile & {
  teamId: string;
  title: string;
};

export type LinearLinkResult = {
  identifier: string;
  url: string;
  already: boolean;
  id?: string;
  team?: LinearTeam;
};

export type LinearRequestOpts = {
  fetchImpl?: FetchImpl;
  token?: string;
};

class LinearError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LinearError";
  }
}

type Graphql = { data?: Record<string, unknown>; errors?: Array<{ message?: string }> };

async function accessToken(opts?: LinearRequestOpts): Promise<string> {
  if (opts?.token) return opts.token;
  const { linearTokenStore } = await import("./linearToken.js");
  const token = linearTokenStore.load()?.accessToken;
  if (!token) throw new LinearError("Connect Linear in Settings → Plugins.");
  return token;
}

async function graphql<T>(query: string, variables?: Record<string, unknown>, opts?: LinearRequestOpts): Promise<T> {
  const token = await accessToken(opts);
  const fetchImpl = opts?.fetchImpl ?? ((input: string | URL, init?: RequestInit) => timedFetch(input, init));
  const response = await fetchImpl("https://api.linear.app/graphql", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const payload = (await response.json().catch(() => null)) as Graphql | null;
  if (!response.ok || payload?.errors?.length) {
    throw new LinearError(payload?.errors?.[0]?.message || "Linear request failed.");
  }
  return (payload?.data ?? {}) as T;
}

function issueNode(raw: {
  id?: string;
  identifier?: string;
  title?: string;
  url?: string;
  state?: { name?: string };
  team?: { id?: string };
}): LinearIssue | null {
  if (!raw.id || !raw.identifier) return null;
  return {
    id: raw.id,
    identifier: raw.identifier,
    title: raw.title ?? "",
    url: raw.url ?? "",
    state: raw.state?.name ?? "",
    teamId: raw.team?.id ?? "",
  };
}

const ISSUE_FIELDS = "id identifier title url state { name } team { id name key }";
const ISSUE_LINK_FIELDS = "id identifier url team { id name key }";

function issueTeam(raw?: { id?: string; name?: string; key?: string }): LinearTeam | undefined {
  if (!raw?.id) return undefined;
  return { id: raw.id, key: raw.key ?? "", name: raw.name ?? "" };
}

/** `3009` and `SPOT-3009` are issue numbers. A title is not. */
function issueNumber(term: string): number | null {
  const match = term.trim().match(/^(?:[A-Za-z][A-Za-z0-9]*-)?(\d+)$/);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export async function browseLinear(query: string): Promise<LinearBrowse> {
  const term = query.trim();
  const number = issueNumber(term);
  const teamsPayload = await graphql<{ teams?: { nodes?: Array<{ id?: string; key?: string; name?: string }> } }>(
    "query { teams { nodes { id key name } } }",
  );
  const nodes = term
    ? await searchedIssues(term, number)
    : (await graphql<{ issues?: { nodes?: Parameters<typeof issueNode>[0][] } }>(
        `query { issues(first: 12, orderBy: createdAt, filter: { state: { type: { nin: ["completed"] } } }) { nodes { ${ISSUE_FIELDS} } } }`,
      )).issues?.nodes;
  const teams = (teamsPayload.teams?.nodes ?? [])
    .filter((team) => team.id && team.name)
    .map((team) => ({ id: team.id!, key: team.key ?? "", name: team.name! }));
  const issues = (nodes ?? []).map(issueNode).filter((issue): issue is LinearIssue => issue !== null);
  return { teams, issues };
}

async function searchedIssues(term: string, number: number | null): Promise<Parameters<typeof issueNode>[0][] | undefined> {
  const payload = await graphql<{
    searchIssues?: { nodes?: Parameters<typeof issueNode>[0][] };
    numbered?: { nodes?: Parameters<typeof issueNode>[0][] };
  }>(
    `query($term: String!, $num: Float!, $byNumber: Boolean!) {
      searchIssues(term: $term, first: 15) { nodes { ${ISSUE_FIELDS} } }
      numbered: issues(first: 10, filter: { number: { eq: $num } }) @include(if: $byNumber) {
        nodes { ${ISSUE_FIELDS} }
      }
    }`,
    { term, num: number ?? 0, byNumber: number != null },
  );
  const seen = new Set<string>();
  const merged = [...(payload.numbered?.nodes ?? []), ...(payload.searchIssues?.nodes ?? [])];
  return merged.filter((node) => {
    if (!node.id || seen.has(node.id)) return false;
    seen.add(node.id);
    return true;
  });
}

async function issueFileState(issueId: string, filename: string): Promise<{ identifier: string; url: string; description: string; already: boolean }> {
  const payload = await graphql<{
    issue?: {
      identifier?: string;
      url?: string;
      description?: string;
      attachments?: { nodes?: Array<{ id?: string; title?: string }> };
    };
  }>(
    "query($id: String!) { issue(id: $id) { identifier url description attachments { nodes { id title } } } }",
    { id: issueId },
  );
  const identifier = payload.issue?.identifier ?? "";
  if (!identifier) throw new LinearError("That issue is not available.");
  const description = payload.issue?.description ?? "";
  for (const node of payload.issue?.attachments?.nodes ?? []) {
    if (node.id && node.title === filename) {
      await graphql(
        "mutation($id: String!) { attachmentDelete(id: $id) { success } }",
        { id: node.id },
      );
    }
  }
  return {
    identifier,
    url: payload.issue?.url ?? "",
    description,
    already: description.includes(filename),
  };
}

async function uploadMarkdown(file: LinearFile, opts?: LinearRequestOpts): Promise<string> {
  const filename = file.filename.trim() || "email-thread.md";
  const markdown = file.markdown.trim();
  if (!markdown) throw new LinearError("This thread has no text to attach.");
  const bytes = Buffer.from(markdown.endsWith("\n") ? markdown : `${markdown}\n`, "utf8");
  const data = await graphql<{
    fileUpload?: {
      uploadFile?: { uploadUrl?: string; assetUrl?: string; headers?: Array<{ key?: string; value?: string }> };
    };
  }>(
    `mutation($filename: String!, $contentType: String!, $size: Int!) {
      fileUpload(filename: $filename, contentType: $contentType, size: $size) {
        success
        uploadFile { uploadUrl assetUrl headers { key value } }
      }
    }`,
    { filename, contentType: "text/markdown", size: bytes.length },
    opts,
  );
  const upload = data.fileUpload?.uploadFile;
  if (!upload?.uploadUrl || !upload.assetUrl) throw new LinearError("Linear did not accept the file.");
  const headers = new Headers();
  for (const header of upload.headers ?? []) {
    if (header.key && header.value) headers.set(header.key, header.value);
  }
  if (!headers.has("Content-Type")) headers.set("Content-Type", "text/markdown");
  headers.set("Content-Length", String(bytes.length));
  const put = await (opts?.fetchImpl
    ? opts.fetchImpl(upload.uploadUrl, { method: "PUT", headers, body: bytes })
    : timedFetch(upload.uploadUrl, { method: "PUT", headers, body: bytes }, UPLOAD_FETCH_TIMEOUT_MS));
  if (!put.ok) throw new LinearError("Linear did not store the file.");
  return upload.assetUrl;
}

function fileLine(filename: string, assetUrl: string): string {
  return `[${filename}](${assetUrl})`;
}

async function addMarkdownFile(issueId: string, file: LinearFile, description: string): Promise<void> {
  const assetUrl = await uploadMarkdown(file);
  const filename = file.filename.trim() || "email-thread.md";
  const line = fileLine(filename, assetUrl);
  const next = description.trim() ? `${description.trim()}\n\n${line}` : line;
  await graphql(
    "mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }",
    { id: issueId, input: { description: next } },
  );
}

export async function attachLinearIssue(input: LinearAttachInput): Promise<LinearLinkResult> {
  const current = await issueFileState(input.issueId, input.filename);
  if (current.already) return { identifier: current.identifier, url: current.url, already: true };
  await addMarkdownFile(input.issueId, input, current.description);
  return { identifier: current.identifier, url: current.url, already: false };
}

export async function linearDraftUrl(
  input: { title: string; description: string; teamId?: string },
  opts?: LinearRequestOpts,
): Promise<string> {
  const title = input.title.trim().slice(0, 200);
  if (!title) throw new LinearError("Add a title for the issue.");
  const payload = await graphql<{
    organization?: { urlKey?: string };
    teams?: { nodes?: Array<{ id?: string; key?: string }> };
  }>("query { organization { urlKey } teams { nodes { id key } } }", undefined, opts);
  const nodes = payload.teams?.nodes ?? [];
  const preferred = input.teamId?.trim() ? nodes.find((team) => team.id === input.teamId?.trim()) : undefined;
  const teamKey = preferred?.key || nodes.find((team) => team.key)?.key || "";
  if (!teamKey) throw new LinearError("Linear did not return a team.");
  return linearNewIssueUrl({
    urlKey: payload.organization?.urlKey ?? "",
    teamKey,
    title,
    description: input.description,
  });
}

export async function createLinearIssue(input: LinearCreateInput, opts?: LinearRequestOpts): Promise<LinearLinkResult> {
  const title = input.title.trim().slice(0, 200);
  if (!title) throw new LinearError("Add a title for the issue.");
  if (!input.teamId) throw new LinearError("Pick a Linear team.");
  const filename = input.filename.trim() || "email-thread.md";
  const assetUrl = await uploadMarkdown(input, opts);
  const created = await graphql<{
    issueCreate?: {
      issue?: {
        id?: string;
        identifier?: string;
        url?: string;
        team?: { id?: string; name?: string; key?: string };
      };
    };
  }>(
    `mutation($input: IssueCreateInput!) { issueCreate(input: $input) { issue { ${ISSUE_LINK_FIELDS} } } }`,
    {
      input: {
        teamId: input.teamId,
        title,
        description: fileLine(filename, assetUrl),
      },
    },
    opts,
  );
  const issue = created.issueCreate?.issue;
  if (!issue?.id || !issue.identifier) throw new LinearError("Linear did not create the issue.");
  return {
    id: issue.id,
    identifier: issue.identifier,
    url: issue.url ?? "",
    already: false,
    team: issueTeam(issue.team),
  };
}

export async function updateLinearIssueTeam(
  issueId: string,
  teamId: string,
  opts?: LinearRequestOpts,
): Promise<LinearLinkResult> {
  const id = issueId.trim();
  const nextTeamId = teamId.trim();
  if (!id) throw new LinearError("That issue is not available.");
  if (!nextTeamId) throw new LinearError("Pick a Linear team.");
  const payload = await graphql<{
    issueUpdate?: {
      success?: boolean;
      issue?: {
        id?: string;
        identifier?: string;
        url?: string;
        team?: { id?: string; name?: string; key?: string };
      };
    };
  }>(
    `mutation($id: String!, $input: IssueUpdateInput!) {
      issueUpdate(id: $id, input: $input) {
        success
        issue { ${ISSUE_LINK_FIELDS} }
      }
    }`,
    { id, input: { teamId: nextTeamId } },
    opts,
  );
  const issue = payload.issueUpdate?.issue;
  if (!payload.issueUpdate?.success || !issue?.id || !issue.identifier) {
    throw new LinearError("Linear did not move the issue.");
  }
  return {
    id: issue.id,
    identifier: issue.identifier,
    url: issue.url ?? "",
    already: false,
    team: issueTeam(issue.team),
  };
}
