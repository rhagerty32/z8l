import { useState, type CSSProperties, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { bucketMean, lensCount, type StatsLens, type VolumeBucket } from "../mailStats";

/**
 * The stats bar chart: mean line, hover tooltip anchored to the tallest
 * bar, received/sent stacking. Shared by Stats for nerds and its advanced
 * pages so every bar chart in stats looks and behaves the same.
 */

function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

function formatAverage(value: number): string {
  return value.toLocaleString("en-US", { maximumFractionDigits: 1 });
}

function chartStyle(vars: Record<`--${string}`, number>, style?: CSSProperties): CSSProperties {
  return { ...style, ...vars };
}

export function heatDetail(received: number, sent: number, lens: StatsLens, averaged = false): string {
  const format = averaged ? formatAverage : formatCount;
  const suffix = averaged ? " a year" : "";
  if (lens === "received") return `${format(received)} received${suffix}`;
  if (lens === "sent") return `${format(sent)} sent${suffix}`;
  if (received + sent === 0) return "No messages";
  return `${format(received)} received · ${format(sent)} sent${suffix}`;
}

export type ChartTip = { key: string; title: string; detail: string; left: number; top: number };

export function StatsTip({ tip }: { tip: ChartTip }) {
  return createPortal(
    <div className="stats-tip" style={{ left: tip.left, top: tip.top }} role="tooltip">
      <strong>{tip.title}</strong>
      <span>{tip.detail}</span>
    </div>,
    document.body,
  );
}

/** Top of the tallest bar in a column. The tip sits above that and ignores the pointer. */
export function barAnchor(col: HTMLElement): { left: number; top: number } {
  const colRect = col.getBoundingClientRect();
  const bars = [...col.querySelectorAll<HTMLElement>(".stats-hour, .stats-stack")].filter(
    (bar) => bar.getBoundingClientRect().height >= 1,
  );
  const top = bars.length ? Math.min(...bars.map((bar) => bar.getBoundingClientRect().top)) : colRect.bottom;
  return { left: colRect.left + colRect.width / 2, top };
}

export function StatsBarChart({
  buckets,
  lens = "received",
  pending = false,
  formatDetail,
  formatMean,
  ariaLabel = "Message counts",
}: {
  buckets: VolumeBucket[];
  lens?: StatsLens;
  pending?: boolean;
  /** Tooltip detail override (advanced stats: durations, bytes, …). */
  formatDetail?: (bucket: VolumeBucket) => string;
  formatMean?: (mean: number) => string;
  ariaLabel?: string;
}) {
  const mean = bucketMean(buckets, lens);
  const peak = Math.max(1, mean, ...buckets.map((bucket) => lensCount(bucket, lens)));
  const [tip, setTip] = useState<ChartTip | null>(null);
  return (
    <div
      className="stats-plot"
      role="img"
      aria-label={ariaLabel}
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
          detail: formatDetail
            ? formatDetail(buckets.find((bucket) => bucket.key === key) ?? { key, label: "", received: 0, sent: 0 })
            : heatDetail(Number(hit.dataset.received ?? 0), Number(hit.dataset.sent ?? 0), lens),
          left: anchor.left,
          top: anchor.top,
        });
      }}
      onMouseLeave={() => setTip(null)}
    >
      <div className="stats-plot-area">
        {mean > 0 ? (
          <div className="stats-mean" style={{ bottom: `${(mean / peak) * 100}%` }}>
            <span>Mean {formatMean ? formatMean(mean) : formatCount(mean)}</span>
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

export function Legend() {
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

/**
 * Trend line in the same plot frame as the bars: hover (or press) anywhere
 * on the plot and the nearest point gets the same tooltip the bars use.
 */
export function StatsLineChart({
  points,
  formatDetail,
  ariaLabel = "Trend",
}: {
  points: { label: string; value: number }[];
  formatDetail?: (point: { label: string; value: number }) => string;
  ariaLabel?: string;
}) {
  const [hot, setHot] = useState<number | null>(null);
  const [tip, setTip] = useState<ChartTip | null>(null);
  const peak = Math.max(1, ...points.map((point) => point.value));
  const width = 640;
  const height = 120;
  const x = (index: number) => (points.length <= 1 ? width / 2 : (index / (points.length - 1)) * (width - 16) + 8);
  const y = (value: number) => height - 6 - (value / peak) * (height - 22);
  const path = points.map((point, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(1)},${y(point.value).toFixed(1)}`).join(" ");
  const labelEvery = points.length > 14 ? 3 : points.length > 8 ? 2 : 1;
  const show = (event: MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (points.length === 0 || rect.width === 0) return;
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const index = Math.round(ratio * (points.length - 1));
    const point = points[index]!;
    setHot(index);
    setTip({
      key: `${point.label}-${index}`,
      title: point.label,
      detail: formatDetail ? formatDetail(point) : formatCount(point.value),
      left: rect.left + (x(index) / width) * rect.width,
      top: rect.top + (y(point.value) / height) * rect.height,
    });
  };
  return (
    <div
      className="stats-plot"
      role="img"
      aria-label={ariaLabel}
      onMouseMove={show}
      onMouseDown={show}
      onMouseLeave={() => {
        setHot(null);
        setTip(null);
      }}
    >
      <svg className="stats-line" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden>
        <path d={path} fill="none" stroke="var(--stats-accent)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        {points.map((point, index) => (
          <circle
            key={`${point.label}-${index}`}
            cx={x(index)}
            cy={y(point.value)}
            r={hot === index ? 4 : 2.5}
            fill="var(--stats-accent)"
          />
        ))}
      </svg>
      <div className="stats-plot-labels">
        {points.map((point, index) => (
          <span key={`${point.label}-${index}`} className={hot === index ? "stats-col-label is-hot" : "stats-col-label"}>
            {index % labelEvery === 0 ? point.label : ""}
          </span>
        ))}
      </div>
      {tip ? <StatsTip tip={tip} /> : null}
    </div>
  );
}

const PIE_COLORS = [
  "var(--stats-accent)",
  "#7fb069",
  "#e0a458",
  "#9b7ede",
  "#5aa9e6",
  "#e26d5a",
  "#4ecdc4",
  "#c9a227",
  "#8d99ae",
  "#ef476f",
];

/**
 * Pie for parts-of-a-whole, with the same hover tooltip as the bars and a
 * legend that doubles as labels (name, share, value). Hovering a legend
 * row highlights its slice too.
 */
export function StatsPieChart({
  slices,
  formatValue = formatCount,
  ariaLabel = "Pie chart",
}: {
  slices: { label: string; value: number; detail?: string }[];
  formatValue?: (value: number) => string;
  ariaLabel?: string;
}) {
  const [hot, setHot] = useState<number | null>(null);
  const [tip, setTip] = useState<ChartTip | null>(null);
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  if (total <= 0) return null;
  const size = 220;
  const center = size / 2;
  const radius = center - 4;
  let angle = -Math.PI / 2;
  const paths = slices.map((slice, index) => {
    const sweep = (slice.value / total) * Math.PI * 2;
    const start = angle;
    angle += sweep;
    const end = angle;
    const x1 = center + radius * Math.cos(start);
    const y1 = center + radius * Math.sin(start);
    const x2 = center + radius * Math.cos(end);
    const y2 = center + radius * Math.sin(end);
    const large = sweep > Math.PI ? 1 : 0;
    const d =
      slices.length === 1
        ? `M${center - radius},${center} a${radius},${radius} 0 1,0 ${radius * 2},0 a${radius},${radius} 0 1,0 ${-radius * 2},0`
        : `M${center},${center} L${x1.toFixed(2)},${y1.toFixed(2)} A${radius},${radius} 0 ${large} 1 ${x2.toFixed(2)},${y2.toFixed(2)} Z`;
    return { d, color: PIE_COLORS[index % PIE_COLORS.length]!, slice, index };
  });
  const show = (index: number, clientX: number, clientY: number) => {
    const slice = slices[index]!;
    setHot(index);
    setTip({
      key: slice.label,
      title: slice.label,
      detail: `${formatValue(slice.value)} · ${((slice.value / total) * 100).toFixed(1)}%`,
      left: clientX,
      top: clientY,
    });
  };
  const hide = () => {
    setHot(null);
    setTip(null);
  };
  return (
    <div className="stats-pie" role="img" aria-label={ariaLabel} onMouseLeave={hide}>
      <ul className="stats-pie-legend">
        {slices.map((slice, index) => (
          <li
            key={slice.label}
            className={hot === index ? "is-hot" : undefined}
            onMouseMove={(event) => show(index, event.clientX, event.clientY)}
            onMouseDown={(event) => show(index, event.clientX, event.clientY)}
          >
            <i style={{ background: PIE_COLORS[index % PIE_COLORS.length] }} aria-hidden />
            <span>{slice.label}</span>
            <strong>
              {((slice.value / total) * 100).toFixed(1)}% · {formatValue(slice.value)}
              {slice.detail ? ` · ${slice.detail}` : ""}
            </strong>
          </li>
        ))}
      </ul>
      <svg viewBox={`0 0 ${size} ${size}`} className="stats-pie-svg" aria-hidden>
        {paths.map(({ d, color, slice, index }) => (
          <path
            key={slice.label}
            d={d}
            fill={color}
            opacity={hot === null || hot === index ? 1 : 0.35}
            stroke="var(--bg-elev)"
            strokeWidth="1.5"
            onMouseMove={(event) => show(index, event.clientX, event.clientY)}
            onMouseDown={(event) => show(index, event.clientX, event.clientY)}
          />
        ))}
      </svg>
      {tip ? <StatsTip tip={tip} /> : null}
    </div>
  );
}
