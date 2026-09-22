import { useEffect, useMemo, useSyncExternalStore } from "react";
import {
  bodyHash,
  computeUnreadMessageIDs,
  highPriority,
  insightUsable,
  messageExcerpt,
  orderThreadMessages,
  rankInsight,
  toneLabel,
  type JevInsight,
  type JevTone,
  type ThreadOrderMode,
} from "../electron/jevCore";
import type { JevClassifyPayload } from "./desktopApi";
import { desktopAPI } from "./desktopApi";
import { hasOpenedUnread, openedUnreadIds, rememberOpenedUnread } from "./jevFocus";
import type { Conversation, Message } from "./types";

export type JevChip = {
  tone: JevTone;
  label: string;
  high: boolean;
};

const listeners = new Set<() => void>();
let insights = new Map<string, JevInsight>();
let configured: boolean | null = null;
let configuredVersion = 0;

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function useJevSnapshot() {
  return useSyncExternalStore(
    subscribe,
    () => insights,
    () => insights,
  );
}

function useConfiguredFlag() {
  return useSyncExternalStore(
    subscribe,
    () => configuredVersion,
    () => configuredVersion,
  );
}

function putInsights(next: JevInsight[]) {
  if (!next.length) return;
  const copy = new Map(insights);
  let changed = false;
  for (const insight of next) {
    const prev = copy.get(insight.messageId);
    if (
      prev &&
      prev.bodyHash === insight.bodyHash &&
      prev.tone === insight.tone &&
      prev.priority === insight.priority &&
      prev.needsReply === insight.needsReply &&
      prev.toneConfidence === insight.toneConfidence &&
      prev.priorityConfidence === insight.priorityConfidence
    ) {
      continue;
    }
    copy.set(insight.messageId, insight);
    changed = true;
  }
  if (!changed) return;
  insights = copy;
  emit();
}

function setConfigured(value: boolean) {
  if (configured === value) return;
  configured = value;
  configuredVersion += 1;
  emit();
}

function unreadIdsFor(conversation: Conversation, messages: Message[], selfEmail: string | null): string[] {
  if (!hasOpenedUnread(conversation.id)) {
    rememberOpenedUnread(conversation.id, computeUnreadMessageIDs(conversation, messages, selfEmail));
  }
  return openedUnreadIds(conversation.id);
}

function insightFor(message: Message, cache: Map<string, JevInsight>): JevInsight | null {
  const excerpt = messageExcerpt(message);
  if (!excerpt) return null;
  const insight = cache.get(message.id);
  if (!insight || insight.bodyHash !== bodyHash(excerpt)) return null;
  return insight;
}

export function useThreadJev(input: {
  conversation: Conversation;
  messages: Message[];
  selfEmail: string | null;
  subject: string;
  enabled: boolean;
  mode: ThreadOrderMode;
  settingsOpen: boolean;
}) {
  const cache = useJevSnapshot();
  useConfiguredFlag();
  const { conversation, messages, selfEmail, subject, enabled, mode, settingsOpen } = input;
  const unreadIds = unreadIdsFor(conversation, messages, selfEmail);
  const unreadKey = unreadIds.join("\n");
  const self = selfEmail?.trim().toLowerCase() ?? "";

  const targetKey = useMemo(() => {
    const want = new Set(unreadIds);
    return messages
      .filter((message) => {
        if (!want.has(message.id) || message.isDraft) return false;
        if (self && message.from.trim().toLowerCase() === self) return false;
        return Boolean(messageExcerpt(message));
      })
      .map((message) => `${message.id}:${message.from}:${bodyHash(messageExcerpt(message))}`)
      .join("|");
  }, [messages, unreadKey, self]);

  useEffect(() => {
    if (!enabled || !targetKey) return;
    const api = desktopAPI();
    if (!api?.jevClassify || !api.jevCached) {
      setConfigured(false);
      return;
    }
    const want = new Set(unreadIds);
    const payload: JevClassifyPayload = {
      selfEmail: selfEmail ?? undefined,
      messages: messages
        .filter((message) => want.has(message.id) && !message.isDraft)
        .filter((message) => !self || message.from.trim().toLowerCase() !== self)
        .filter((message) => Boolean(messageExcerpt(message)))
        .map((message) => ({
          messageId: message.id,
          from: message.from,
          subject,
          body: message.body,
          htmlBody: message.htmlBody,
          quotedBody: message.quotedBody,
          signatureBody: message.signatureBody,
          sentByMe: false,
        })),
    };
    if (!payload.messages.length) return;
    let cancelled = false;
    void (async () => {
      try {
        const cached = await api.jevCached!(payload);
        if (cancelled) return;
        setConfigured(cached.configured);
        if (cached.configured) putInsights(cached.insights);
        if (!cached.configured) return;
        const fresh = await api.jevClassify!(payload);
        if (cancelled) return;
        setConfigured(fresh.configured);
        if (fresh.configured) putInsights(fresh.insights);
      } catch {
        /* Opening mail never waits on Jev. Cached chips stay if we already had them. */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, conversation.id, subject, targetKey, settingsOpen, selfEmail]);

  const showChips = enabled && configured === true;
  const ranked = useMemo(() => {
    const map = new Map<string, { usable: boolean; rank: number }>();
    if (!showChips) return map;
    for (const message of messages) {
      const insight = insightFor(message, cache);
      if (!insight) continue;
      map.set(message.id, { usable: insightUsable(insight), rank: rankInsight(insight) });
    }
    return map;
  }, [cache, messages, showChips]);

  const ordered = useMemo(
    () => orderThreadMessages(messages, new Set(unreadIds), ranked, showChips ? mode : "chronological"),
    [messages, unreadKey, ranked, mode, showChips],
  );

  const chipFor = (message: Message): JevChip | null => {
    if (!showChips || !unreadIds.includes(message.id)) return null;
    const insight = insightFor(message, cache);
    if (!insight || !insightUsable(insight)) return null;
    return { tone: insight.tone, label: toneLabel(insight.tone), high: highPriority(insight) };
  };

  return {
    messages: ordered.messages,
    reordered: ordered.reordered,
    unreadCount: unreadIds.length,
    configured,
    chipFor,
  };
}
