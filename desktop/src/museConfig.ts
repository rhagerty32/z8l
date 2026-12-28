export type MuseConfig = {
  enabled: boolean;
  watchUrl: string;
  jobsUrl: string;
  ackUrl: string;
  key: string;
};

export type MusePreset = { id: string; label: string; detail: string; prompt: string };

export const MUSE_PRESETS: MusePreset[] = [
  {
    id: "reply",
    label: "Draft a reply",
    detail: "A reply to review. Nothing is sent.",
    prompt: "read this thread and draft a reply for me to review. Do not send it.",
  },
  {
    id: "summarize",
    label: "Summarize",
    detail: "Where it stands, in a few lines.",
    prompt: "read this thread and summarize it: the latest status, decisions, and what is still open",
  },
  {
    id: "actions",
    label: "Extract action items",
    detail: "Tasks, owners and due dates.",
    prompt: "read this thread and list action items, owners, and due dates if any",
  },
  {
    id: "follow-up",
    label: "Create follow-up",
    detail: "A polite nudge to review.",
    prompt: "read this thread and draft a polite follow-up for me to review. Do not send it.",
  },
  {
    id: "catch-up",
    label: "Catch me up",
    detail: "A quick brief after time away.",
    prompt: "read this thread and brief me like I am catching up after being away",
  },
];

export function migrateMuseConfig(raw: unknown): MuseConfig {
  const muse = (raw && typeof raw === "object" ? raw : {}) as Partial<MuseConfig>;
  return {
    enabled: muse.enabled === true,
    watchUrl: asString(muse.watchUrl).trim(),
    jobsUrl: asString(muse.jobsUrl).trim(),
    ackUrl: asString(muse.ackUrl).trim(),
    key: asString(muse.key).trim(),
  };
}

export function museConfigured(config: MuseConfig): boolean {
  return Boolean(config.watchUrl && config.jobsUrl && config.ackUrl && config.key);
}

/** The exact text Ryan copies into Muse after z8l creates the inbox. */
export function museSetupMessage(config: MuseConfig): string {
  return [
    "Connect my Gmail if it is not connected. Keep Gmail read and draft only. Do not send mail.",
    "",
    "I use a mail app called z8l. z8l drops jobs in an inbox. Each job has a Gmail thread id and a prompt.",
    "",
    `Watch URL: ${config.watchUrl}`,
    `Jobs URL: ${config.jobsUrl}`,
    `Ack URL: ${config.ackUrl}`,
    `Key: ${config.key}`,
    "",
    "Store the key in your Secure Credentials Store. Do not put the key in the hook script.",
    "Create a custom connector that can GET the jobs URL and POST the ack URL with Authorization Bearer and that key.",
    "Create a hook that GETs the watch URL every 30 seconds. The watch URL needs no key. Stay silent when unread is 0. Wake only when has_unread is true.",
    "When a job arrives, GET the jobs, open that Gmail thread, and do what the prompt says. Bring the result back to me in this chat. If the prompt asks for a reply, save a Gmail draft. Never send it. Then POST the job ids to the ack URL.",
    "If a job has test true, do not open Gmail. Reply to me that it worked, then ack the job.",
    "If a job has kind composer-draft, return ONLY the reply text: POST {\"id\": \"<job id>\", \"text\": \"<reply text>\"} to the result URL (jobs URL with /jobs replaced by /result) with the same key. That inserts it into my composer and acks the job. Never send mail.",
    "",
    "After the hook is on, tell me it is ready.",
  ].join("\n");
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}
