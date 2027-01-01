import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Cpu, HardDrive, Search, Send, Timer } from "lucide-react";
import type { AdvancedStats, StatPoint } from "../../electron/advancedStatsTypes.ts";
import { desktopAPI, type StoragePruneView } from "../desktopApi";
import { PrefSwitch } from "./SettingsGeneral";
import { InfoTip } from "./InfoTip";
import { StatsBarChart, StatsLineChart, StatsPieChart } from "./StatsBarChart";

/**
 * Advanced stats: a hub at the bottom of Stats for nerds, one dedicated
 * page per topic (Labs hub pattern). All figures are computed in the main
 * process from local data only; see electron/advancedStats.ts. The fetch
 * waits until the hub scrolls into view so opening Stats stays instant,
 * and the result is cached here for the life of the settings page.
 */

export type AdvancedPage = "response" | "storage" | "search" | "ai" | "sending";

const PAGES: {
  id: AdvancedPage;
  title: string;
  detail: string;
  pageDetail: string;
  icon: typeof Timer;
  status: (stats: AdvancedStats) => string;
}[] = [
  {
    id: "response",
    title: "Response time",
    detail: "How fast you reply, inbox-zero streaks, and your oldest unread mail.",
    pageDetail: "Paired inside each thread, from mail stored on this Mac.",
    icon: Timer,
    status: (s) => (s.response.medianMs != null ? `${fmtDuration(s.response.medianMs)} median` : "No replies yet"),
  },
  {
    id: "storage",
    title: "Storage in depth",
    detail: "Databases, search index, models, blobs, and caches — byte by byte.",
    pageDetail: "Everything z8l keeps on this Mac, and where it sits.",
    icon: HardDrive,
    status: (s) => fmtBytes(s.storage.totalBytes),
  },
  {
    id: "search",
    title: "Search & clicks",
    detail: "Queries, clicked results, rank, and who you open from search.",
    pageDetail: "Click feedback never leaves this Mac.",
    icon: Search,
    status: (s) => `${fmtCount(s.search.clicks)} clicks`,
  },
  {
    id: "ai",
    title: "AI usage",
    detail: "Summaries, drafted replies, and dictation on this Mac.",
    pageDetail: "On-device AI only. Nothing is uploaded.",
    icon: Cpu,
    status: (s) => `${fmtCount(s.ai.summaries)} summaries`,
  },
  {
    id: "sending",
    title: "Sending",
    detail: "Undo rate, scheduled sends, and how long sends take to land.",
    pageDetail: "The undo-send pipeline, measured locally.",
    icon: Send,
    status: (s) => (s.sending.undoPct != null ? `${s.sending.undoPct}% undone` : `${fmtCount(s.sending.sentTotal)} sent`),
  },
];

function fmtCount(value: number): string {
  return value.toLocaleString("en-US");
}

export function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = units[0]!;
  for (const next of units.slice(1)) {
    if (value < 1024) break;
    value /= 1024;
    unit = next;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${unit}`;
}

export function fmtDuration(ms: number | null): string {
  if (ms == null || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = ms / 1000;
  if (seconds < 90) return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)}s`;
  const minutes = seconds / 60;
  if (minutes < 90) return `${minutes < 10 ? minutes.toFixed(1) : Math.round(minutes)}m`;
  const hours = minutes / 60;
  if (hours < 48) return `${hours < 10 ? hours.toFixed(1) : Math.round(hours)}h`;
  const days = hours / 24;
  return `${days < 10 ? days.toFixed(1) : Math.round(days)}d`;
}

function fmtDate(at: number | null): string {
  if (at == null) return "—";
  return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function fmtPct(value: number | null): string {
  return value == null ? "—" : `${value}%`;
}

/** Fetch once, when the hub first scrolls into view. */
export function useAdvancedStats(accountEmail: string, preview = false) {
  const [stats, setStats] = useState<AdvancedStats | null>(null);
  const [failed, setFailed] = useState(false);
  const hubRef = useRef<HTMLDivElement>(null);
  const requested = useRef(false);
  useEffect(() => {
    const node = hubRef.current;
    if (!node || (!accountEmail && !preview)) return;
    const pull = () => {
      if (requested.current) return;
      requested.current = true;
      const read = desktopAPI()?.advancedStats;
      if (!read) {
        setFailed(true);
        return;
      }
      void read(accountEmail)
        .then((next) => {
          if (next && typeof next === "object") setStats(next);
          else setFailed(true);
        })
        .catch(() => setFailed(true));
    };
    if (typeof IntersectionObserver === "undefined") {
      pull();
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          pull();
          observer.disconnect();
        }
      },
      { rootMargin: "240px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [accountEmail, preview]);
  return { stats, failed, hubRef };
}

export function AdvancedHub({
  stats,
  failed,
  hubRef,
  onOpen,
}: {
  stats: AdvancedStats | null;
  failed: boolean;
  hubRef: React.RefObject<HTMLDivElement | null>;
  onOpen: (page: AdvancedPage) => void;
}) {
  return (
    <section className="stats-block" ref={hubRef}>
      <h3>
        Advanced stats
        <InfoTip text="Computed on this Mac from local mail, the search index, and local counters. Nothing is uploaded." />
      </h3>
      {failed ? <p className="stats-caption">Advanced stats are not available in this build.</p> : null}
      <div className="labs-group" style={{ marginTop: 0, maxWidth: "none" }}>
        {PAGES.map((page) => {
          const Icon = page.icon;
          return (
            <button key={page.id} type="button" className="labs-row" data-advanced-row={page.id} onClick={() => onOpen(page.id)}>
              <span className="labs-row-icon" aria-hidden>
                <Icon size={16} strokeWidth={1.75} />
              </span>
              <span className="labs-row-copy">
                <strong>{page.title}</strong>
                <span>{page.detail}</span>
              </span>
              <span className="stats-window">{stats ? page.status(stats) : "…"}</span>
              <ChevronRight size={15} strokeWidth={1.75} aria-hidden className="labs-row-chevron" />
            </button>
          );
        })}
      </div>
    </section>
  );
}

function AdvTotal({ value, label }: { value: string; label: string }) {
  return (
    <div className="stats-total">
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

function Totals({ items }: { items: { value: string; label: string }[] }) {
  return (
    <div className="stats-totals" style={{ gridTemplateColumns: `repeat(${Math.min(items.length, 5)}, minmax(0, 1fr))` }}>
      {items.map((item) => (
        <AdvTotal key={item.label} {...item} />
      ))}
    </div>
  );
}

/** Advanced bars are the main stats bar chart: mean line + hover tooltips. */
function MiniBars({
  points,
  format = fmtCount,
  caption,
}: {
  points: StatPoint[];
  format?: (value: number) => string;
  caption?: string;
}) {
  return (
    <>
      <StatsBarChart
        buckets={points.map((point, index) => ({
          key: `${point.label}-${index}`,
          label: point.label,
          received: point.value,
          sent: 0,
        }))}
        formatDetail={(bucket) => format(bucket.received)}
        formatMean={(mean) => format(Math.round(mean * 10) / 10)}
        ariaLabel={caption ?? "Bar chart"}
      />
      {caption ? <p className="stats-caption">{caption}</p> : null}
    </>
  );
}

function nonzeroDays(points: StatPoint[]): number {
  return points.filter((point) => point.value > 0).length;
}

function RowsTable({ head, rows }: { head: string[]; rows: string[][] }) {
  if (rows.length === 0) return <p className="stats-caption">Nothing here yet.</p>;
  return (
    <div className="stats-table-wrap">
      <table className="stats-table">
        <thead>
          <tr>
            {head.map((cell) => (
              <th key={cell}>{cell}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {row.map((cell, cellIndex) => (
                <td key={cellIndex} title={cell}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Block({ title, tip, children }: { title: string; tip?: string; children: React.ReactNode }) {
  return (
    <section className="stats-block">
      <h3>
        {title}
        {tip ? <InfoTip text={tip} /> : null}
      </h3>
      {children}
    </section>
  );
}

function sinceNote(stats: AdvancedStats): string {
  return `Counted on this Mac since ${fmtDate(stats.countersSince)} — no historical source exists, and nothing is uploaded.`;
}

export function AdvancedPageView({
  page,
  stats,
  failed,
  names,
  onBack,
  backRef,
}: {
  page: AdvancedPage;
  stats: AdvancedStats | null;
  failed: boolean;
  names: Record<string, string>;
  onBack: () => void;
  backRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const copy = PAGES.find((item) => item.id === page)!;
  return (
    <>
      <header className="settings-header">
        <div>
          <button ref={backRef} type="button" className="settings-page-back" onClick={onBack}>
            <ChevronLeft size={14} strokeWidth={1.75} aria-hidden />
            Stats for nerds
          </button>
          <h2>{copy.title}</h2>
          <p>{copy.pageDetail}</p>
        </div>
      </header>
      <div className="settings-body stats-nerds-body">
        {failed ? <p className="stats-note">Advanced stats are not available in this build.</p> : null}
        {!failed && !stats ? <p className="stats-note">Counting on this Mac…</p> : null}
        {stats && page === "response" ? <ResponsePage stats={stats} names={names} /> : null}
        {stats && page === "storage" ? <StoragePage stats={stats} /> : null}
        {stats && page === "search" ? <SearchPage stats={stats} names={names} /> : null}
        {stats && page === "ai" ? <AiPage stats={stats} /> : null}
        {stats && page === "sending" ? <SendingPage stats={stats} /> : null}
      </div>
    </>
  );
}

function ResponsePage({ stats, names }: { stats: AdvancedStats; names: Record<string, string> }) {
  const r = stats.response;
  const oldestAge = r.oldestUnreadAt != null ? Date.now() - r.oldestUnreadAt : null;
  return (
    <div className="stats-reveal is-revealed">
      <p className="stats-note">
        A reply is your next message in a thread after theirs (drafts, reactions, spam, and trash excluded; gaps over
        30 days count as a new conversation).
      </p>
      <Totals
        items={[
          { value: fmtDuration(r.medianMs), label: "Median reply" },
          { value: fmtDuration(r.p90Ms), label: "90th percentile" },
          { value: fmtPct(r.underHourPct), label: "Answered <1h" },
          { value: fmtPct(r.underDayPct), label: "Answered <24h" },
          { value: fmtCount(r.replies), label: "Replies paired" },
        ]}
      />
      <Block title="Reply time distribution">
        <MiniBars points={r.histogram} caption={`Fastest ${fmtDuration(r.fastestMs)} · mean ${fmtDuration(r.meanMs)} · slowest counted ${fmtDuration(r.slowestMs)}`} />
      </Block>
      {r.monthlyMedian.length > 1 ? (
        <Block title="Median reply by month" tip="For the month you replied in. Hover for the median.">
          <StatsLineChart
            points={r.monthlyMedian.map((point) => ({ label: point.label.slice(2), value: point.value }))}
            formatDetail={(point) => `${fmtDuration(point.value * 60_000)} median`}
            ariaLabel="Median reply time by month"
          />
        </Block>
      ) : null}
      <Block title="Fastest people to answer" tip="At least 3 replies each, by median reply time.">
        <RowsTable
          head={["Person", "Replies", "Median"]}
          rows={r.byPerson.map((person) => [
            names[person.email] ? `${names[person.email]} · ${person.email}` : person.email,
            fmtCount(person.replies),
            fmtDuration(person.medianMs),
          ])}
        />
      </Block>
      <Block title="The other direction">
        <Totals
          items={[
            { value: fmtDuration(r.theirMedianMs), label: "Their median reply" },
            { value: fmtCount(r.theirReplies), label: "Their replies paired" },
          ]}
        />
      </Block>
      <Block title="Inbox right now">
        <Totals
          items={[
            { value: fmtCount(r.inboxThreads), label: "Primary inbox threads" },
            ...(r.unreadMessages > 0
              ? [
                  { value: fmtCount(r.unreadThreads), label: "Unread threads" },
                  { value: fmtCount(r.unreadMessages), label: "Unread messages" },
                  { value: oldestAge != null ? fmtDuration(oldestAge) : "—", label: "Oldest unread age" },
                  { value: fmtDuration(r.medianUnreadAgeMs), label: "Median unread age" },
                ]
              : []),
          ]}
        />
        {r.oldestUnreadAt != null ? (
          <p className="stats-caption">Oldest unread message arrived {fmtDate(r.oldestUnreadAt)}.</p>
        ) : (
          <p className="stats-caption">No unread messages stored on this Mac.</p>
        )}
      </Block>
      {r.unreadMessages > 0 ? (
        <Block title="Unread age distribution">
          <MiniBars points={r.unreadAge} />
        </Block>
      ) : null}
      <Block
        title="Inbox-zero streaks"
        tip="One snapshot a day of your primary inbox, keeping the lowest count seen that day. Archive and read timestamps are not stored, so this cannot be derived for the past."
      >
        {r.zero.zeroDays > 0 ? (
          <Totals
            items={[
              { value: fmtCount(r.zero.currentStreak), label: "Current streak (days)" },
              { value: fmtCount(r.zero.longestStreak), label: "Longest streak (days)" },
              { value: fmtCount(r.zero.zeroDays), label: "Inbox-zero days" },
              { value: fmtCount(r.zero.recordedDays), label: "Days recorded" },
            ]}
          />
        ) : (
          <p className="stats-caption">
            No inbox-zero day recorded yet ({fmtCount(r.zero.recordedDays)}{" "}
            {r.zero.recordedDays === 1 ? "day" : "days"} recorded). Streaks appear once the primary inbox hits zero.
          </p>
        )}
        {r.zero.series.length >= 7 ? (
          <>
            <StatsLineChart
              points={r.zero.series}
              formatDetail={(point) => `${fmtCount(point.value)} threads at the day's low`}
              ariaLabel="Primary inbox threads per day"
            />
            <p className="stats-caption">Primary inbox threads at each day's low point</p>
          </>
        ) : null}
        <p className="stats-caption">{sinceNote(stats)}</p>
      </Block>
    </div>
  );
}

function DbBlock({ title, detail }: { title: string; detail: AdvancedStats["storage"]["mailDb"] }) {
  if (!detail) return null;
  return (
    <Block title={title}>
      <Totals
        items={[
          { value: fmtBytes(detail.bytes), label: "Database file" },
          { value: fmtBytes(detail.walBytes), label: "Write-ahead log" },
          { value: fmtCount(detail.pageCount), label: `Pages × ${fmtBytes(detail.pageSize)}` },
          { value: fmtPct(detail.freelistPct), label: "Freelist (reclaimable)" },
        ]}
      />
      <RowsTable
        head={["Table", "Rows", "Bytes"]}
        rows={detail.tables.map((table) => [
          table.label,
          fmtCount(table.rows),
          table.bytes != null ? fmtBytes(table.bytes) : "—",
        ])}
      />
    </Block>
  );
}

const PRUNE_GB_CHOICES = [1, 2, 3, 5, 10, 20, 50];

/**
 * Auto-prune oldest cached mail at a storage threshold (issue #138).
 * Local cache only: Gmail keeps everything, pruned threads stay in lists
 * with their snippets, and opening one re-fetches its body.
 */
function StoragePruneBlock({ stats }: { stats: AdvancedStats }) {
  const [view, setView] = useState<StoragePruneView | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void desktopAPI()
      ?.storagePruneSettings?.()
      .then((next) => {
        if (live && next) setView(next);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const save = (settings: { enabled: boolean; thresholdGB: number }) => {
    setBusy(true);
    void desktopAPI()
      ?.storagePruneSave?.(settings)
      .then((next) => {
        if (next) setView(next);
      })
      .catch(() => {})
      .finally(() => setBusy(false));
  };
  const report = view?.report ?? stats.storage.prune;
  const settings = view?.settings ?? { enabled: false, thresholdGB: 5 };
  return (
    <Block
      title="Keep the mail cache under a limit"
      tip="Counts the mail database, search index, inline images, and image caches on this Mac. Downloaded models do not count."
    >
      <div className="pref-toggle-row settings-switch-row">
        <span>
          Auto-prune oldest cached mail
          {view ? <span className="stats-caption"> — cache is {fmtBytes(view.cacheBytes)} now</span> : null}
        </span>
        <PrefSwitch
          label="Auto-prune oldest cached mail"
          on={settings.enabled}
          disabled={busy || !view}
          onChange={(on) => save({ enabled: on, thresholdGB: settings.thresholdGB })}
        />
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
        {PRUNE_GB_CHOICES.map((gb) => (
          <button
            key={gb}
            type="button"
            className={settings.thresholdGB === gb ? "primary-chip" : "ghost-chip"}
            disabled={busy || !view}
            onClick={() => save({ enabled: settings.enabled, thresholdGB: gb })}
          >
            {gb} GB
          </button>
        ))}
      </div>
      <p className="stats-caption">
        When the cache crosses the limit, z8l prunes the oldest cached bodies and search text in the background
        until it is back under. Nothing is deleted from Gmail: pruned threads stay in your lists, and opening one
        downloads its body again. Full-text search cannot see inside a pruned body until it is opened; searching
        subjects, people, and snippets keeps working. Drafts, scheduled sends, pinned, To do, snoozed, unread, and
        waiting threads are never pruned, and starred or important mail goes last.
      </p>
      {report && report.threads > 0 ? (
        <p className="stats-caption">
          Last prune {fmtDate(report.at)}: removed about {fmtBytes(report.prunedBytes)} from {fmtCount(report.threads)}{" "}
          {report.threads === 1 ? "thread" : "threads"}
          {report.cutoffAt ? `, mail older than ${fmtDate(report.cutoffAt)}` : ""}. Cache went from{" "}
          {fmtBytes(report.beforeBytes)} to {fmtBytes(report.afterBytes)}.
          {report.exhausted
            ? " Everything prunable is gone and the cache is still over the limit — protected mail and thread metadata are what remains."
            : ""}
        </p>
      ) : null}
    </Block>
  );
}

function StoragePage({ stats }: { stats: AdvancedStats }) {
  const s = stats.storage;
  return (
    <div className="stats-reveal is-revealed">
      <Totals
        items={[
          { value: fmtBytes(s.totalBytes), label: "Total on this Mac" },
          { value: fmtCount(s.parts.reduce((sum, part) => sum + part.files, 0)), label: "Files" },
          { value: fmtCount(s.calendarInvites), label: "Calendar invites parsed" },
        ]}
      />
      <StoragePruneBlock stats={stats} />
      <Block
        title="Where it sits"
        tip="Downloaded models are excluded from the pie and listed separately below — at hundreds of megabytes they would swallow every other slice."
      >
        <StatsPieChart
          slices={s.parts
            .filter((part) => part.label !== "Models" && part.bytes > 0)
            .map((part) => ({
              label: part.label,
              value: part.bytes,
              detail: `${fmtCount(part.files)} ${part.files === 1 ? "file" : "files"}`,
            }))}
          formatValue={fmtBytes}
          ariaLabel="Storage by part, models excluded"
        />
        {s.models.length > 0 ? (
          <p className="stats-caption">
            Outlier, not in the pie: downloaded models{" "}
            {fmtBytes(s.models.reduce((sum, model) => sum + model.bytes, 0))} of the {fmtBytes(s.totalBytes)} total.
          </p>
        ) : null}
      </Block>
      {s.models.length > 0 ? (
        <Block title="Downloaded models" tip="Excluded from the chart above so they do not skew its scale.">
          <RowsTable
            head={["Model", "Size"]}
            rows={[
              ...s.models.map((model) => [model.label, fmtBytes(model.bytes)]),
              ["All models", fmtBytes(s.models.reduce((sum, model) => sum + model.bytes, 0))],
            ]}
          />
        </Block>
      ) : null}
      <DbBlock title="Mail database (mail.sqlite)" detail={s.mailDb} />
      <DbBlock title="Search index" detail={s.searchDb} />
      {s.search ? (
        <Block title="Index contents">
          <Totals
            items={[
              { value: fmtCount(s.search.docs), label: "Documents" },
              { value: fmtCount(s.search.chunks), label: "Chunks" },
              { value: fmtCount(s.search.vectors), label: "Vectors" },
              { value: fmtPct(s.search.embeddedPct), label: "Chunks embedded" },
              { value: fmtCount(s.search.indexedMessages), label: "Messages indexed" },
            ]}
          />
          <p className="stats-caption">{fmtCount(s.search.attachmentsIndexed)} attachments extracted for search.</p>
        </Block>
      ) : null}
      {s.attachments.hashed > 0 ? (
        <Block
          title="Attachments"
          tip="Hashed attachment parts stored on this Mac. Identical files share one hash, so duplicates are the dedupe saving."
        >
          <Totals
            items={[
              { value: fmtCount(s.attachments.hashed), label: "Parts hashed" },
              { value: fmtBytes(s.attachments.bytes), label: "Attachment bytes" },
              ...(s.attachments.dedupeSavedBytes > 0
                ? [
                    { value: fmtBytes(s.attachments.distinctBytes), label: "Distinct bytes" },
                    { value: fmtBytes(s.attachments.dedupeSavedBytes), label: "Dedupe saving" },
                  ]
                : []),
            ]}
          />
        </Block>
      ) : null}
    </div>
  );
}

function SearchPage({ stats, names }: { stats: AdvancedStats; names: Record<string, string> }) {
  const s = stats.search;
  return (
    <div className="stats-reveal is-revealed">
      <p className="stats-note">
        Clicks come from the local search index, which keeps the most recent 5,000. Queries have no historical log, so
        they are counted going forward.
      </p>
      {s.clicks === 0 ? (
        <p className="stats-caption">
          No search clicks recorded yet. Open a result from search and click-through, rank, and sender stats land here —
          the logging is already on, and it never leaves this Mac.
        </p>
      ) : (
        <>
          <Totals
            items={[
              { value: fmtCount(s.clicks), label: "Results clicked" },
              { value: fmtCount(s.distinctQueries), label: "Distinct queries clicked" },
              { value: fmtCount(s.distinctSenders), label: "Senders opened" },
              { value: s.avgRank != null ? `#${(s.avgRank + 1).toFixed(1)}` : "—", label: "Average rank clicked" },
              { value: fmtPct(s.topRankPct), label: "Clicked the top result" },
            ]}
          />
          {nonzeroDays(s.clicksPerDay) >= 2 ? (
            <Block title="Clicks per day">
              <StatsLineChart
                points={s.clicksPerDay}
                formatDetail={(point) => `${fmtCount(point.value)} clicks`}
                ariaLabel="Search clicks per day"
              />
              <p className="stats-caption">
                First click {fmtDate(s.firstClickAt)} · last click {fmtDate(s.lastClickAt)}
              </p>
            </Block>
          ) : null}
          <Block title="Rank of clicked result">
            <MiniBars points={s.rankHistogram} />
          </Block>
          {s.topSenders.length > 0 ? (
            <Block title="Most opened from search">
              <RowsTable
                head={["Sender", "Clicks"]}
                rows={s.topSenders.map((sender) => [
                  names[sender.label] ? `${names[sender.label]} · ${sender.label}` : sender.label,
                  fmtCount(sender.value),
                ])}
              />
            </Block>
          ) : null}
        </>
      )}
      <Block title="Queries" tip="A query counts once it settles in the palette, not per keystroke.">
        {s.queries === 0 ? (
          <p className="stats-caption">No queries counted yet. {sinceNote(stats)}</p>
        ) : (
          <>
            <Totals
              items={[
                { value: fmtCount(s.queries), label: "Queries counted" },
                ...(s.clickThroughPct != null
                  ? [{ value: fmtPct(s.clickThroughPct), label: "Click-through" }]
                  : []),
                ...(s.answerClicks > 0
                  ? [{ value: fmtCount(s.answerClicks), label: "Answer-card citations clicked" }]
                  : []),
              ]}
            />
            {nonzeroDays(s.queriesPerDay) >= 2 ? (
              <StatsLineChart
                points={s.queriesPerDay}
                formatDetail={(point) => `${fmtCount(point.value)} queries`}
                ariaLabel="Search queries per day"
              />
            ) : null}
            <p className="stats-caption">{sinceNote(stats)}</p>
          </>
        )}
      </Block>
    </div>
  );
}

function AiPage({ stats }: { stats: AdvancedStats }) {
  const a = stats.ai;
  return (
    <div className="stats-reveal is-revealed">
      <p className="stats-note">
        Summaries are the cached rows in mail.sqlite — one per thread or message, overwritten when the thread changes,
        so generated-at is the latest summary, not every generation.
      </p>
      <Totals
        items={[
          { value: fmtCount(a.summaries), label: "Cached summaries" },
          { value: fmtCount(a.threadSummaries), label: "Thread summaries" },
          ...(a.messageSummaries > 0
            ? [{ value: fmtCount(a.messageSummaries), label: "Message summaries" }]
            : []),
          ...(a.avgSummaryChars != null
            ? [{ value: fmtCount(a.avgSummaryChars), label: "Avg characters" }]
            : []),
          ...(a.summariesGenerated > 0
            ? [{ value: fmtCount(a.summariesGenerated), label: "Generated (counted)" }]
            : []),
        ]}
      />
      {nonzeroDays(a.summariesPerDay) >= 3 ? (
        <Block title="Summaries generated per day">
          <MiniBars
            points={a.summariesPerDay}
            caption={`Earliest cached ${fmtDate(a.firstSummaryAt)} · latest ${fmtDate(a.lastSummaryAt)}`}
          />
        </Block>
      ) : a.firstSummaryAt != null ? (
        <p className="stats-caption">
          Earliest cached summary {fmtDate(a.firstSummaryAt)} · latest {fmtDate(a.lastSummaryAt)}.
        </p>
      ) : null}
      {a.byModel.length > 1 ? (
        <Block title="By model">
          <MiniBars points={a.byModel} />
        </Block>
      ) : null}
      <Block
        title="Drafted replies"
        tip="Generated counts every Apple Intelligence draft, including suggestions. Inserted counts drafts you put in the composer."
      >
        <Totals
          items={[
            { value: fmtCount(a.draftsGenerated), label: "Drafts generated" },
            { value: fmtCount(a.draftsInserted), label: "Drafts inserted" },
            { value: fmtPct(a.draftAcceptPct), label: "Acceptance" },
          ]}
        />
        <p className="stats-caption">{sinceNote(stats)}</p>
      </Block>
      <Block title="Dictation">
        {a.dictationSessions === 0 ? (
          <p className="stats-caption">No dictation counted yet. {sinceNote(stats)}</p>
        ) : (
          <>
            <Totals
              items={[
                { value: fmtCount(a.dictationSessions), label: "Sessions" },
                { value: fmtDuration(a.dictationMs || null), label: "Time dictating" },
                { value: fmtCount(a.dictationWords), label: "Words dictated" },
                ...(a.dictationWpm != null
                  ? [{ value: String(a.dictationWpm), label: "Words per minute" }]
                  : []),
              ]}
            />
            <p className="stats-caption">{sinceNote(stats)}</p>
          </>
        )}
      </Block>
    </div>
  );
}

function SendingPage({ stats }: { stats: AdvancedStats }) {
  const s = stats.sending;
  return (
    <div className="stats-reveal is-revealed">
      <p className="stats-note">
        Sent totals come from mail stored on this Mac. Undo, failure, and latency figures are counted going forward —
        the queue itself keeps no history once a send lands.
      </p>
      <Totals
        items={[
          { value: fmtCount(s.sentTotal), label: "Sent on this Mac" },
          ...(s.scheduledNow > 0 ? [{ value: fmtCount(s.scheduledNow), label: "Scheduled now" }] : []),
          ...(s.queuedNow > 0 ? [{ value: fmtCount(s.queuedNow), label: "In undo queue now" }] : []),
          ...(s.failedNow > 0 ? [{ value: fmtCount(s.failedNow), label: "Failed, awaiting restore" }] : []),
        ]}
      />
      <Block title="Sent per day">
        <MiniBars points={s.sentPerDay} />
      </Block>
      <Block title="Undo-send pipeline">
        {s.enqueued === 0 && s.scheduledCreated === 0 ? (
          <p className="stats-caption">
            No sends counted yet — undo rate and latency appear after your next send. {sinceNote(stats)}
          </p>
        ) : (
          <>
            <Totals
              items={[
                { value: fmtCount(s.enqueued), label: "Queued to send" },
                { value: fmtCount(s.undone), label: "Undone" },
                ...(s.undoPct != null ? [{ value: fmtPct(s.undoPct), label: "Undo rate" }] : []),
                { value: fmtCount(s.sentCounted), label: "Landed (counted)" },
                ...(s.failed > 0 ? [{ value: fmtCount(s.failed), label: "Failed" }] : []),
              ]}
            />
            {s.offlineRetries > 0 || s.scheduledCreated > 0 ? (
              <Totals
                items={[
                  ...(s.offlineRetries > 0
                    ? [{ value: fmtCount(s.offlineRetries), label: "Offline retries" }]
                    : []),
                  ...(s.scheduledCreated > 0
                    ? [{ value: fmtCount(s.scheduledCreated), label: "Scheduled sends created" }]
                    : []),
                ]}
              />
            ) : null}
            <p className="stats-caption">{sinceNote(stats)}</p>
          </>
        )}
      </Block>
      {s.bufferLatency ? (
        <Block
          title="Queue to accepted"
          tip="From pressing send (undo window included) to Gmail accepting the message."
        >
          <Totals
            items={[
              { value: fmtDuration(s.bufferLatency.medianMs), label: "Median" },
              { value: fmtDuration(s.bufferLatency.avgMs), label: "Mean" },
              { value: fmtDuration(s.bufferLatency.maxMs), label: "Slowest" },
              { value: fmtCount(s.bufferLatency.count), label: "Sends measured" },
            ]}
          />
          <MiniBars points={s.bufferLatency.histogram} />
        </Block>
      ) : null}
      {s.transportLatency ? (
        <Block title="Transport only" tip="The send attempt itself, after the undo window.">
          <Totals
            items={[
              { value: fmtDuration(s.transportLatency.medianMs), label: "Median" },
              { value: fmtDuration(s.transportLatency.avgMs), label: "Mean" },
              { value: fmtDuration(s.transportLatency.maxMs), label: "Slowest" },
              { value: fmtCount(s.transportLatency.count), label: "Attempts measured" },
            ]}
          />
          <MiniBars points={s.transportLatency.histogram} />
        </Block>
      ) : null}
    </div>
  );
}
