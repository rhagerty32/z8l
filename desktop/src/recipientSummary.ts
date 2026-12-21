/** Full addresses for hover when the collapsed To/Cc/Bcc row ellipsizes. */
export function recipientSummaryTitle(book: { to: string[]; cc: string[]; bcc: string[] }): string {
  const parts: string[] = [];
  if (book.to.length) parts.push(book.to.join(", "));
  if (book.cc.length) parts.push(`Cc ${book.cc.join(", ")}`);
  if (book.bcc.length) parts.push(`Bcc ${book.bcc.join(", ")}`);
  return parts.length ? parts.join("\n") : "Edit recipients";
}
