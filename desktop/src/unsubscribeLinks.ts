import type { Message, Person, UnsubscribeInfo } from "./types";

/** Pure helpers for the unsubscribe bar and command. No app imports, so they run under node --test. */

export type UnsubscribeTarget = {
  messageID: string;
  senderEmail: string;
  sender: string;
  info?: UnsubscribeInfo;
  /** Link found in the message body. Used only when the headers have nothing. */
  bodyLink?: string;
  via: "header" | "body";
  /** What a click will do, in order of preference. */
  how: "one-click" | "email" | "browser";
};

function isHttp(raw: string): boolean {
  try {
    const url = new URL(raw);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** First link whose text or URL says unsubscribe / opt out / manage preferences. */
export function findBodyUnsubscribeLink(html: string | undefined): string | undefined {
  if (!html) return undefined;
  for (const anchor of html.matchAll(/<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = anchor[1]!.trim().replaceAll("&amp;", "&");
    const text = anchor[2]!.replace(/<[^>]*>/g, " ");
    if (!isHttp(href)) continue;
    if (/unsubscribe|opt[-\s]?out|manage\s+(your\s+)?(email\s+)?preferences/i.test(`${text} ${href}`)) return href;
  }
  return undefined;
}

function howFor(info: UnsubscribeInfo | undefined): UnsubscribeTarget["how"] {
  if (info?.oneClick) return "one-click";
  if (info?.mailto) return "email";
  return "browser";
}

/** The newest message that offers a way out. Header first, body link as the fallback. */
export function unsubscribeTarget(
  messages: Message[],
  people: Record<string, Person>,
  accountEmail?: string,
): UnsubscribeTarget | null {
  const mine = accountEmail?.toLowerCase();
  const incoming = [...messages].reverse().filter((m) => !m.isDraft && m.from.toLowerCase() !== mine);
  const named = (email: string) => people[email.toLowerCase()]?.name || email;
  for (const message of incoming) {
    if (message.unsubscribe) {
      return {
        messageID: message.id,
        senderEmail: message.from,
        sender: named(message.from),
        info: message.unsubscribe,
        via: "header",
        how: howFor(message.unsubscribe),
      };
    }
  }
  for (const message of incoming) {
    const link = findBodyUnsubscribeLink(message.rawHtmlBody) ?? findBodyUnsubscribeLink(message.htmlBody);
    if (link) {
      return {
        messageID: message.id,
        senderEmail: message.from,
        sender: named(message.from),
        bodyLink: link,
        via: "body",
        how: "browser",
      };
    }
  }
  return null;
}

export function unsubscribeHint(target: UnsubscribeTarget): string {
  switch (target.how) {
    case "one-click":
      return "One click and the sender stops mailing you.";
    case "email":
      return "Sends the sender's unsubscribe email, after you confirm.";
    default:
      return "Opens the sender's unsubscribe page in your browser.";
  }
}
