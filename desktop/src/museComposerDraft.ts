/** Prompt + polling for Muse drafts that land back in the composer. */

export const MUSE_DRAFT_CHIPS = [
  { id: "reply", label: "Draft reply", prompt: "Draft a reply to this thread." },
  { id: "shorter", label: "Shorter", prompt: "Draft a short, direct reply to this thread." },
  { id: "formal", label: "Formal", prompt: "Draft a formal, professional reply to this thread." },
  { id: "follow-up", label: "Follow-up", prompt: "Draft a polite follow-up for this thread." },
] as const;

export function museComposerPrompt(userPrompt: string, currentDraft: string): string {
  const lines = [
    "Composer draft job from z8l. Read this Gmail thread, then return ONLY the reply text to insert into my composer.",
    "Do not send anything. Do not save a Gmail draft. No preamble, no subject line, no markdown fences.",
    "Return the text by POSTing {\"id\": \"<this job id>\", \"text\": \"<reply text>\"} to the result URL beside the jobs URL (replace /jobs with /result), with the same Authorization key. That also acks the job.",
    "",
    `What I want: ${userPrompt.trim() || "Draft a reply to this thread."}`,
  ];
  const draft = currentDraft.trim();
  if (draft) lines.push("", "Text already in my composer (keep what works, improve or continue it):", draft.slice(0, 4000));
  return lines.join("\n").slice(0, 8000);
}

export type MuseDraftPoll = () => Promise<{ ok: boolean; status?: "pending" | "done"; text?: string; error?: string }>;

/** Poll until done, error, or timeout. Resolves with the draft text. */
export async function waitForMuseDraft(
  poll: MuseDraftPoll,
  options: { intervalMs?: number; timeoutMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<string> {
  const intervalMs = options.intervalMs ?? 2500;
  const timeoutMs = options.timeoutMs ?? 180_000;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const started = Date.now();
  for (;;) {
    const result = await poll();
    if (!result.ok) throw new Error(result.error ?? "Muse draft failed.");
    if (result.status === "done" && result.text?.trim()) return result.text.trim();
    if (Date.now() - started >= timeoutMs) {
      throw new Error("Muse is taking a while. The job is still queued — try again in a minute.");
    }
    await sleep(intervalMs);
  }
}
