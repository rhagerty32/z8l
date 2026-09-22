import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import {
  bodyHash,
  cacheHit,
  computeUnreadMessageIDs,
  highPriority,
  insightForMessage,
  insightUsable,
  isJevClassifiable,
  jevChipVisible,
  latestPerSender,
  messageExcerpt,
  orderThreadMessages,
  rankInsight,
  toneLabel,
  type JevInsight,
  type JevTone,
  type ThreadOrderMode,
} from "../electron/jevCore";
import type { JevClassifyMessage, JevClassifyPayload } from "./desktopApi";
import { desktopAPI } from "./desktopApi";
import { hasOpenedUnread, openedUnreadIds, rememberOpenedUnread } from "./jevFocus";
import type { Conversation, Message } from "./types";
import { isUiPreviewEnv, jevPreviewMode } from "./uiPreview";

export { isJevClassifiable } from "../electron/jevCore";

/** Sample tones for UI preview fixtures (message ids from fixtures.ts). */
const PREVIEW_INSIGHTS: Record<
  string,
  { tone: JevTone; priority: number; needsReply: number }
> = {
  o6: { tone: "urgent", priority: 2.6, needsReply: 0.92 },
  o8: { tone: "positive", priority: 0.4, needsReply: 0.18 },
  o9: { tone: "urgent", priority: 2.7, needsReply: 0.9 },
  s1: { tone: "neutral", priority: 1.1, needsReply: 0.72 },
  s2: { tone: "frustrated", priority: 2.3, needsReply: 0.88 },
};

function seedUiPreviewInsights(messages: Message[], mode: ReturnType<typeof jevPreviewMode>) {
  if (mode === "off") {
    setConfigured(false);
    if (classifying.size) markClassifying([...classifying], false);
    return;
  }
  setConfigured(true);
  const pendingIds = messages
    .filter((message) => PREVIEW_INSIGHTS[message.id] && messageExcerpt(message))
    .map((message) => message.id);
  if (mode === "pending") {
    if (classifying.size) markClassifying([...classifying], false);
    if (pendingIds.length) markClassifying(pendingIds, true);
    return;
  }
  if (classifying.size) markClassifying([...classifying], false);
  const next: JevInsight[] = [];
  for (const message of messages) {
    const sample = PREVIEW_INSIGHTS[message.id];
    if (!sample) continue;
    const excerpt = messageExcerpt(message);
    if (!excerpt) continue;
    next.push({
      messageId: message.id,
      bodyHash: bodyHash(excerpt),
      tone: sample.tone,
      toneConfidence: 0.92,
      priority: sample.priority,
      priorityConfidence: 0.9,
      needsReply: sample.needsReply,
      model: "jev-preview",
      classifiedAt: new Date().toISOString(),
    });
  }
  if (next.length) putInsights(next);
}

export type JevChip = {
  tone: JevTone;
  label: string;
  high: boolean;
};

const listeners = new Set<() => void>();
const messageListeners = new Map<string, Set<() => void>>();
let insights = new Map<string, JevInsight>();
let configured: boolean | null = null;
let configuredVersion = 0;
let classifying = new Set<string>();
let classifyingCounts = new Map<string, number>();
let requestedIds = new Set<string>();

type JevMessageUi = {
  chip: JevChip | null;
  classifying: boolean;
};

const EMPTY_MESSAGE_UI: JevMessageUi = { chip: null, classifying: false };
const messageUiCache = new Map<string, { sig: string; ui: JevMessageUi }>();

function emit() {
  for (const listener of listeners) listener();
}

function emitMessage(id: string) {
  messageListeners.get(id)?.forEach((listener) => listener());
}

function emitAllMessages() {
  for (const set of messageListeners.values()) {
    for (const listener of set) listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function subscribeMessage(id: string, listener: () => void) {
  let set = messageListeners.get(id);
  if (!set) {
    set = new Set();
    messageListeners.set(id, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) messageListeners.delete(id);
  };
}

function useConfiguredFlag() {
  return useSyncExternalStore(
    subscribe,
    () => configuredVersion,
    () => configuredVersion,
  );
}

function chipFromInsight(insight: JevInsight | null, requested: boolean, enabled: boolean): JevChip | null {
  if (!insight) return null;
  if (!jevChipVisible({ enabled, configured, requested, usable: insightUsable(insight) })) return null;
  return { tone: insight.tone, label: toneLabel(insight.tone), high: highPriority(insight) };
}

function messageUiSig(message: Message, enabled: boolean): string {
  const requested = requestedIds.has(message.id);
  const busy = classifying.has(message.id);
  const excerpt = messageExcerpt(message);
  const insight = insightFor(message, insights, busy || requested);
  return [
    enabled ? 1 : 0,
    configured,
    busy ? 1 : 0,
    requested ? 1 : 0,
    insight?.tone ?? "",
    insight?.priority ?? "",
    insight?.needsReply ?? "",
    insight?.toneConfidence ?? "",
    insight?.priorityConfidence ?? "",
    insight?.bodyHash ?? "",
    excerpt ? bodyHash(excerpt) : "",
  ].join("|");
}

function getMessageUi(message: Message, enabled: boolean): JevMessageUi {
  const sig = messageUiSig(message, enabled);
  const prev = messageUiCache.get(message.id);
  if (prev?.sig === sig) return prev.ui;
  const requested = requestedIds.has(message.id);
  const busy = classifying.has(message.id);
  const insight = insightFor(message, insights, busy || requested);
  const chip = chipFromInsight(insight, requested, enabled);
  const prevChip = prev?.ui.chip;
  const stableChip =
    chip && prevChip && chip.tone === prevChip.tone && chip.label === prevChip.label && chip.high === prevChip.high
      ? prevChip
      : chip;
  const ui: JevMessageUi =
    !stableChip && !busy
      ? EMPTY_MESSAGE_UI
      : { chip: stableChip, classifying: busy };
  messageUiCache.set(message.id, { sig, ui });
  return ui;
}

/** Chip + pending state for one bubble — does not rerender the rest of the thread. */
export function useJevMessageUi(message: Message, enabled: boolean): JevMessageUi {
  return useSyncExternalStore(
    (listener) => subscribeMessage(message.id, listener),
    () => getMessageUi(message, enabled),
    () => EMPTY_MESSAGE_UI,
  );
}

function orderFingerprint(
  messages: Message[],
  unreadIds: string[],
  mode: ThreadOrderMode,
  showChips: boolean,
): string {
  if (!showChips || mode === "chronological") {
    return `0:${messages.map((message) => message.id).join("|")}`;
  }
  const ranked = new Map<string, { usable: boolean; rank: number }>();
  for (const message of messages) {
    const insight = insightFor(message, insights, classifying.has(message.id) || requestedIds.has(message.id));
    if (!insight) continue;
    ranked.set(message.id, { usable: insightUsable(insight), rank: rankInsight(insight) });
  }
  const ordered = orderThreadMessages(messages, new Set(unreadIds), ranked, mode);
  return `${ordered.reordered ? 1 : 0}:${ordered.messages.map((message) => message.id).join("|")}`;
}

function putInsights(next: JevInsight[]) {
  if (!next.length) return;
  const copy = new Map(insights);
  const changedIds: string[] = [];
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
    changedIds.push(insight.messageId);
  }
  if (!changedIds.length) return;
  insights = copy;
  emit();
  for (const id of changedIds) emitMessage(id);
}

function setConfigured(value: boolean) {
  if (configured === value) return;
  configured = value;
  configuredVersion += 1;
  emit();
  emitAllMessages();
}

function markClassifying(ids: string[], on: boolean) {
  const counts = new Map(classifyingCounts);
  const changedIds: string[] = [];
  for (const id of ids) {
    const prev = counts.get(id) ?? 0;
    const next = on ? prev + 1 : Math.max(0, prev - 1);
    if (next === prev) continue;
    changedIds.push(id);
    if (next === 0) counts.delete(id);
    else counts.set(id, next);
  }
  if (!changedIds.length) return;
  classifyingCounts = counts;
  classifying = new Set(counts.keys());
  for (const id of changedIds) emitMessage(id);
}

function unreadIdsFor(conversation: Conversation, messages: Message[], selfEmail: string | null): string[] {
  if (hasOpenedUnread(conversation.id)) return openedUnreadIds(conversation.id);
  if (!messages.length) return [];
  rememberOpenedUnread(conversation.id, computeUnreadMessageIDs(conversation, messages, selfEmail));
  return openedUnreadIds(conversation.id);
}

function insightFor(message: Message, cache: Map<string, JevInsight>, holdStale = false): JevInsight | null {
  return insightForMessage(message, cache, { holdStale });
}

function hasMatchingUsableInsight(message: Message): boolean {
  const excerpt = messageExcerpt(message);
  if (!excerpt) return false;
  const insight = insights.get(message.id);
  return Boolean(insight && cacheHit(insight, message.id, bodyHash(excerpt)) && insightUsable(insight));
}

function markRequested(id: string) {
  if (requestedIds.has(id)) return;
  requestedIds = new Set(requestedIds);
  requestedIds.add(id);
  emitMessage(id);
}

function payloadMessages(list: Message[], subject: string, force = false): JevClassifyMessage[] {
  return list.filter(isJevClassifiable).map((message) => ({
    messageId: message.id,
    from: message.from,
    subject,
    excerpt: messageExcerpt(message),
    body: message.body,
    htmlBody: message.htmlBody,
    quotedBody: message.quotedBody,
    signatureBody: message.signatureBody,
    sentByMe: false,
    force,
  }));
}

async function runClassify(payload: JevClassifyPayload): Promise<boolean> {
  const api = desktopAPI();
  if (!api?.jevClassify || !api.jevCached) {
    setConfigured(false);
    return false;
  }
  const ids = payload.messages.map((item) => item.messageId);
  console.log("[z8l] Jev classify IPC", { ids, force: Boolean(payload.force), count: ids.length });
  const cached = await api.jevCached(payload);
  setConfigured(cached.configured);
  if (cached.configured) putInsights(cached.insights);
  if (!cached.configured) return false;
  const fresh = await api.jevClassify(payload);
  setConfigured(fresh.configured);
  if (fresh.configured) putInsights(fresh.insights);
  console.log("[z8l] Jev classify result", {
    ids,
    configured: fresh.configured,
    insights: fresh.insights.length,
    offline: fresh.offline,
  });
  return fresh.configured;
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
  useConfiguredFlag();
  const { conversation, messages, selfEmail, subject, enabled, mode, settingsOpen } = input;
  const unreadIds = unreadIdsFor(conversation, messages, selfEmail);
  const unreadKey = unreadIds.join("\n");
  const showChips = enabled && configured === true;
  const orderKey = useSyncExternalStore(
    subscribe,
    () => orderFingerprint(messages, unreadIds, showChips ? mode : "chronological", showChips),
    () => "",
  );
  const targets = useMemo(() => latestPerSender(messages, isJevClassifiable), [messages]);

  const targetKey = useMemo(
    () =>
      targets
        .map((message) => `${message.id}:${message.from}:${bodyHash(messageExcerpt(message))}`)
        .join("|"),
    [targets],
  );

  const targetsRef = useRef(targets);
  targetsRef.current = targets;

  useEffect(() => {
    if (!enabled) return;
    if (!isUiPreviewEnv()) return;
    const api = desktopAPI();
    if (api?.jevClassify && api.jevCached) return;
    seedUiPreviewInsights(messages, jevPreviewMode());
  }, [enabled, messages, conversation.id]);

  useEffect(() => {
    if (!enabled) return;
    const api = desktopAPI();
    if (!api?.jevClassify || !api.jevCached) {
      if (!isUiPreviewEnv()) setConfigured(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        if (api.jevStatus) {
          const status = await api.jevStatus();
          if (cancelled) return;
          setConfigured(status.configured);
          if (!status.configured) return;
        }
        if (!targetKey) return;
        const payload: JevClassifyPayload = {
          selfEmail: selfEmail ?? undefined,
          messages: payloadMessages(targetsRef.current, subject),
        };
        const pendingIds = payload.messages
          .map((item) => item.messageId)
          .filter((id) => {
            const message = targetsRef.current.find((entry) => entry.id === id);
            return !message || !hasMatchingUsableInsight(message);
          });
        if (pendingIds.length) markClassifying(pendingIds, true);
        try {
          if (cancelled) return;
          await runClassify(payload);
        } finally {
          if (pendingIds.length) markClassifying(pendingIds, false);
        }
      } catch {
        /* Opening mail never waits on Jev. Cached chips stay if we already had them. */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, conversation.id, subject, targetKey, settingsOpen, selfEmail]);

  const classifyMessage = useCallback(
    (message: Message) => {
      if (!enabled) return;
      if (configured === false) return;
      if (!isJevClassifiable(message) || message.isDraft || !messageExcerpt(message)) {
        console.log("[z8l] Jev classify skip", {
          messageId: message.id,
          reason: message.isDraft ? "draft" : "empty-excerpt",
        });
        return;
      }
      if (hasMatchingUsableInsight(message)) {
        console.log("[z8l] Jev classify skip", { messageId: message.id, reason: "usable-insight" });
        return;
      }
      if (classifying.has(message.id)) return;
      markRequested(message.id);
      const payload: JevClassifyPayload = {
        selfEmail: selfEmail ?? undefined,
        messages: payloadMessages([message], subject),
      };
      const ids = payload.messages.map((item) => item.messageId);
      if (!ids.length) return;
      markClassifying(ids, true);
      void (async () => {
        try {
          const api = desktopAPI();
          if (api?.jevStatus) {
            const status = await api.jevStatus();
            setConfigured(status.configured);
            if (!status.configured) {
              console.log("[z8l] Jev classify skip", { messageId: message.id, reason: "no-key" });
              return;
            }
          }
          const ok = await runClassify(payload);
          if (!ok) {
            console.log("[z8l] Jev classify skip", { messageId: message.id, reason: "unconfigured" });
          }
        } catch (error) {
          console.warn("[z8l] Jev classify failed", error);
        } finally {
          markClassifying(ids, false);
        }
      })();
    },
    [enabled, selfEmail, subject],
  );

  const ranked = useMemo(() => {
    const map = new Map<string, { usable: boolean; rank: number }>();
    if (!showChips) return map;
    for (const message of messages) {
      const insight = insightFor(message, insights, classifying.has(message.id) || requestedIds.has(message.id));
      if (!insight) continue;
      map.set(message.id, { usable: insightUsable(insight), rank: rankInsight(insight) });
    }
    return map;
  }, [orderKey, messages, showChips]);

  const ordered = useMemo(
    () => orderThreadMessages(messages, new Set(unreadIds), ranked, showChips ? mode : "chronological"),
    [messages, unreadKey, ranked, mode, showChips],
  );

  return {
    messages: ordered.messages,
    reordered: ordered.reordered,
    unreadCount: unreadIds.length,
    classifiableCount: targets.length,
    configured,
    classifyMessage,
  };
}
