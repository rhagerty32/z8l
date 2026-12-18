export type LinearThreadMessage = {
  from: string;
  sentAt: string;
  text: string;
};

/** A stable Markdown file for one email thread. */
export function linearThreadFile(input: {
  subject: string;
  participants: string[];
  messages: LinearThreadMessage[];
}): { filename: string; markdown: string } {
  const subject = input.subject.trim() || "Email thread";
  const filename = `${slug(subject)}.md`;
  const people = input.participants.map((item) => item.trim()).filter(Boolean);
  const messages = input.messages.filter((item) => item.text.trim() || item.from.trim());
  const blocks = [
    `# ${subject}`,
    "",
    people.length ? `People: ${people.join(", ")}` : "",
    "",
    ...messages.flatMap((message) => [
      "---",
      "",
      message.from ? `**${message.from}**` : "**Message**",
      message.sentAt ? message.sentAt : "",
      "",
      message.text.trim() || "(No text)",
      "",
    ]),
  ];
  return { filename, markdown: blocks.filter((line, index, all) => line !== "" || all[index - 1] !== "").join("\n").trim() + "\n" };
}

function slug(value: string): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return cleaned || "email-thread";
}
