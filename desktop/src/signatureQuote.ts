const QUOTE_LINE = /^(On .{8,240}wrote:|-----Original Message-----|Begin forwarded message:|From:\s.+)$/i;

/**
 * Drop quoted history that older builds copied into a message's stored signature. Same rule as the
 * main process (electron/contactSignature.ts).
 */
export function cutAtQuote(signature: string): string {
  const lines = signature.split("\n");
  const cut = lines.findIndex((line, index) => index > 0 && QUOTE_LINE.test(line.trim()));
  return (cut < 0 ? lines : lines.slice(0, cut)).join("\n").trim();
}
