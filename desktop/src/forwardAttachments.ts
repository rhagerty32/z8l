import type { Attachment } from "./types";

/**
 * A forward quotes the source letters. Original files stay on those letters.
 * Only files the user added to the forward draft go out with the send.
 */
export function forwardSendAttachments(draftFiles: Attachment[]): Attachment[] {
  return draftFiles.map((file) => ({ ...file, id: crypto.randomUUID() }));
}
