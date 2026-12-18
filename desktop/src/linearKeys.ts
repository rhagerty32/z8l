/** Move the highlighted issue row. A negative index means nothing is highlighted yet. */
export function nextLinearIndex(current: number, delta: number, count: number): number {
  if (count <= 0) return -1;
  if (current < 0) return delta < 0 ? count - 1 : 0;
  return Math.min(count - 1, Math.max(0, current + delta));
}

/** Drop the Electron wrapper and the error class. Return a sentence a person can act on. */
export function friendlyLinearError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const inner = raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, "")
    .replace(/^[A-Za-z]+Error:\s*/, "")
    .trim();
  if (/canceled|cancelled/i.test(inner)) return "Sign-in was canceled. Connect again when you are ready.";
  if (/timed out/i.test(inner)) return "Sign-in timed out. Finish the prompt in the browser, then try again.";
  if (/in use/i.test(inner)) return "Another sign-in is still open. Close it, then try again.";
  if (/browser/i.test(inner)) return "z8l could not open the browser. Try Connect again.";
  if (/LINEAR_CLIENT_ID|not configured|cannot connect Linear/i.test(inner)) return "Linear is not set up in this build yet.";
  if (/Electron app/i.test(inner)) return "Restart z8l, then connect Linear again.";
  return inner || "Linear could not connect. Try again.";
}

/** New-issue title. A typed query wins. Otherwise the mail subject. */
export function linearDraftTitle(query: string, subject: string): string {
  const typed = query.trim();
  if (typed) return typed.slice(0, 200);
  const mail = subject.trim();
  return (mail || "Email thread").slice(0, 200);
}
