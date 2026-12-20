import assert from "node:assert/strict";
import test from "node:test";
import { allowedTickTickUrl, createTickTickTask, listTickTickProjects, listTickTickTags, ticktickTaskUrl } from "./ticktickApi.js";

test("TickTick links stay on ticktick.com", () => {
  assert.equal(allowedTickTickUrl("https://ticktick.com"), true);
  assert.equal(allowedTickTickUrl("https://developer.ticktick.com/"), true);
  assert.equal(allowedTickTickUrl("https://evil.example/ticktick.com"), false);
  assert.equal(allowedTickTickUrl("http://ticktick.com"), false);
});

test("a task URL opens the TickTick web app", () => {
  assert.equal(ticktickTaskUrl("list1", "task1"), "https://ticktick.com/webapp/#p/list1/tasks/task1");
});

test("project list keeps open task lists", async () => {
  const fetchImpl = (async () =>
    new Response(
      JSON.stringify([
        { id: "a", name: "Inbox", kind: "TASK", closed: false },
        { id: "b", name: "Notes", kind: "NOTE", closed: false },
        { id: "c", name: "Old", kind: "TASK", closed: true },
      ]),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )) as typeof fetch;
  assert.deepEqual(await listTickTickProjects(fetchImpl, "token"), [{ id: "a", name: "Inbox" }]);
});

test("create task posts the title, list, and thread note", async () => {
  let body = "";
  const fetchImpl = (async (_url, init) => {
    body = String(init?.body ?? "");
    return new Response(JSON.stringify({ id: "task1", title: "Call Sam", projectId: "list1" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  const result = await createTickTickTask(
    { title: "Call Sam", projectId: "list1", content: "https://mail.google.com/mail/u/0/#all/abc" },
    fetchImpl,
    "token",
  );
  assert.equal(result.id, "task1");
  assert.match(body, /Call Sam/);
  assert.match(body, /list1/);
  assert.match(body, /mail.google.com/);
});

test("tag list keeps the tag name and label", async () => {
  const fetchImpl = (async () =>
    new Response(
      JSON.stringify([
        { name: "work", label: "Work", color: "#F18181" },
        { name: "", label: "Nope" },
      ]),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )) as typeof fetch;
  assert.deepEqual(await listTickTickTags(fetchImpl, "token"), [{ name: "work", label: "Work", color: "#F18181" }]);
});

test("create task can send a due date and tags", async () => {
  let body = "";
  const fetchImpl = (async (_url, init) => {
    body = String(init?.body ?? "");
    return new Response(JSON.stringify({ id: "task1", title: "Call Sam", projectId: "list1" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  await createTickTickTask(
    {
      title: "Call Sam",
      projectId: "list1",
      content: "Note",
      dueDate: "2026-12-21T00:00:00-0700",
      timeZone: "America/Denver",
      tags: ["work", "work", " urgent "],
    },
    fetchImpl,
    "token",
  );
  assert.match(body, /2026-12-21T00:00:00-0700/);
  assert.match(body, /"isAllDay":true/);
  assert.match(body, /America\/Denver/);
  assert.match(body, /"work"/);
  assert.match(body, /"urgent"/);
});

test("a rejected token becomes a settings error", async () => {
  const fetchImpl = (async () => new Response("", { status: 401 })) as typeof fetch;
  await assert.rejects(() => listTickTickProjects(fetchImpl, "bad"), /rejected the token/);
});
