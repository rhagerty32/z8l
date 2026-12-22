import {
  composeDraftShouldSync,
  draftHasUserContent,
  gmailDraftPayloadHasUserContent,
  replyDraftShouldSync,
} from "../electron/draftUserContent.ts";
import { configuredSignatureTexts } from "./draftSignatures.ts";

export {
  BLANK_GMAIL_DRAFT_ERROR,
  composeDraftShouldSync,
  draftHasUserContent,
  gmailDraftPayloadHasUserContent,
  isBlankGmailDraftError,
  replyDraftShouldSync,
} from "../electron/draftUserContent.ts";

export function draftHasUserBody(html: string): boolean {
  return draftHasUserContent(html, configuredSignatureTexts());
}

export function replyBodyShouldSync(html: string, attachmentCount: number): boolean {
  return replyDraftShouldSync(html, attachmentCount, configuredSignatureTexts());
}

export function composeBodyShouldSync(draft: { body?: string; attachments?: readonly unknown[] | null }): boolean {
  return composeDraftShouldSync(draft, configuredSignatureTexts());
}

export function gmailPayloadHasUserBody(input: {
  text?: string;
  html?: string;
  attachments?: readonly unknown[] | null;
}): boolean {
  return gmailDraftPayloadHasUserContent(input, configuredSignatureTexts());
}
