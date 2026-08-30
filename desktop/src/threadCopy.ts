export function copyStamp(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: "numeric",
    day: "numeric",
    year: "2-digit",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatCopiedMessage(name: string, sentAt: string, body: string): string {
  const header = `${name} — ${copyStamp(sentAt)}`;
  const text = body.trim();
  return text ? `${header}\n${text}` : header;
}

export function formatCopiedTranscript(
  entries: { name: string; sentAt: string; body: string }[],
): string {
  return entries.map((entry) => formatCopiedMessage(entry.name, entry.sentAt, entry.body)).join("\n\n");
}

export function selectionTouchesNode(sel: Selection, node: Node): boolean {
  for (let i = 0; i < sel.rangeCount; i++) {
    try {
      if (sel.getRangeAt(i).intersectsNode(node)) return true;
    } catch {
      /* Range.intersectsNode throws if the node is detached */
    }
  }
  return false;
}

export function messageIdsTouchingSelection(root: HTMLElement, sel: Selection): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  root.querySelectorAll<HTMLElement>("[data-message-id]").forEach((row) => {
    const id = row.dataset.messageId;
    if (!id || seen.has(id)) return;
    if (!selectionTouchesNode(sel, row)) return;
    seen.add(id);
    ids.push(id);
  });
  return ids;
}

export function selectionIsInsideMessageText(root: HTMLElement, sel: Selection, messageID: string): boolean {
  const row = root.querySelector(`[data-message-id="${CSS.escape(messageID)}"]`);
  if (!row) return false;
  const texts = [...row.querySelectorAll(".bubble-body, .bubble-quote")];
  if (texts.length === 0) return false;
  for (let i = 0; i < sel.rangeCount; i++) {
    const ancestor = sel.getRangeAt(i).commonAncestorContainer;
    const el = ancestor instanceof Element ? ancestor : ancestor.parentElement;
    if (!el) return false;
    if (!texts.some((node) => node === el || node.contains(el))) return false;
  }
  return true;
}

export function selectNodeContents(root: HTMLElement) {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.selectNodeContents(root);
  sel.removeAllRanges();
  sel.addRange(range);
}
