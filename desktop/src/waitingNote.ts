const ASK =
  /\?|\b(can|could|would|will) you\b|\b(do|did|are|have) you\b|\blet me know\b|\bthoughts\b|\bplease (send|share|confirm|review|look|reply|forward|update|get)\b|\bneed you to\b|\bwant you to\b|\bwhen you (can|get)\b/i;

const GREETING = /^(hey|hi|hello|hiya|yo|dear)(\s+[^\s,!.]{1,40})?$/i;

const CLOSER =
  /^(thanks|thank you|thankyou|thx)( so much| a lot| a ton| again| very much)?( for [^?]{1,80})?$|^(sounds good|got it|perfect|great|awesome|appreciate it|much appreciated|appreciated|will do|you bet|no worries|no problem)$/i;

const SIGN_OFF =
  /^(best|best regards|kind regards|regards|cheers|sincerely|warmly|take care|talk soon)$|^--+$|^sent from my |^get outlook for |^sent from gmail$/i;

/** A last message that is only a thanks. An ask anywhere in it, including above a thanks on its own line, still wants a reply. */
export function looksLikeNoReplyNote(text: string): boolean {
  const lines = text
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, "\n")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  while (lines.length > 1 && isSignOff(lines[lines.length - 1] ?? "")) lines.pop();
  const note = lines.filter((line) => !GREETING.test(fold(line)));
  if (!note.length) return false;
  return note.every((line) => CLOSER.test(fold(line)));
}

function fold(line: string): string {
  return line
    .trim()
    .replace(/[,!.]+$/g, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function isSignOff(line: string): boolean {
  const folded = fold(line);
  if (!folded || ASK.test(line)) return false;
  if (SIGN_OFF.test(folded)) return true;
  if (CLOSER.test(folded) || folded.length > 40) return false;
  const words = folded.split(" ");
  if (words.length > 3) return false;
  return line
    .trim()
    .replace(/[,.]$/, "")
    .split(/\s+/)
    .every((word) => /^[A-Z][\p{L}'.-]*$/u.test(word));
}
