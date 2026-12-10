import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { initialsFrom } from "../../person";
import type { Person } from "../../types";
import { Avatar } from "../Avatar";
import type { Space, SpaceThumb } from "../../spaces/spaceTypes";
import { SWATCH_FILL, monogramLetter, swatchFor as swatchForName } from "../../spaces/spaceThumb";
import { displayName } from "../../spaces/spacePeople";
import { ensureDomainIcon, useSpaces } from "../../spaces/spacesStore";

/** Space thumbnail: the domain's own icon, a custom upload, or a monogram when neither loads. */
export function SpaceThumbView({ space, thumb, size = "sm" }: { space: Pick<Space, "name">; thumb: SpaceThumb; size?: "sm" | "md" | "lg" }) {
  const domain = thumb.kind === "domain" ? thumb.domain : "";
  useEffect(() => {
    if (domain) ensureDomainIcon(domain);
  }, [domain]);
  const bundled = useSpaces((s) => (domain ? s.domainIcons[domain] : undefined));
  const cls = `sp-thumb${size === "sm" ? "" : ` is-${size}`}`;
  if (thumb.kind === "custom") {
    return (
      <span className={`${cls} is-custom`} aria-hidden>
        <img src={thumb.dataURL} alt="" draggable={false} />
      </span>
    );
  }
  if (thumb.kind === "domain") {
    if (bundled) {
      return (
        <span className={`${cls} is-logo`} aria-hidden>
          <img src={bundled} alt="" draggable={false} />
        </span>
      );
    }
  }
  const color = thumb.kind === "monogram" && thumb.color ? thumb.color : undefined;
  const swatch = SWATCH_FILL[color ?? swatchForName(space.name)];
  return (
    <span className={cls} style={{ background: swatch.fill, color: swatch.ink }} aria-hidden>
      {monogramLetter(space.name, thumb.kind === "monogram" ? thumb.letter : undefined)}
    </span>
  );
}

const PERSON_COLORS: Person["color"][] = ["green", "purple", "orange", "pink", "blue", "cyan", "red", "yellow"];

/** A Person for any address: the synced contact when we have one, else a stable color and initials. */
export function personFor(email: string, people: Record<string, Person>, name?: string): Person {
  const known = people[email] ?? people[email.toLowerCase()];
  if (known) return known;
  const label = name || displayName(email, people);
  let hash = 0;
  for (const ch of email.toLowerCase()) hash = (hash * 33 + ch.codePointAt(0)!) >>> 0;
  return { name: label, email, initials: initialsFrom(label), color: PERSON_COLORS[hash % PERSON_COLORS.length] };
}

export function PersonAvatar({ email, people, size, name }: { email: string; people: Record<string, Person>; size: number; name?: string }) {
  const person = useMemo(() => personFor(email, people, name), [email, people, name]);
  return <Avatar person={person} size={size} />;
}

export function Spinner() {
  return (
    <svg className="sp-spin" viewBox="0 0 12 12" aria-hidden>
      <circle className="sp-spin-track" cx="6" cy="6" r="4.75" />
      <circle className="sp-spin-arc" cx="6" cy="6" r="4.75" strokeDasharray="9 30" />
    </svg>
  );
}

export function RailSec({ title, hint, hintIcon, action, children, gap }: { title: string; hint?: ReactNode; hintIcon?: ReactNode; action?: ReactNode; children: ReactNode; gap?: number }) {
  return (
    <section className="sp-rail-sec" style={gap !== undefined ? { gap } : undefined}>
      <div className="sp-rail-head">
        <span className="sp-t-label sp-grow">{title}</span>
        {hintIcon}
        {hint !== undefined ? <span className="sp-t-count">{hint}</span> : null}
        {action}
      </div>
      {children}
    </section>
  );
}

export function Prop({ k, icon, children, tone }: { k: string; icon?: ReactNode; children: ReactNode; tone?: "warn" | "muted" | "note" | "dot" }) {
  const cls = tone === "warn" ? "sp-prop is-warn" : tone === "muted" ? "sp-prop is-muted" : tone === "note" ? "sp-prop is-note-ink" : "sp-prop";
  return (
    <div className={cls}>
      <span className="sp-prop-key sp-t-hint">{k}</span>
      {tone === "dot" ? <span className="sp-prop-dot" aria-hidden /> : icon}
      <span className={`sp-prop-val sp-t-chip-name sp-trunc${tone === "muted" ? " sp-c3" : ""}`}>{children}</span>
    </div>
  );
}

export function GroupHead({ icon, title, count, hint, warn, children }: { icon: ReactNode; title: string; count?: number | null; hint?: ReactNode; warn?: boolean; children?: ReactNode }) {
  const [open, setOpen] = useState(true);
  const hintNode = typeof hint === "string" ? <span className="sp-t-count sp-c3">{hint}</span> : hint;
  return (
    <>
      <div className={warn ? "sp-group-head is-warn" : "sp-group-head"}>
        <button type="button" className="sp-group-toggle" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          <ChevronDown className={open ? "sp-group-chevron" : "sp-group-chevron is-shut"} aria-hidden />
          {icon}
          <span className="sp-t-label">{title}</span>
          {count !== undefined && count !== null ? <span className="sp-t-list-count">{count}</span> : null}
          <span className="sp-grow" />
        </button>
        {hintNode}
      </div>
      {open ? children : null}
    </>
  );
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function shortDay(ms: number, now: number): string {
  const d = new Date(ms);
  const today = new Date(now);
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return `Today, ${time}`;
  const y = new Date(now - 86_400_000);
  if (d.toDateString() === y.toDateString()) return `Yesterday, ${time}`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
