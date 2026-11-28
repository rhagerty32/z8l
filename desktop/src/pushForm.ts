import { checkPushNames } from "../electron/pushNames.ts";
import type { PushSettingsView } from "./desktopApi";

/** Pure logic behind the Gmail push form in Settings, Accounts. No React, so it runs under node --test. */

export type PushDraft = { topic: string; subscription: string };

export type PushFormView = {
  /** The typed names differ from what is saved. */
  dirty: boolean;
  /** Per-field problems, only for fields the user has touched or tried to submit. */
  errors: { topic?: string; subscription?: string; both?: string };
  canEnable: boolean;
  showEnable: boolean;
  showDisable: boolean;
  enableLabel: string;
};

export function pushFormView(
  saved: Pick<PushSettingsView, "topic" | "subscription" | "enabled" | "status" | "signedIn">,
  draft: PushDraft,
  options: { submitted?: boolean; touched?: { topic?: boolean; subscription?: boolean }; busy?: boolean } = {},
): PushFormView {
  const dirty = draft.topic.trim() !== saved.topic || draft.subscription.trim() !== saved.subscription;
  const check = checkPushNames(draft.topic, draft.subscription);
  const errors: PushFormView["errors"] = {};
  if (!check.ok) {
    const showTopic = options.submitted || options.touched?.topic;
    const showSub = options.submitted || options.touched?.subscription;
    if (check.field === "topic" && showTopic) errors.topic = check.message;
    else if (check.field === "subscription" && showSub) errors.subscription = check.message;
    else if (check.field === "both") {
      const topicOnly = checkPushNames(draft.topic, "projects/x-project-id/subscriptions/placeholder");
      const subOnly = checkPushNames("projects/x-project-id/topics/placeholder", draft.subscription);
      if (!topicOnly.ok && topicOnly.field === "topic" && showTopic) errors.topic = topicOnly.message;
      if (!subOnly.ok && subOnly.field === "subscription" && showSub) errors.subscription = subOnly.message;
      if (!errors.topic && !errors.subscription && (options.submitted || (options.touched?.topic && options.touched?.subscription))) {
        errors.both = check.message;
      }
    }
  }
  const needsAgain = saved.enabled && saved.status.state === "needs-consent";
  return {
    dirty,
    errors,
    canEnable: check.ok && saved.signedIn && !options.busy,
    showEnable: !saved.enabled || dirty || needsAgain,
    showDisable: saved.enabled,
    enableLabel: options.busy ? "Waiting for Google…" : saved.enabled && !dirty && !needsAgain ? "Enabled" : saved.enabled ? "Update push" : "Enable push",
  };
}

/** The one-time Google Cloud commands. `project` falls back to a placeholder until the names are valid. */
export function setupCommands(topic: string, subscription: string): { project: string; text: string } {
  const check = checkPushNames(topic, subscription);
  const project = check.ok ? check.project : "YOUR_PROJECT";
  const topicName = check.ok ? check.topic.split("/")[3]! : "z8l-gmail";
  const subName = check.ok ? check.subscription.split("/")[3]! : "z8l-gmail-desktop";
  const text = [
    `gcloud services enable pubsub.googleapis.com gmail.googleapis.com --project ${project}`,
    `gcloud pubsub topics create ${topicName} --project ${project}`,
    `gcloud pubsub topics add-iam-policy-binding ${topicName} --project ${project} \\`,
    `  --member=serviceAccount:gmail-api-push@system.gserviceaccount.com \\`,
    `  --role=roles/pubsub.publisher`,
    `gcloud pubsub subscriptions create ${subName} --project ${project} --topic ${topicName} \\`,
    `  --ack-deadline 30 --message-retention-duration 10m --expiration-period never`,
  ].join("\n");
  return { project, text };
}
