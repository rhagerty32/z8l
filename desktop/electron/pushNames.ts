/**
 * Pub/Sub names for Gmail push. Pure, no imports: used by the main process, the setup flow and the
 * Settings form, so all three agree on what a valid name is.
 */

export const TOPIC_RE = /^projects\/([a-z][a-z0-9-]{4,28}[a-z0-9])\/topics\/[A-Za-z][\w.~+%-]{2,254}$/;
export const SUBSCRIPTION_RE = /^projects\/([a-z][a-z0-9-]{4,28}[a-z0-9])\/subscriptions\/[A-Za-z][\w.~+%-]{2,254}$/;

export type PushNamesCheck =
  | { ok: true; topic: string; subscription: string; project: string }
  | { ok: false; field: "topic" | "subscription" | "both"; message: string };

function fieldProblem(kind: "topic" | "subscription", raw: string): string | null {
  const value = raw.trim();
  const re = kind === "topic" ? TOPIC_RE : SUBSCRIPTION_RE;
  if (!value) return `Enter the ${kind} name.`;
  if (re.test(value)) return null;
  const other = kind === "topic" ? "subscriptions" : "topics";
  if (value.includes(`/${other}/`)) {
    return kind === "topic"
      ? "That is a subscription name. The topic looks like projects/YOUR_PROJECT/topics/NAME."
      : "That is a topic name. The subscription looks like projects/YOUR_PROJECT/subscriptions/NAME.";
  }
  if (!value.startsWith("projects/")) {
    return `Use the full name: projects/YOUR_PROJECT/${kind === "topic" ? "topics" : "subscriptions"}/NAME.`;
  }
  return `That doesn't look like a ${kind} name. Expected projects/YOUR_PROJECT/${kind === "topic" ? "topics" : "subscriptions"}/NAME.`;
}

/** Validate what the user typed. The topic and subscription must belong to the same project. */
export function checkPushNames(topicRaw: string, subscriptionRaw: string): PushNamesCheck {
  const topicProblem = fieldProblem("topic", topicRaw);
  const subProblem = fieldProblem("subscription", subscriptionRaw);
  if (topicProblem && subProblem) {
    return { ok: false, field: "both", message: `${topicProblem} ${subProblem}` };
  }
  if (topicProblem) return { ok: false, field: "topic", message: topicProblem };
  if (subProblem) return { ok: false, field: "subscription", message: subProblem };
  const topic = topicRaw.trim();
  const subscription = subscriptionRaw.trim();
  const topicProject = TOPIC_RE.exec(topic)![1]!;
  const subProject = SUBSCRIPTION_RE.exec(subscription)![1]!;
  if (topicProject !== subProject) {
    return {
      ok: false,
      field: "both",
      message: `The topic is in project ${topicProject} and the subscription is in ${subProject}. Use the same project for both.`,
    };
  }
  return { ok: true, topic, subscription, project: topicProject };
}

/** Project, topic and subscription names are not secrets, but they stay out of logs. */
export function redactPushNames(text: string): string {
  return text.replace(/projects\/[^\s/"'),]+\/(topics|subscriptions)\/[^\s"'),]+/g, "projects/…/$1/…");
}
