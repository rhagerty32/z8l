import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import {
  addressRows,
  bucketMean,
  civilLabel,
  civilWeekday,
  heatLevel,
  lensCount,
  monthLabels,
  rollupFromFacts,
  rollupMail,
  statsPersonName,
  type MailRollup,
  type StatsGrain,
  type StatsLens,
  type VolumeBucket,
  type AddressRow,
} from "../mailStats";
import type { StatsFacts } from "../../electron/statsFacts.ts";
import { accentIsGrayish, activeScheme, getColorTheme, resolveColors, subscribeColorTheme } from "../colorTheme";
import { desktopAPI } from "../desktopApi";
import { settingsFindId } from "../settingsKeyboard";
import { actions, type AppState } from "../store";

const LENSES: { id: StatsLens; label: string }[] = [
  { id: "all", label: "All" },
  { id: "received", label: "Received" },
  { id: "sent", label: "Sent" },
];

const GRAINS: { id: StatsGrain; label: string }[] = [
  { id: "day", label: "Days" },
  { id: "week", label: "Weeks" },
  { id: "month", label: "Months" },
];

const HOUR_FACE = [
  "12a", "1a", "2a", "3a", "4a", "5a", "6a", "7a", "8a", "9a", "10a", "11a",
  "12p", "1p", "2p", "3p", "4p", "5p", "6p", "7p", "8p", "9p", "10p", "11p",
];

function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

function formatAverage(value: number): string {
  return value.toLocaleString("en-US", { maximumFractionDigits: 1 });
}

/** Monday-aligned year, the shape the all-time heatmap uses. */
const HEAT_WEEKS = 53;
const HEAT_GHOST: MailRollup["grid"] = Array.from({ length: HEAT_WEEKS * 7 }, () => null);

function emptyBuckets(count: number): VolumeBucket[] {
  return Array.from({ length: count }, (_, index) => ({
    key: `slot-${index}`,
    label: "",
    received: 0,
    sent: 0,
  }));
}

function chartStyle(vars: Record<`--${string}`, number>, style?: CSSProperties): CSSProperties {
  return { ...style, ...vars };
}

export function SettingsStats({ state }: { state: AppState }) {
  const [lens, setLens] = useState<StatsLens>("all");
  const [grain, setGrain] = useState<StatsGrain>("week");
  const [filter, setFilter] = useState("");
  const [span, setSpan] = useState<"all" | number>("all");
  const [facts, setFacts] = useState<StatsFacts | "loading" | "window">("loading");
  const timeZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);
  const accountEmail = state.account?.email ?? "";
  const filling = state.listFill !== null;
  const mailboxRevision = useMemo(() => {
    let inbox = 0;
    let newest = "";
    for (const conversation of state.conversations) {
      if (conversation.lastMessageAt > newest) newest = conversation.lastMessageAt;
      if (conversation.mailbox === "inbox" && (!conversation.inboxTab || conversation.inboxTab === "primary")) inbox += 1;
    }
    return `${inbox}:${state.conversations.length}:${newest}`;
  }, [state.conversations]);
  useEffect(() => {
    const read = desktopAPI()?.statsFacts;
    if (!accountEmail || !read) {
      setFacts("window");
      return;
    }
    let cancel = false;
    const pull = () => {
      void read(timeZone)
        .then((next) => {
          if (!cancel && next && typeof next.days === "object") setFacts(next);
        })
        .catch(() => {
          if (!cancel) setFacts("window");
        });
    };
    pull();
    if (!filling) return () => { cancel = true; };
    const id = window.setInterval(pull, 4_000);
    return () => {
      cancel = true;
      window.clearInterval(id);
    };
  }, [accountEmail, timeZone, filling]);
  const seenRevision = useRef<string | null>(null);
  useEffect(() => {
    if (seenRevision.current === null) {
      seenRevision.current = mailboxRevision;
      return;
    }
    if (seenRevision.current === mailboxRevision) return;
    seenRevision.current = mailboxRevision;
    const read = desktopAPI()?.statsFacts;
    if (!accountEmail || !read) return;
    let cancel = false;
    const id = window.setTimeout(() => {
      void read(timeZone)
        .then((next) => {
          if (!cancel && next && typeof next.days === "object") setFacts(next);
        })
        .catch(() => {
          /* The open pull reports a missing counter. A later mail change can retry. */
        });
    }, 1_500);
    return () => {
      cancel = true;
      window.clearTimeout(id);
    };
  }, [mailboxRevision, accountEmail, timeZone]);
  const names = useMemo(() => {
    const map: Record<string, string> = {};
    for (const [key, person] of Object.entries(state.people)) {
      const email = (person.email || key).toLowerCase();
      const name = statsPersonName(email, person);
      if (name) map[email] = name;
    }
    return map;
  }, [state.people]);
  const windowSource = useMemo(() => {
    if (!state.account || facts !== "window") return null;
    return {
      account: state.account,
      conversations: state.conversations,
      messages: state.messages,
      timeZone,
    };
  }, [facts, state.account, state.conversations, state.messages, timeZone]);
  const full = useMemo(() => {
    if (facts === "loading") return null;
    if (facts === "window") return windowSource ? rollupMail(windowSource) : null;
    return rollupFromFacts(facts);
  }, [facts, windowSource]);
  const rollup = useMemo(() => {
    if (!full) return null;
    if (span === "all" || !full.yearGrids.some((item) => item.year === span)) return full;
    if (facts === "window") return windowSource ? rollupMail({ ...windowSource, year: span }) : full;
    if (facts === "loading") return full;
    return rollupFromFacts(facts, span);
  }, [facts, full, span, windowSource]);
  const years = full?.yearGrids.map((item) => item.year) ?? [];
  const counted = rollup ? rollup.totals.received + rollup.totals.sent : 0;
  const colorTheme = useSyncExternalStore(subscribeColorTheme, getColorTheme, getColorTheme);
  const neutralAccent = accentIsGrayish(resolveColors(colorTheme, activeScheme()).selected);

  return (
    <div className={neutralAccent ? "stats-nerds is-neutral" : "stats-nerds"}>
      <header className="settings-header">
        <div>
          <h2>Stats for nerds</h2>
          <p>
            {state.account
              ? `${state.account.email}. Counts from messages stored on this Mac.`
              : "Counts from messages stored on this Mac."}
          </p>
        </div>
        {facts === "loading" || counted > 0 || years.length > 0 ? (
          <div className="settings-header-actions">
            {facts === "loading" || counted > 0 ? (
              <div className="pref-segment" role="radiogroup" aria-label="Which mail to count">
                {LENSES.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={lens === option.id}
                    className={lens === option.id ? "is-active" : undefined}
                    onClick={() => setLens(option.id)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            ) : null}
            {facts === "loading" || years.length > 0 ? (
              <div className="pref-segment" role="radiogroup" aria-label="Year">
                {facts === "loading" ? (
                  <button type="button" role="radio" aria-checked="true" aria-disabled="true" className="is-active" tabIndex={-1}>
                    All time
                  </button>
                ) : (
                  <>
                    {[...years].reverse().map((item) => (
                      <button
                        key={item}
                        type="button"
                        role="radio"
                        aria-checked={span === item}
                        className={span === item ? "is-active" : undefined}
                        onClick={() => setSpan(item)}
                      >
                        {item}
                      </button>
                    ))}
                    <button
                      type="button"
                      role="radio"
                      aria-checked={span === "all"}
                      className={span === "all" ? "is-active" : undefined}
                      onClick={() => setSpan("all")}
                    >
                      All time
                    </button>
                  </>
                )}
              </div>
            ) : null}
          </div>
        ) : null}
      </header>
      <div className="settings-body stats-nerds-body" data-settings-find={settingsFindId("Stats for nerds")}>
        {!state.account ? <p className="stats-note">Sign in to count mail on this Mac.</p> : null}
        {state.account && rollup && counted === 0 ? (
          <p className="stats-note">
            No mail stored on this Mac yet.
            {state.listFill ? " Older mail is still downloading." : ""}
          </p>
        ) : null}
        {state.account && (facts === "loading" || (rollup && counted > 0)) ? (
          <StatsBody
            rollup={facts === "loading" ? null : rollup}
            lens={lens}
            grain={grain}
            onGrain={setGrain}
            filter={filter}
            onFilter={setFilter}
            names={names}
            filling={state.listFill !== null}
            span={span}
          />
        ) : null}
      </div>
    </div>
  );
}

function StatsBody({
  rollup,
  lens,
  grain,
  onGrain,
  filter,
  onFilter,
  names,
  filling,
  span,
}: {
  rollup: MailRollup | null;
  lens: StatsLens;
  grain: StatsGrain;
  onGrain: (grain: StatsGrain) => void;
  filter: string;
  onFilter: (value: string) => void;
  names: Record<string, string>;
  filling: boolean;
  span: "all" | number;
}) {
  const loading = rollup === null;
  const [played, setPlayed] = useState(false);
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (loading) {
      setPlayed(false);
      setSettled(false);
      return;
    }
    const settleId = window.setTimeout(() => setSettled(true), 560);
    const playedId = window.setTimeout(() => setPlayed(true), 1100);
    return () => {
      window.clearTimeout(settleId);
      window.clearTimeout(playedId);
    };
  }, [loading]);
  const entering = !loading && !played;
  const averaged = span === "all";
  const heatGrid = rollup ? (averaged ? rollup.averageGrid : (rollup.yearGrids[0]?.grid ?? rollup.grid)) : HEAT_GHOST;
  const peak = heatGrid.reduce((max, cell) => Math.max(max, cell ? lensCount(cell, lens) : 0), 0);
  let busiest: { date: string; count: number } | null = null;
  if (rollup) {
    for (const cell of heatGrid) {
      if (!cell) continue;
      const count = lensCount(cell, lens);
      if (!busiest || count >= busiest.count) busiest = { date: cell.date, count };
    }
  }
  const labels = rollup ? monthLabels(heatGrid) : Array.from({ length: HEAT_WEEKS }, () => null);
  const weeks = Math.floor(heatGrid.length / 7);
  const heatCount = heatGrid.reduce((sum, cell) => sum + (cell ? lensCount(cell, lens) : 0), 0);
  const buckets = rollup
    ? rollup.volume[grain === "day" ? "days" : grain === "week" ? "weeks" : "months"]
    : emptyBuckets(grain === "day" ? 14 : 12);
  const people = rollup ? addressRows(rollup, lens, filter, names) : null;
  const range = rollup?.oldest
    ? `From ${civilLabel(rollup.oldest, true)} through ${civilLabel(rollup.newest ?? rollup.today, true)}.`
    : "";
  const zone = rollup?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

  return (
    <div
      className={["stats-reveal", loading ? "" : "is-revealed", entering ? "is-entering" : "", settled ? "is-settled" : ""].filter(Boolean).join(" ")}
      aria-busy={loading || undefined}
    >
      {loading ? <p className="sr-only" role="status">Counting the Inbox on this Mac.</p> : null}
      <p className="stats-note">
        {range ? `${range} ` : null}
        Only the Inbox. Social, Promotions, Updates, Forums, drafts, reactions, and mail outside the Inbox are left out.
        {!loading && filling ? " Older mail is still downloading." : ""}
      </p>

      <section className="stats-block">
        <div className="stats-block-head">
          <h3>Messages per day</h3>
          <span className="stats-window">
            {loading ? "\u00a0" : averaged ? `${formatAverage(heatCount)} across the year, on average` : `${formatCount(heatCount)} in ${span}`}
          </span>
        </div>
        <div className="stats-heat-scroll">
          <div
            className="stats-heat"
            role="img"
            aria-label={averaged ? "Average messages for each day of the year" : `${formatCount(heatCount)} messages in ${span}`}
          >
            <div />
            <div className="stats-heat-months" style={{ gridTemplateColumns: `repeat(${weeks}, 11px)` }}>
              {labels.map((label, index) => (
                <span key={index}>{label ?? ""}</span>
              ))}
            </div>
            <div className="stats-heat-dow">
              <span>Mon</span>
              <span />
              <span>Wed</span>
              <span />
              <span>Fri</span>
              <span />
              <span />
            </div>
            <HeatGrid grid={heatGrid} lens={lens} peak={peak} averaged={averaged} ghost={loading} />
          </div>
        </div>
        <div className="stats-legend">
          <span>Less</span>
          {[0, 1, 2, 3, 4].map((step) => (
            <i key={step} className={`stats-heat-cell is-${step}`} />
          ))}
          <span>More</span>
        </div>
        {loading ? (
          <p className="stats-caption">{"\u00a0"}</p>
        ) : busiest && busiest.count > 0 ? (
          <p className="stats-caption">
            {averaged
              ? `Busiest date, averaged across years: ${civilLabel(busiest.date)}, ${formatAverage(busiest.count)} a year.`
              : `Busiest day ${civilWeekday(busiest.date)}, ${civilLabel(busiest.date, true)}: ${formatCount(busiest.count)}.`}
            {averaged ? " Days before the oldest stored message are left out of the average." : ""}
          </p>
        ) : (
          <p className="stats-caption">No messages in {span === "all" ? "this range" : span} for this selection.</p>
        )}
      </section>

      <section className="stats-block">
        <h3>Rolling totals</h3>
        <div className="stats-totals">
          <Total index={0} pending={loading} value={rollup ? lensCount(rollup.rolling.today, lens) : 0} label={span === "all" ? "Today" : "Last day"} />
          <Total index={1} pending={loading} value={rollup ? lensCount(rollup.rolling.days7, lens) : 0} label="7 days" />
          <Total index={2} pending={loading} value={rollup ? lensCount(rollup.rolling.days30, lens) : 0} label="30 days" />
          <Total
            index={3}
            pending={loading}
            value={rollup ? (span === "all" ? lensCount(rollup.rolling.days365, lens) : lensCount(rollup.totals, lens)) : 0}
            label={span === "all" ? "365 days" : "The year"}
          />
          {span === "all" ? <Total index={4} pending={loading} value={rollup ? lensCount(rollup.totals, lens) : 0} label="On this Mac" /> : null}
        </div>
        <p className="stats-caption">
          {span === "all" || loading
            ? "The windows end today. On this Mac is every counted Inbox message stored here. Six replies in a thread are six messages."
            : `The windows end ${civilLabel(rollup.through, true)}. The year is every counted Inbox message in ${span}. Six replies in a thread are six messages.`}
        </p>
      </section>

      {loading || (span === "all" && rollup && rollup.years.length > 0) ? (
        <section className="stats-block">
          <h3>Calendar years</h3>
          <div className="stats-table-wrap is-years">
            <table className="stats-table">
              <thead>
                <tr>
                  <th>Year</th>
                  {lens !== "sent" ? <th>Received</th> : null}
                  {lens !== "received" ? <th>Sent</th> : null}
                </tr>
              </thead>
              <tbody>
                {loading || !rollup ? (
                  <GhostRows count={4} columns={(lens !== "sent" ? 1 : 0) + (lens !== "received" ? 1 : 0) + 1} />
                ) : (
                  rollup.years.map((year, index) => (
                    <tr key={year.year} style={chartStyle({ "--row-i": Math.min(index, 10) })}>
                      <td>{year.year}</td>
                      {lens !== "sent" ? <td>{formatCount(year.received)}</td> : null}
                      {lens !== "received" ? <td>{formatCount(year.sent)}</td> : null}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <p className="stats-caption">
            {loading || !rollup
              ? "\u00a0"
              : `${rollup.years
                  .slice()
                  .reverse()
                  .map((year) =>
                    year.first === year.last
                      ? `${year.year} is ${civilLabel(year.first)}`
                      : `${year.year} is ${civilLabel(year.first)}–${civilLabel(year.last)}`,
                  )
                  .join(". ")}.`}
          </p>
        </section>
      ) : null}

      <section className="stats-block">
        <div className="stats-block-head">
          <h3>{grain === "day" ? "Last 14 days" : grain === "week" ? "Last 12 weeks" : "Last 12 months"}</h3>
          <div className="pref-segment" role="radiogroup" aria-label="Bar chart range">
            {GRAINS.map((option) => (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={grain === option.id}
                className={grain === option.id ? "is-active" : undefined}
                onClick={() => onGrain(option.id)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        <BarChart buckets={buckets} lens={lens} pending={loading} />
        <p className="stats-caption">{loading || !rollup ? "\u00a0" : barCaption(rollup, grain, span)}</p>
      </section>

      <section className="stats-block">
        <h3>Messages by hour of day</h3>
        <HourChart rollup={rollup} lens={lens} pending={loading} />
        <p className="stats-caption">
          Hours in {zone}. Midnight is at the left.{" "}
          {span === "all" ? "Every counted Inbox message." : `Counted Inbox messages in ${span}.`}
        </p>
      </section>

      <section className="stats-block">
        <div className="stats-block-head">
          <h3>People</h3>
          <label className="settings-search stats-filter">
            <input
              value={filter}
              onChange={(event) => onFilter(event.target.value)}
              placeholder="Filter people"
              aria-label="Filter people"
              type="search"
            />
          </label>
        </div>
        {loading || !people ? (
          <div className="stats-table-wrap">
            <table className="stats-table">
              <thead>
                <tr>
                  <th>Name</th>
                  {lens === "all" ? (
                    <>
                      <th>Received</th>
                      <th>Sent</th>
                    </>
                  ) : (
                    <>
                      <th>{lens === "sent" ? "Sent" : "Received"}</th>
                      <th>Share</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                <GhostRows count={6} columns={3} />
              </tbody>
            </table>
          </div>
        ) : people.rows.length === 0 ? (
          <p className="stats-caption">
            {filter.trim() ? "No one matches that filter." : "No other people in this mail."}
          </p>
        ) : (
          <AddressTable lens={lens} rows={people.rows} other={people.other} />
        )}
        <p className="stats-caption">
          {!loading && people?.truncated ? "Showing the first 40 matches. " : ""}
          One message to three people counts once in the charts and once for each address here. A
          spotparking.com address and a spotparking.app address with the same name are one person. Your own
          addresses are left off this list.
          {lens === "all" ? "" : " Share is of this direction."}
        </p>
      </section>
    </div>
  );
}

function heatDetail(received: number, sent: number, lens: StatsLens, averaged = false): string {
  const format = averaged ? formatAverage : formatCount;
  const suffix = averaged ? " a year" : "";
  if (lens === "received") return `${format(received)} received${suffix}`;
  if (lens === "sent") return `${format(sent)} sent${suffix}`;
  if (received + sent === 0) return "No messages";
  return `${format(received)} received · ${format(sent)} sent${suffix}`;
}

type ChartTip = { key: string; title: string; detail: string; left: number; top: number };

function StatsTip({ tip }: { tip: ChartTip }) {
  return createPortal(
    <div className="stats-tip" style={{ left: tip.left, top: tip.top }} role="tooltip">
      <strong>{tip.title}</strong>
      <span>{tip.detail}</span>
    </div>,
    document.body,
  );
}

/** Top of the tallest bar in a column. The tip sits above that and ignores the pointer. */
function barAnchor(col: HTMLElement): { left: number; top: number } {
  const colRect = col.getBoundingClientRect();
  const bars = [...col.querySelectorAll<HTMLElement>(".stats-hour, .stats-stack")].filter(
    (bar) => bar.getBoundingClientRect().height >= 1,
  );
  const top = bars.length ? Math.min(...bars.map((bar) => bar.getBoundingClientRect().top)) : colRect.bottom;
  return { left: colRect.left + colRect.width / 2, top };
}

function HeatGrid({
  grid,
  lens,
  peak,
  averaged = false,
  ghost = false,
}: {
  grid: MailRollup["grid"];
  lens: StatsLens;
  peak: number;
  averaged?: boolean;
  /** Empty calendar, same cells as a loaded year, while counts are still coming in. */
  ghost?: boolean;
}) {
  const [tip, setTip] = useState<{ date: string; received: number; sent: number; left: number; top: number } | null>(null);
  const show = (cell: HTMLElement) => {
    const date = cell.dataset.heatDate;
    if (!date) return;
    const rect = cell.getBoundingClientRect();
    setTip({
      date,
      received: Number(cell.dataset.received ?? 0),
      sent: Number(cell.dataset.sent ?? 0),
      left: rect.left + rect.width / 2,
      top: rect.top,
    });
  };
  return (
    <div
      className="stats-heat-grid"
      onMouseOver={(event) => {
        const cell = (event.target as HTMLElement).closest<HTMLElement>("[data-heat-date]");
        if (!cell) return;
        if (cell.dataset.heatDate === tip?.date) return;
        show(cell);
      }}
      onMouseLeave={() => setTip(null)}
    >
      {grid.map((cell, index) =>
        cell ? (
          <div
            key={index}
            className={`stats-heat-cell is-${heatLevel(lensCount(cell, lens), peak)}`}
            style={chartStyle({ "--heat-i": Math.floor(index / 7) })}
            data-heat-date={cell.date}
            data-received={cell.received}
            data-sent={cell.sent}
            aria-label={
              averaged
                ? `${civilLabel(cell.date)}. ${heatDetail(cell.received, cell.sent, lens, true)}`
                : `${civilWeekday(cell.date)}, ${civilLabel(cell.date, true)}. ${heatDetail(cell.received, cell.sent, lens)}`
            }
          />
        ) : (
          <div key={index} className={ghost ? "stats-heat-cell is-ghost" : "stats-heat-cell is-future"} />
        ),
      )}
      {tip ? (
        <StatsTip
          tip={{
            key: tip.date,
            title: averaged ? civilLabel(tip.date) : `${civilWeekday(tip.date)}, ${civilLabel(tip.date, true)}`,
            detail: heatDetail(tip.received, tip.sent, lens, averaged),
            left: tip.left,
            top: tip.top,
          }}
        />
      ) : null}
    </div>
  );
}

function Total({ value, label, pending, index }: { value: number; label: string; pending?: boolean; index: number }) {
  return (
    <div className="stats-total" style={chartStyle({ "--row-i": index })}>
      <strong>{pending ? <i className="stats-shimmer" /> : formatCount(value)}</strong>
      <span>{label}</span>
    </div>
  );
}

function GhostRows({ count, columns }: { count: number; columns: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, row) => (
        <tr key={row} aria-hidden>
          {Array.from({ length: columns }, (_, cell) => (
            <td key={cell}>
              <i className={cell === 0 ? "stats-shimmer is-wide" : "stats-shimmer"} />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

function BarChart({ buckets, lens, pending = false }: { buckets: VolumeBucket[]; lens: StatsLens; pending?: boolean }) {
  const mean = bucketMean(buckets, lens);
  const peak = Math.max(1, mean, ...buckets.map((bucket) => lensCount(bucket, lens)));
  const [tip, setTip] = useState<ChartTip | null>(null);
  return (
    <div
      className="stats-plot"
      role="img"
      aria-label="Message counts"
      onMouseOver={(event) => {
        const hit = (event.target as HTMLElement).closest<HTMLElement>("[data-tip-key]");
        const key = hit?.dataset.tipKey;
        if (!hit || !key || key === tip?.key) return;
        const col =
          hit.classList.contains("stats-col")
            ? hit
            : (event.currentTarget.querySelector<HTMLElement>(`.stats-col[data-tip-key="${CSS.escape(key)}"]`) ?? hit);
        const anchor = barAnchor(col);
        setTip({
          key,
          title: hit.dataset.tipTitle ?? "",
          detail: heatDetail(Number(hit.dataset.received ?? 0), Number(hit.dataset.sent ?? 0), lens),
          left: anchor.left,
          top: anchor.top,
        });
      }}
      onMouseLeave={() => setTip(null)}
    >
      <div className="stats-plot-area">
        {mean > 0 ? (
          <div className="stats-mean" style={{ bottom: `${(mean / peak) * 100}%` }}>
            <span>Mean {formatCount(mean)}</span>
          </div>
        ) : null}
        {buckets.map((bucket, index) => {
          const total = lensCount(bucket, lens);
          return (
            <div
              key={bucket.key}
              className={tip?.key === bucket.key ? "stats-col is-hot" : "stats-col"}
              data-tip-key={pending ? undefined : bucket.key}
              data-tip-title={bucket.label}
              data-received={bucket.received}
              data-sent={bucket.sent}
            >
              {pending ? null : (
                <div
                  className={total > 0 ? "stats-stack" : "stats-stack is-zero"}
                  style={chartStyle({ "--bar-i": index }, { height: `${(total / peak) * 100}%` })}
                >
                  {lens !== "sent" ? <span className="is-received" style={{ flexGrow: bucket.received }} /> : null}
                  {lens !== "received" ? (
                    <span className={lens === "all" ? "is-sent" : "is-received"} style={{ flexGrow: bucket.sent }} />
                  ) : null}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="stats-plot-labels">
        {buckets.map((bucket) => (
          <span
            key={bucket.key}
            className={tip?.key === bucket.key ? "stats-col-label is-hot" : "stats-col-label"}
            data-tip-key={bucket.key}
            data-tip-title={bucket.label}
            data-received={bucket.received}
            data-sent={bucket.sent}
          >
            {bucket.label}
          </span>
        ))}
      </div>
      {lens === "all" ? <Legend /> : null}
      {tip ? <StatsTip tip={tip} /> : null}
    </div>
  );
}

function HourChart({ rollup, lens, pending = false }: { rollup: MailRollup | null; lens: StatsLens; pending?: boolean }) {
  const received = !rollup || lens === "sent" ? [] : rollup.hours.received;
  const sent = !rollup || lens === "received" ? [] : rollup.hours.sent;
  const peak = Math.max(1, ...received, ...sent, 0);
  const [tip, setTip] = useState<ChartTip | null>(null);
  return (
    <div
      className="stats-plot"
      role="img"
      aria-label="Messages by hour"
      onMouseOver={(event) => {
        const col = (event.target as HTMLElement).closest<HTMLElement>(".stats-col[data-tip-key]");
        const key = col?.dataset.tipKey;
        if (!col || !key || key === tip?.key) return;
        const anchor = barAnchor(col);
        setTip({
          key,
          title: col.dataset.tipTitle ?? "",
          detail: heatDetail(Number(col.dataset.received ?? 0), Number(col.dataset.sent ?? 0), lens),
          left: anchor.left,
          top: anchor.top,
        });
      }}
      onMouseLeave={() => setTip(null)}
    >
      <div className="stats-plot-bars is-hours">
        {HOUR_FACE.map((face, hour) => {
          const receivedCount = rollup?.hours.received[hour] ?? 0;
          const sentCount = rollup?.hours.sent[hour] ?? 0;
          return (
            <div
              key={face}
              className={tip?.key === face ? "stats-col is-hot" : "stats-col"}
              data-tip-key={pending ? undefined : face}
              data-tip-title={face}
              data-received={receivedCount}
              data-sent={sentCount}
            >
              <div className="stats-col-bar is-pair">
                {pending || lens === "sent" ? null : (
                  <span
                    className="stats-hour is-received"
                    style={chartStyle(
                      { "--bar-i": hour },
                      { height: `${(receivedCount / peak) * 100}%`, minHeight: receivedCount > 0 ? 2 : 0 },
                    )}
                  />
                )}
                {pending || lens === "received" ? null : (
                  <span
                    className={lens === "all" ? "stats-hour is-sent" : "stats-hour is-received"}
                    style={chartStyle(
                      { "--bar-i": hour },
                      { height: `${(sentCount / peak) * 100}%`, minHeight: sentCount > 0 ? 2 : 0 },
                    )}
                  />
                )}
              </div>
              <span className="stats-col-label">{hour % 3 === 0 ? face : ""}</span>
            </div>
          );
        })}
      </div>
      {lens === "all" ? <Legend /> : null}
      {tip ? <StatsTip tip={tip} /> : null}
    </div>
  );
}

function Legend() {
  return (
    <div className="stats-series">
      <span>
        <i className="is-received" /> Received
      </span>
      <span>
        <i className="is-sent" /> Sent
      </span>
    </div>
  );
}

function PersonName({ row, emails }: { row: AddressRow; emails: string }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(row.name ?? "");
  const done = useRef(false);

  const start = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    done.current = false;
    setDraft(row.name ?? "");
    setEditing(true);
  };

  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    setEditing(false);
    const name = draft.trim();
    if (!save || !name || name === (row.name ?? "")) return;
    const list = row.emails && row.emails.length > 0 ? row.emails : [row.email];
    for (const email of list) actions().renamePerson(email, name);
  };

  if (editing) {
    return (
      <span className="stats-person">
        <span className="stats-person-name is-editing">
          <span className="stats-name-sizer">{draft || "Name"}</span>
          <input
            className="stats-name-edit"
            value={draft}
            aria-label={`Name for ${emails}`}
            placeholder={row.name ? undefined : "Name"}
            autoFocus
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => setDraft(event.target.value)}
            onFocus={(event) => {
              if (row.name) event.currentTarget.select();
            }}
            onBlur={() => finish(true)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                event.stopPropagation();
                finish(true);
              }
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                finish(false);
              }
            }}
          />
        </span>
        <span className="stats-person-email">{emails}</span>
      </span>
    );
  }

  if (row.name) {
    return (
      <span className="stats-person" title="Double-click to edit name" onDoubleClick={start}>
        <span className="stats-person-name">{row.name}</span>
        <span className="stats-person-email">{emails}</span>
      </span>
    );
  }

  return (
    <span className="stats-email-line" title="Double-click to edit name" onDoubleClick={start}>
      {row.email}
    </span>
  );
}

function AddressTable({
  lens,
  rows,
  other,
}: {
  lens: StatsLens;
  rows: ReturnType<typeof addressRows>["rows"];
  other: ReturnType<typeof addressRows>["other"];
}) {
  const countHeader = lens === "sent" ? "Sent" : "Received";
  return (
    <div className="stats-table-wrap">
      <table className="stats-table">
        <thead>
          <tr>
            <th>Name</th>
            {lens === "all" ? (
              <>
                <th>Received</th>
                <th>Sent</th>
              </>
            ) : (
              <>
                <th>{countHeader}</th>
                <th>Share</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const emails = row.emails && row.emails.length > 1 ? row.emails.join(", ") : row.email;
            return (
              <tr key={row.emails?.join("|") ?? row.email} style={chartStyle({ "--row-i": Math.min(index, 10) })}>
                <td title={row.name ? `${row.name} · ${emails}` : emails}>
                  <PersonName row={row} emails={emails} />
                </td>
              {lens === "all" ? (
                <>
                  <td>{formatCount(row.received)}</td>
                  <td>{formatCount(row.sent)}</td>
                </>
              ) : (
                <>
                  <td>{formatCount(lens === "sent" ? row.sent : row.received)}</td>
                  <td>{row.share ?? 0}%</td>
                </>
              )}
              </tr>
            );
          })}
          {other ? (
            <tr className="is-other">
              <td>{other.email}</td>
              {lens === "all" ? (
                <>
                  <td>{formatCount(other.received)}</td>
                  <td>{formatCount(other.sent)}</td>
                </>
              ) : (
                <>
                  <td>{formatCount(lens === "sent" ? other.sent : other.received)}</td>
                  <td>{other.share ?? 0}%</td>
                </>
              )}
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

function barCaption(rollup: MailRollup, grain: StatsGrain, span: "all" | number): string {
  const through = civilLabel(rollup.through, true);
  const partial = span === "all" || rollup.through === rollup.today ? " The current month is partial." : "";
  if (grain === "day") return `Last 14 days, through ${through}. The dashed line is the mean of these bars.`;
  if (grain === "week") return `Last 12 weeks, labeled by Monday, through ${through}. The dashed line is the mean of these bars.`;
  const first = rollup.volume.months[0];
  const last = rollup.volume.months.at(-1);
  return `Last 12 months, ${first?.label ?? ""} through ${last?.label ?? ""}, ending ${through}.${partial} The dashed line is the mean of these bars.`;
}
