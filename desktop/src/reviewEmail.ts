import {
  REVIEW_REPLY_KEYWORDS,
  buildPreviewText,
  previewStatusLine,
  reviewActionMailto,
  type PreviewArgs,
} from "./reviewWindow.ts";

/**
 * The notice a reviewer gets. Table layout and inline styles so Gmail, Outlook, and Apple Mail
 * render it the same; a <style> block only adds dark mode where the client supports it. The text
 * part is the same content for clients that only show plain text.
 */
export type ReviewEmail = { text: string; html: string };

export type ReviewEmailArgs = PreviewArgs & { sender: string; senderName?: string };

const C = {
  page: "#f4f2ed",
  card: "#ffffff",
  line: "#e4e1d9",
  text: "#1f2124",
  muted: "#5f625b",
  faint: "#8a8e86",
  action: "#3d7a59",
  actionInk: "#ffffff",
  chip: "#f0eee8",
};

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Only http(s) and mailto links make it into the HTML. Anything else becomes "#". */
export function safeHref(value: string | undefined): string {
  const href = (value ?? "").trim();
  if (/^https:\/\//i.test(href) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(href) || /^mailto:/i.test(href)) {
    return escapeHtml(href);
  }
  return "#";
}

export type ReviewEmailButton = { id: "looks_good" | "hold" | "send_now"; label: string; href: string; primary: boolean };

/** Worker links when the worker minted them, otherwise a reply with the keyword the app parses. */
export function reviewEmailButtons(args: ReviewEmailArgs): ReviewEmailButton[] {
  const mail = (keyword: string) => reviewActionMailto(args.sender, args.subject, args.version, keyword);
  return [
    { id: "looks_good", label: "Looks good", href: mail(REVIEW_REPLY_KEYWORDS.looks_good), primary: true },
    { id: "hold", label: "Hold", href: args.links?.hold || mail(REVIEW_REPLY_KEYWORDS.hold), primary: false },
    { id: "send_now", label: "Send now", href: args.links?.sendEarly || mail(REVIEW_REPLY_KEYWORDS.send_now), primary: false },
  ];
}

function bodyPreview(body: string, max = 600): string {
  const flat = body.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

function lines(text: string): string {
  return escapeHtml(text).replace(/\n/g, "<br>");
}

function row(label: string, value: string): string {
  return `<tr>
<td class="z-faint" valign="top" style="padding:6px 12px 6px 0;width:92px;font-size:13px;line-height:18px;color:${C.faint};white-space:nowrap;">${escapeHtml(label)}</td>
<td class="z-text" valign="top" style="padding:6px 0;font-size:13px;line-height:18px;color:${C.text};word-break:break-word;">${value}</td>
</tr>`;
}

function button(item: ReviewEmailButton): string {
  const bg = item.primary ? C.action : C.card;
  const ink = item.primary ? C.actionInk : C.text;
  const border = item.primary ? C.action : C.line;
  const cls = item.primary ? "z-btn-primary" : "z-btn";
  return `<td style="padding:0 8px 8px 0;" valign="top">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;"><tr>
<td class="${cls}" align="center" bgcolor="${bg}" style="border-radius:8px;border:1px solid ${border};background:${bg};mso-padding-alt:9px 16px;">
<a class="${cls}-a" href="${safeHref(item.href)}" target="_blank" data-action="${item.id}" style="display:inline-block;padding:9px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:18px;font-weight:600;color:${ink};text-decoration:none;border-radius:8px;">${escapeHtml(item.label)}</a>
</td></tr></table>
</td>`;
}

function footNote(args: ReviewEmailArgs): string {
  if (args.links?.hold && args.links?.sendEarly) {
    return "Hold and Send now open a page where you confirm. Looks good opens a reply with one word in it; just send it.";
  }
  return "Each button opens a reply with one word in it; just send it.";
}

export function buildReviewEmailHtml(args: ReviewEmailArgs): string {
  const status = previewStatusLine(args);
  const [lead, ...rest] = status.split(" — ");
  const detail = rest.join(" — ");
  const subject = args.subject.trim() || "(no subject)";
  const list = (emails: string[]) => escapeHtml(emails.join(", "));
  const recipients = [
    row("To", list(args.to) || "—"),
    args.cc.length ? row("Cc", list(args.cc)) : "",
    args.bcc.length ? row("Bcc", list(args.bcc)) : "",
    row("Subject", `<strong style="font-weight:600;">${escapeHtml(subject)}</strong>`),
    row(
      "Attachments",
      args.attachments.length
        ? args.attachments
            .map((file) =>
              file.size && file.size !== "attached"
                ? `${escapeHtml(file.name)} <span class="z-faint" style="color:${C.faint};">(${escapeHtml(file.size)})</span>`
                : escapeHtml(file.name),
            )
            .join("<br>")
        : `<span class="z-faint" style="color:${C.faint};">None</span>`,
    ),
  ].join("");
  const buttons = reviewEmailButtons(args).map(button).join("");
  const preview = bodyPreview(args.body);
  const who = args.senderName?.trim() ? `${escapeHtml(args.senderName.trim())} (${escapeHtml(args.sender)})` : escapeHtml(args.sender);
  const version = args.version > 1
    ? `<tr><td style="padding:0 0 12px;"><span class="z-chip" style="display:inline-block;padding:3px 8px;border-radius:999px;background:${C.chip};color:${C.muted};font-size:12px;line-height:16px;font-weight:600;">Updated preview · v${args.version}</span></td></tr>`
    : "";
  const sendNote = args.sendAt ? " Send now goes out once every reviewer agrees." : "";
  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(`Review: ${subject}`)}</title>
<style>
@media (prefers-color-scheme: dark) {
  .z-page { background:#111214 !important; }
  .z-card { background:#1b1c1e !important; border-color:#2c2d30 !important; }
  .z-text, .z-text a { color:#f1efe9 !important; }
  .z-muted { color:#b4b6ae !important; }
  .z-faint { color:#8b8e84 !important; }
  .z-quote { background:#232427 !important; border-color:#34363a !important; color:#d8d6cf !important; }
  .z-rule { border-color:#2c2d30 !important; }
  .z-chip { background:#2a2b2e !important; color:#c9cbc3 !important; }
  .z-btn { background:#1b1c1e !important; border-color:#3a3c40 !important; }
  .z-btn-a { color:#f1efe9 !important; }
  .z-btn-primary { background:#8dbe9f !important; border-color:#8dbe9f !important; }
  .z-btn-primary-a { color:#111214 !important; }
  .z-link { color:#8dbe9f !important; }
}
@media only screen and (max-width:520px) {
  .z-shell { padding:16px 10px !important; }
  .z-inner { padding:20px 18px !important; }
}
</style>
</head>
<body class="z-page" style="margin:0;padding:0;background:${C.page};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(status)}</div>
<table role="presentation" class="z-page" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background:${C.page};">
<tr><td class="z-shell" align="center" style="padding:28px 16px;">
<table role="presentation" class="z-card" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.card}" style="max-width:560px;background:${C.card};border:1px solid ${C.line};border-radius:12px;font-family:${font};">
<tr><td class="z-inner" style="padding:24px 26px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td class="z-faint" style="padding:0 0 10px;font-size:12px;line-height:16px;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:${C.faint};">Review Window</td></tr>
${version}
<tr><td class="z-text" style="padding:0 0 4px;font-size:17px;line-height:24px;font-weight:650;color:${C.text};">${escapeHtml(lead ?? status)}</td></tr>
${detail ? `<tr><td class="z-muted" style="padding:0 0 18px;font-size:14px;line-height:20px;color:${C.muted};">${escapeHtml(detail.charAt(0).toUpperCase() + detail.slice(1))}</td></tr>` : `<tr><td style="padding:0 0 14px;"></td></tr>`}
<tr><td style="padding:0 0 18px;">
<table role="presentation" class="z-rule" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid ${C.line};border-bottom:1px solid ${C.line};">
<tr><td style="padding:8px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${recipients}</table>
</td></tr>
${preview ? `<tr><td style="padding:0 0 12px;"><div class="z-quote" style="padding:12px 14px;border-radius:8px;background:${C.page};border:1px solid ${C.line};font-size:13px;line-height:19px;color:${C.text};">${lines(preview)}</div></td></tr>` : ""}
</table>
</td></tr>
<tr><td style="padding:0 0 6px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>${buttons}</tr></table>
</td></tr>
<tr><td class="z-muted" style="padding:0 0 4px;font-size:13px;line-height:19px;color:${C.muted};">Something off? <a class="z-link" href="${safeHref(args.concernMailto)}" style="color:${C.action};font-weight:600;text-decoration:underline;">Reply with a concern</a>.${escapeHtml(sendNote)}</td></tr>
<tr><td class="z-faint" style="padding:14px 0 0;font-size:12px;line-height:17px;color:${C.faint};">${who} asked you to review this email before it goes out. ${escapeHtml(footNote(args))}</td></tr>
</table>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

export function buildReviewEmail(args: ReviewEmailArgs): ReviewEmail {
  return { text: buildPreviewText(args), html: buildReviewEmailHtml(args) };
}
