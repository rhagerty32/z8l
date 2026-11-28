import assert from "node:assert/strict";
import test from "node:test";
import { pushFormView, setupCommands } from "./pushForm.ts";

const TOPIC = "projects/my-z8l-project/topics/z8l-gmail";
const SUB = "projects/my-z8l-project/subscriptions/z8l-gmail-desktop";
const off = { topic: "", subscription: "", enabled: false, signedIn: true, status: { state: "off" as const } };
const on = { topic: TOPIC, subscription: SUB, enabled: true, signedIn: true, status: { state: "active" as const } };

test("empty form: Enable is off, and no errors are shown before the user touches anything", () => {
  const view = pushFormView(off, { topic: "", subscription: "" });
  assert.equal(view.canEnable, false);
  assert.deepEqual(view.errors, {});
  assert.equal(view.showEnable, true);
  assert.equal(view.showDisable, false);
  assert.equal(view.enableLabel, "Enable push");
});

test("valid names enable the button; errors appear per field once touched", () => {
  assert.equal(pushFormView(off, { topic: TOPIC, subscription: SUB }).canEnable, true);
  const bad = pushFormView(off, { topic: "nope", subscription: SUB }, { touched: { topic: true } });
  assert.equal(bad.canEnable, false);
  assert.match(bad.errors.topic ?? "", /full name/);
  assert.equal(bad.errors.subscription, undefined);
  const both = pushFormView(off, { topic: "x", subscription: "y" }, { submitted: true });
  assert.ok(both.errors.topic && both.errors.subscription);
});

test("signed out or busy: Enable is disabled", () => {
  assert.equal(pushFormView({ ...off, signedIn: false }, { topic: TOPIC, subscription: SUB }).canEnable, false);
  const busy = pushFormView(off, { topic: TOPIC, subscription: SUB }, { busy: true });
  assert.equal(busy.canEnable, false);
  assert.equal(busy.enableLabel, "Waiting for Google…");
});

test("enabled and unchanged: only Disable is offered; editing a name offers Update", () => {
  const same = pushFormView(on, { topic: TOPIC, subscription: SUB });
  assert.equal(same.showDisable, true);
  assert.equal(same.showEnable, false);
  const edited = pushFormView(on, { topic: TOPIC, subscription: `${SUB}-2` });
  assert.equal(edited.dirty, true);
  assert.equal(edited.showEnable, true);
  assert.equal(edited.enableLabel, "Update push");
});

test("needs permission again: Enable comes back so the user can re-consent", () => {
  const view = pushFormView({ ...on, status: { state: "needs-consent" as const } }, { topic: TOPIC, subscription: SUB });
  assert.equal(view.showEnable, true);
  assert.equal(view.showDisable, true);
});

test("setup commands use the project from the names, or a placeholder", () => {
  const filled = setupCommands(TOPIC, SUB);
  assert.equal(filled.project, "my-z8l-project");
  assert.match(filled.text, /gcloud pubsub topics create z8l-gmail --project my-z8l-project/);
  assert.match(filled.text, /--member=serviceAccount:gmail-api-push@system\.gserviceaccount\.com/);
  assert.match(filled.text, /--role=roles\/pubsub\.publisher/);
  assert.match(filled.text, /gcloud pubsub subscriptions create z8l-gmail-desktop .*--topic z8l-gmail/);
  const empty = setupCommands("", "");
  assert.equal(empty.project, "YOUR_PROJECT");
  assert.match(empty.text, /--project YOUR_PROJECT/);
});
