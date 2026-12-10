import { useEffect, useRef, useState, type ReactNode } from "react";
import { AtSign, Ban, ChevronRight, Globe, Layers, Plus, RefreshCw, Tag, X } from "lucide-react";
import type { Space, SpaceKeywordRule, SpaceRules, SpaceThumb } from "../../spaces/spaceTypes";
import { spacesActions, useSpaces } from "../../spaces/spacesStore";
import { keywordRuleLabel, parseDomainInput, parseEmailInput, parseExclusionInput, parseKeywordRuleInput } from "../../spaces/spaceRules";
import { sameThumb, thumbOptions } from "../../spaces/spaceThumb";
import { metadataBytes } from "../../spaces/spaceFiles";
import { PersonAvatar, RailSec, SpaceThumbView, formatBytes, shortDay } from "./spaceUi";
import type { SpaceData } from "./useSpaceData";
import { SharedConfigureRail, SharedConfigureSections } from "./SharedParts";
import { sharedActions, useSharedView } from "../../spaces/sharedStore";
import { useAppSelector } from "../../store";

/** Configure (Figma S6). Every change applies right away and only backfills what is new. */
export function SpaceConfigure({ space, data }: { space: Space; data: SpaceData }) {
  const [name, setName] = useState(space.name);
  useEffect(() => setName(space.name), [space.id, space.name]);
  const commitName = () => {
    if (name.trim() && name !== space.name) spacesActions.rename(space.id, name);
    else setName(space.name);
  };
  const shared = useSharedView(space);
  const peopleBook = useAppSelector((s) => s.people);
  const isOwner = !shared || shared.me?.role === "owner";
  const setRules = (fn: (rules: SpaceRules) => SpaceRules) => {
    if (!isOwner) return;
    spacesActions.setRules(space.id, fn);
    // A shared Space's people and domains live on the server; the owner's edits go there too.
    if (shared) {
      const next = fn(space.rules);
      void sharedActions.setRules(shared.spaceId, { domains: next.domains, emails: next.emails, exclusions: next.exclusions });
    }
  };
  const people = data.roster.members.length;
  const threads = data.match.threads.length;
  const bytes = metadataBytes(threads, data.files.length);
  return (
    <>
      <header className="sp-topbar">
        <nav className="sp-crumbs" aria-label="Breadcrumb">
          <button type="button" className="sp-crumb-root sp-t-tab" onClick={() => spacesActions.configure(false)}>
            Spaces
          </button>
          <ChevronRight aria-hidden />
          <SpaceThumbView space={space} thumb={space.thumb} size="md" />
          <button type="button" className="sp-crumb-link sp-t-tab-active sp-trunc" style={{ maxWidth: 200 }} onClick={() => spacesActions.configure(false)}>
            {space.name}
          </button>
          <ChevronRight aria-hidden />
          <span className="sp-t-tab-active">Configure</span>
        </nav>
        <span className="sp-grow" />
        <button type="button" className="sp-btn is-primary" onClick={() => { commitName(); spacesActions.configure(false); }}>
          Done
        </button>
      </header>
      <div className="sp-content">
        <div className="sp-main">
          <div className="sp-cfg">
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <h1 className="sp-t-title" style={{ margin: 0, display: "flex", gap: 6, alignItems: "baseline" }}>
                <span style={{ flex: "none" }}>Configure</span>
                <input
                  className="sp-cfg-title sp-t-title"
                  value={name}
                  aria-label="Space name"
                  autoFocus={space.name === "New Space"}
                  onFocus={(e) => space.name === "New Space" && e.currentTarget.select()}
                  onChange={(e) => setName(e.target.value)}
                  onBlur={commitName}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                    if (e.key === "Escape") setName(space.name);
                  }}
                />
              </h1>
              <span className="sp-t-settings-row sp-c2">
                {shared && !isOwner ? "Only the owner can change who’s in this Space." : "Changes apply right away and only backfill what’s new."}
              </span>
            </div>

            {shared ? <SharedConfigureSections space={space} view={shared} people={peopleBook} /> : null}

            <CfgSection title="Thumbnail" hint="Auto-fetched from the Space’s domains">
              <ThumbPicker space={space} />
            </CfgSection>

            <CfgSection title="Who’s in this Space" hint={`${people} ${people === 1 ? "person" : "people"} · ${threads} threads`}>
              <CfgRow label="Domains" hint="Anyone at these domains">
                {space.rules.domains.map((d) => (
                  <RulePill key={d} kind="domain" label={`@${d}`} onRemove={() => setRules((r) => ({ ...r, domains: r.domains.filter((x) => x !== d) }))} />
                ))}
                <RuleAdder label="Add domain" placeholder="evolutionpgs.com" parse={parseDomainInput} onAdd={(d) => setRules((r) => ({ ...r, domains: [...r.domains, d] }))} />
              </CfgRow>
              <CfgRow label="Individual emails" hint="People outside those domains">
                {space.rules.emails.map((e) => (
                  <RulePill key={e} kind="email" label={e} onRemove={() => setRules((r) => ({ ...r, emails: r.emails.filter((x) => x !== e) }))} />
                ))}
                <RuleAdder label="Add email" placeholder="name@gmail.com" parse={parseEmailInput} onAdd={(e) => setRules((r) => ({ ...r, emails: [...r.emails, e] }))} />
              </CfgRow>
              <CfgRow label="Exclusions" hint="Never part of this Space">
                {space.rules.exclusions.map((e) => (
                  <RulePill key={e} kind="exclude" label={e} onRemove={() => setRules((r) => ({ ...r, exclusions: r.exclusions.filter((x) => x !== e) }))} />
                ))}
                <RuleAdder label="Exclude" placeholder="noreply@ or billing@x.com" parse={parseExclusionInput} onAdd={(e) => setRules((r) => ({ ...r, exclusions: [...r.exclusions, e] }))} />
              </CfgRow>
              {shared ? null : (
              <CfgRow label="Keyword & label rules" hint="Optional · for personal addresses" last>
                {space.rules.keywordRules.map((k, i) => (
                  <RulePill key={`${k.kind}:${k.value}`} kind="keyword" label={keywordRuleLabel(k)} onRemove={() => setRules((r) => ({ ...r, keywordRules: r.keywordRules.filter((_, j) => j !== i) }))} />
                ))}
                <RuleAdder<SpaceKeywordRule>
                  label="Add rule"
                  placeholder="label: Clients/EPGS or subject: RevPASS"
                  parse={parseKeywordRuleInput}
                  onAdd={(k) => setRules((r) => ({ ...r, keywordRules: [...r.keywordRules, k] }))}
                />
              </CfgRow>
              )}
            </CfgSection>

            <CfgSection title="Local storage & backfill" hint={`${formatBytes(bytes)} on this Mac`}>
              <CfgRow label="Kept long term">
                <span className="sp-t-hint sp-c2 sp-grow">Thread details, people, meetings, recap summaries, file details and the on-device topic index.</span>
              </CfgRow>
              <CfgRow label="Email bodies">
                <span className="sp-t-hint sp-c2 sp-grow">The 7-day rule stays. Older messages keep a short snippet and open in full from Gmail.</span>
              </CfgRow>
              <CfgRow label="Attachments" nowrap>
                <span className="sp-t-hint sp-c2 sp-grow">Open from Gmail on click. Keep offline for this Space</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={space.offlineAttachments}
                  aria-label="Keep attachments offline for this Space"
                  className={space.offlineAttachments ? "sp-switch is-on" : "sp-switch"}
                  onClick={() => spacesActions.setOfflineAttachments(space.id, !space.offlineAttachments)}
                />
              </CfgRow>
              <CfgRow label="Synced settings">
                <SyncLine />
              </CfgRow>
              <CfgRow label="Last backfill" nowrap last>
                <span className="sp-t-hint sp-c2 sp-grow">
                  {space.backfill.finishedAt
                    ? `${shortDay(space.backfill.finishedAt, data.now)} · ${threads} threads · ${data.files.length} files · ${meetingCount(data)} meetings`
                    : space.backfill.status === "history" || space.backfill.status === "local"
                      ? `Running · ${space.backfill.historyFound} threads found so far`
                      : "Not run yet"}
                </span>
                <button type="button" className="sp-btn is-neutral" onClick={() => spacesActions.rerun(space.id)}>
                  <RefreshCw aria-hidden />
                  Re-run backfill
                </button>
              </CfgRow>
            </CfgSection>

            {shared ? null : (
            <button
              type="button"
              className="sp-danger-link sp-t-hint"
              onClick={() => {
                if (window.confirm(`Delete “${space.name}”? Mail stays in Gmail; only the Space goes.`)) spacesActions.remove(space.id);
              }}
            >
              Delete this Space
            </button>
            )}
          </div>
        </div>
        {shared ? <SharedConfigureRail space={space} view={shared} people={peopleBook} /> : (
        <aside className="sp-rail" aria-label="Matched now">
          <RailSec title="Matched now" hint="Live" hintIcon={<RefreshCw aria-hidden />} gap={10}>
            <div className="sp-stats">
              {(
                [
                  [people, "people"],
                  [threads, "threads"],
                  [meetingCount(data), "meetings"],
                ] as const
              ).map(([n, l]) => (
                <div key={l} className="sp-stat">
                  <span className="sp-t-stat">{n}</span>
                  <span className="sp-t-count sp-c3">{l}</span>
                </div>
              ))}
            </div>
          </RailSec>
          <RailSec title="People" hint={people} gap={0}>
            {data.roster.members.slice(0, 12).map((m) => (
              <div key={m.email} className="sp-match is-person">
                <PersonAvatar email={m.email} name={m.name} people={data.people} size={20} />
                <span className="sp-person-who">
                  <span className="sp-t-chip-name sp-trunc">{m.name}</span>
                  {m.name.toLowerCase() !== m.email.toLowerCase() ? <span className="sp-t-count sp-c3 sp-trunc">{m.email}</span> : null}
                </span>
                {m.matchedBy.kind === "email" ? <AtSign aria-hidden /> : <Globe aria-hidden />}
              </div>
            ))}
            {people === 0 ? <span className="sp-t-hint sp-c3">Add a domain or an email to start.</span> : null}
          </RailSec>
          <RailSec title="Excluded" hint={`${data.match.excludedThreads} threads hidden`} gap={0}>
            {data.match.excluded.map((e) => (
              <div key={e.rule} className="sp-match is-excluded">
                <Ban aria-hidden />
                <span className="sp-t-chip-name sp-trunc sp-grow">{e.rule}</span>
                <span className="sp-t-count sp-c3">
                  {e.threads} {e.threads === 1 ? "thread" : "threads"}
                </span>
              </div>
            ))}
            {data.match.excluded.length === 0 ? <span className="sp-t-hint sp-c3">Nothing excluded.</span> : null}
          </RailSec>
        </aside>
        )}
      </div>
    </>
  );
}

function SyncLine() {
  const cloud = useSpaces((s) => s.cloud);
  const text =
    cloud.status === "off"
      ? "Saved on this Mac. Rules, thumbnail, pins and note sync to your account once Supabase is set up."
      : cloud.status === "syncing"
        ? "Syncing rules, thumbnail, pins and note to your account…"
        : cloud.status === "synced"
          ? `Rules, thumbnail, pins and note are synced to your Google-linked account${cloud.lastSyncedAt ? ` · ${new Date(cloud.lastSyncedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : ""}. Mail stays on this Mac unless this Space is shared.`
          : cloud.status === "offline"
            ? "Offline. Changes are saved here and sync when you are back online."
            : `Sync paused: ${cloud.error ?? "unknown error"}`;
  return (
    <>
      <span className={`sp-t-hint sp-grow ${cloud.status === "error" ? "sp-error" : "sp-c2"}`}>{text}</span>
      {cloud.status === "error" || cloud.status === "offline" ? (
        <button type="button" className="sp-btn is-ghost" onClick={() => spacesActions.syncNow()}>
          Retry
        </button>
      ) : null}
    </>
  );
}

function CfgSection({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section>
      <div className="sp-cfg-sec-head">
        <span className="sp-t-section">{title}</span>
        <span className="sp-grow" />
        {hint ? <span className="sp-t-count sp-c3">{hint}</span> : null}
      </div>
      <div className="sp-cfg-box">{children}</div>
    </section>
  );
}

function CfgRow({ label, hint, children, last, nowrap }: { label: string; hint?: string; children: ReactNode; last?: boolean; nowrap?: boolean }) {
  return (
    <div className="sp-cfg-row" style={last ? { borderBottom: 0 } : undefined}>
      <div className="sp-cfg-label">
        <span className="sp-t-settings-row">{label}</span>
        {hint ? <span className="sp-t-hint sp-c3">{hint}</span> : null}
      </div>
      <div className={nowrap ? "sp-cfg-val is-nowrap" : "sp-cfg-val"}>{children}</div>
    </div>
  );
}

const PILL_ICON = { domain: Globe, email: AtSign, exclude: Ban, keyword: Tag } as const;

function RulePill({ kind, label, onRemove }: { kind: keyof typeof PILL_ICON; label: string; onRemove: () => void }) {
  const Icon = PILL_ICON[kind];
  return (
    <span className={kind === "exclude" ? "sp-rule is-exclude" : "sp-rule"}>
      <Icon aria-hidden />
      <span className="sp-t-chip-name sp-trunc">{label}</span>
      <button type="button" aria-label={`Remove ${label}`} onClick={onRemove}>
        <X aria-hidden />
      </button>
    </span>
  );
}

function RuleAdder<T>({ label, placeholder, parse, onAdd }: { label: string; placeholder: string; parse: (raw: string) => T | null; onAdd: (value: T) => void }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [bad, setBad] = useState(false);
  const commit = () => {
    if (!value.trim()) {
      setOpen(false);
      return;
    }
    const parsed = parse(value);
    if (parsed === null) {
      setBad(true);
      return;
    }
    onAdd(parsed);
    setValue("");
    setBad(false);
  };
  if (!open) {
    return (
      <button type="button" className="sp-btn is-ghost" onClick={() => setOpen(true)}>
        <Plus aria-hidden />
        {label}
      </button>
    );
  }
  return (
    <input
      className={bad ? "sp-rule-input is-bad" : "sp-rule-input"}
      autoFocus
      value={value}
      placeholder={placeholder}
      aria-label={label}
      aria-invalid={bad}
      onChange={(e) => {
        setValue(e.target.value);
        setBad(false);
      }}
      onBlur={() => {
        if (!value.trim()) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        }
        if (e.key === "Escape") {
          setValue("");
          setOpen(false);
        }
      }}
    />
  );
}

/** Shrink an upload to a 96px square so it stays small on disk and in the synced row. */
async function shrinkImage(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("not an image"));
      el.src = url;
    });
    const size = 96;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d")!;
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    const png = canvas.toDataURL("image/png");
    return png.length <= 60_000 ? png : canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function ThumbPicker({ space }: { space: Space }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const options = thumbOptions(space);
  const pick = (thumb: SpaceThumb) => spacesActions.setThumb(space.id, thumb);
  return (
    <>
      <div className="sp-thumbopts">
        {options.map((thumb) => {
          const on = sameThumb(thumb, space.thumb);
          const caption = thumb.kind === "domain" ? thumb.domain : thumb.kind === "monogram" ? "Monogram or icon" : "Your image";
          return (
            <button key={caption} type="button" className={on ? "sp-thumbopt is-on" : "sp-thumbopt"} aria-pressed={on} onClick={() => pick(thumb)}>
              {thumb.kind === "monogram" ? (
                <span className="sp-thumbpair">
                  <SpaceThumbView space={space} thumb={thumb} size="lg" />
                  <span className="sp-icontile" aria-hidden>
                    <Layers />
                  </span>
                </span>
              ) : (
                <SpaceThumbView space={space} thumb={thumb} size="lg" />
              )}
              <span className="sp-t-count sp-trunc">{caption}</span>
            </button>
          );
        })}
        <button type="button" className="sp-thumbopt is-dashed" onClick={() => input.current?.click()}>
          <span className="sp-icontile is-upload" aria-hidden>
            <Plus />
          </span>
          <span className="sp-t-count sp-trunc">Upload custom</span>
        </button>
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
          hidden
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            try {
              setError(null);
              pick({ kind: "custom", dataURL: await shrinkImage(file) });
            } catch {
              setError("That file is not an image z8l can read.");
            }
          }}
        />
      </div>
      {error ? <div className="sp-t-hint sp-error" style={{ padding: "0 12px 10px" }}>{error}</div> : null}
    </>
  );
}

/** Calendar events plus meetings known only from invite emails, without double counting. */
function meetingCount(data: SpaceData): number {
  const fromMail = data.timeline.filter((i) => i.kind === "meeting" || i.kind === "upcoming").length;
  return Math.max(data.match.meetings.length, fromMail);
}
