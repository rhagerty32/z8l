import { useEffect, useState } from "react";
import { patchAppPrefs, useAppPrefs } from "../appPrefs";
import {
  BACKFILL_DAY_CHOICES,
  BACKFILL_THREAD_CHOICES,
  backfillEstimate,
  backfillWire,
  threadsPerWeek,
  type BackfillPref,
} from "../backfillPlan";
import { desktopAPI } from "../desktopApi";
import { hiddenCategoryTabs } from "../hiddenNotice";
import { listPrefixKey } from "../olderMail";
import type { AppState } from "../store";

type MailUsage = { threads: number; messages: number; bytes: number };

function useMailUsage(refresh: number): MailUsage | null {
  const [usage, setUsage] = useState<MailUsage | null>(null);
  useEffect(() => {
    const read = desktopAPI()?.mailUsage;
    if (!read) return;
    let cancel = false;
    void read()
      .then((next) => {
        if (!cancel && next && Number.isFinite(next.bytes)) setUsage(next);
      })
      .catch(() => {
        /* The window restarts when the main process picks up this call. */
      });
    return () => {
      cancel = true;
    };
  }, [refresh]);
  return usage;
}

function compactTime(seconds: number): string {
  if (seconds < 90) return "1 min";
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `${hours} hr`;
  return `${Math.round(hours / 24)} days`;
}

function sameBackfill(a: BackfillPref, b: BackfillPref): boolean {
  if (a.mode !== b.mode) return false;
  if (a.mode === "threads" && b.mode === "threads") return a.threads === b.threads;
  return a.mode === "days" && b.mode === "days" && a.days === b.days;
}

function compactSize(bytes: number): string {
  if (bytes < 900_000) return "< 1 MB";
  const mb = Math.round(bytes / 1_000_000);
  if (mb < 1000) return `${mb} MB`;
  return `${(mb / 1000).toFixed(1)} GB`;
}

export function SettingsBackfill({ state }: { state: AppState }) {
  const prefs = useAppPrefs();
  const saved = prefs.backfill;
  const [pref, setPref] = useState(saved);
  const savedKey = saved.mode === "threads" ? `threads:${saved.threads}` : `days:${saved.days}`;
  useEffect(() => {
    setPref(saved);
  }, [savedKey]);
  const dirty = !sameBackfill(pref, saved);
  const [usageTick, setUsageTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setUsageTick((tick) => tick + 1), 4_000);
    return () => window.clearInterval(id);
  }, []);
  const usage = useMailUsage(usageTick + state.conversations.length);
  const storedThreads = usage?.threads ?? state.conversations.length;
  const storedMessages =
    usage?.messages ?? state.conversations.reduce((sum, conversation) => sum + (conversation.messageCount ?? 0), 0);
  const key = listPrefixKey(state.nav, hiddenCategoryTabs(prefs.sidebarItems));
  const have = key ? (state.listPrefixes?.[key]?.length ?? 0) : 0;
  const times = state.conversations.map((conversation) => Date.parse(conversation.lastMessageAt));
  const now = Date.now();
  const wire = backfillWire(pref, have, times, now);
  const estimate = backfillEstimate(wire, have);
  const rate = threadsPerWeek(times);
  const ids = key ? state.listPrefixes?.[key] : undefined;
  const want = ids ? new Set(ids) : null;
  let oldest: number | null = null;
  if (want) {
    for (const conversation of state.conversations) {
      if (!conversation.gmailThreadID || !want.has(conversation.gmailThreadID)) continue;
      const at = Date.parse(conversation.lastMessageAt);
      if (!Number.isFinite(at)) continue;
      if (oldest == null || at < oldest) oldest = at;
    }
  }
  const allTime = pref.mode === "days" && pref.days == null;
  const reachedDate =
    pref.mode === "days" && pref.days != null && oldest != null && oldest <= now - pref.days * 24 * 60 * 60 * 1000;
  const reachedCount = pref.mode === "threads" && have >= pref.threads;
  const detail = allTime
    ? "Downloads until Gmail runs out of older mail."
    : reachedCount
      ? "This list already has that many threads."
      : reachedDate
        ? "This list already goes back that far."
        : pref.mode === "days" && rate == null
          ? "Not enough mail is stored yet to estimate that far back. The download stops when the list reaches that date."
          : "The download stops when the list reaches that date.";

  const byCount = pref.mode === "threads";
  const limitLabel = byCount ? "Stop after this many threads" : "Go back this far";

  return (
    <section className="account-settings-well" data-settings-find="backfill">
      <div className="account-settings-section-head">
        <h3 className="account-settings-kicker">Older mail</h3>
        <p className="account-settings-note">
          How far back to download the list you're viewing. A message older than a week keeps a short preview until you
          open it.
        </p>
      </div>
      <p className="backfill-stored">
        <strong>{storedMessages.toLocaleString("en-US")}</strong> emails
        <span aria-hidden>·</span>
        <strong>{storedThreads.toLocaleString("en-US")}</strong> threads
        <span aria-hidden>·</span>
        <strong>{usage ? compactSize(usage.bytes) : "—"}</strong> on this Mac
      </p>
      <div className="backfill-limit">
        <div className="backfill-limit-head">
          <span id="backfill-limit-label">{limitLabel}</span>
          <div className="pref-segment" role="radiogroup" aria-label="How to measure older mail">
            <button
              type="button"
              role="radio"
              aria-checked={byCount}
              className={byCount ? "is-active" : undefined}
              onClick={() => setPref(byCount ? pref : { mode: "threads", threads: 5_000 })}
            >
              Count
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={!byCount}
              className={byCount ? undefined : "is-active"}
              onClick={() => setPref(byCount ? { mode: "days", days: 365 } : pref)}
            >
              Date
            </button>
          </div>
        </div>
        <div
          className={byCount ? "backfill-choices" : "backfill-choices is-time"}
          role="radiogroup"
          aria-labelledby="backfill-limit-label"
        >
          {byCount
            ? BACKFILL_THREAD_CHOICES.map((threads) => (
                <button
                  key={threads}
                  type="button"
                  role="radio"
                  aria-checked={pref.threads === threads}
                  className={pref.threads === threads ? "backfill-choice is-on" : "backfill-choice"}
                  onClick={() => setPref({ mode: "threads", threads })}
                >
                  {threads.toLocaleString("en-US")}
                </button>
              ))
            : BACKFILL_DAY_CHOICES.map((choice) => (
                <button
                  key={choice.label}
                  type="button"
                  role="radio"
                  aria-checked={pref.days === choice.days}
                  className={pref.days === choice.days ? "backfill-choice is-on" : "backfill-choice"}
                  onClick={() => setPref({ mode: "days", days: choice.days })}
                >
                  {choice.label}
                </button>
              ))}
        </div>
      </div>
      {estimate ? (
        <p className="backfill-forecast">
          <span>Still to download</span>
          <strong>
            {estimate.additional.toLocaleString("en-US")} {estimate.additional === 1 ? "thread" : "threads"}
          </strong>
          <span aria-hidden>·</span>
          <strong>{compactTime(estimate.seconds)}</strong>
          <span aria-hidden>·</span>
          <strong>{compactSize(estimate.bytes)}</strong>
        </p>
      ) : (
        <p className="account-settings-note">{detail}</p>
      )}
      <div className="backfill-apply">
        <button
          className={dirty ? "primary-chip" : "settings-save"}
          type="button"
          disabled={!dirty}
          onClick={() => patchAppPrefs({ backfill: pref })}
        >
          Apply
        </button>
      </div>
    </section>
  );
}
