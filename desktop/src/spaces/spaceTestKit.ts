import type { Conversation, Message } from "../types";
import type { Space, SpaceRules } from "./spaceTypes";
import { emptyBackfill, emptyRules } from "./spaceTypes.ts";

/** Test fixtures shared by the Spaces tests. Not imported by the app. */
export const ME = "me@gmail.com";

export function conv(id: string, over: Partial<Conversation> = {}): Conversation {
  return {
    id,
    accountID: "a",
    mailbox: "inbox",
    inboxTab: null,
    subject: `Subject ${id}`,
    participantEmails: [],
    lastMessageAt: "2026-12-08T17:00:00.000Z",
    unread: false,
    localTitle: null,
    pinnedAt: null,
    ...over,
  };
}

export function msg(id: string, conversationID: string, from: string, to: string[], sentAt: string, body = "", over: Partial<Message> = {}): Message {
  return { id, conversationID, from, recipientEmails: to, sentAt, body, attachments: [], ...over };
}

export function rules(over: Partial<SpaceRules> = {}): SpaceRules {
  return { ...emptyRules(), ...over };
}

export function space(over: Partial<Space> = {}): Space {
  return {
    id: "6f1d1c2e-4a7b-4c3d-9e8f-0a1b2c3d4e5f",
    name: "EPGS",
    description: "",
    thumb: { kind: "monogram" },
    rules: rules({ domains: ["evolutionpgs.com"] }),
    muted: [],
    pins: [],
    closedLoops: [],
    note: "",
    offlineAttachments: false,
    createdAt: 1_000,
    updatedAt: 2_000,
    backfill: emptyBackfill(),
    ...over,
  };
}
