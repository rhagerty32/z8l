import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { desktopAPI, type HubSpotRecord } from "../desktopApi";
import { kindLabel, toggleHubSpotAssociation, useHubSpotAssociations } from "../hubspotAssociations";
import { hubspotAddressConfigured, setHubSpotTracking, useHubSpot } from "../hubspotStore";
import { HubSpotIcon } from "../icons";

export function ComposerHubSpotMenu({
  draftId,
  recipientEmails,
}: {
  draftId: string;
  recipientEmails: string[];
}) {
  const hubspot = useHubSpot();
  const associated = useHubSpotAssociations(draftId);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<HubSpotRecord[]>([]);
  const [suggested, setSuggested] = useState<HubSpotRecord[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ bottom: 0, left: 0 });
  const associatedKeys = new Set(associated.map((item) => `${item.kind}:${item.id}`));

  const updatePosition = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    setPosition({
      bottom: window.innerHeight - rect.top + 6,
      left: Math.min(rect.left, window.innerWidth - 360),
    });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onReflow = () => updatePosition();
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onReflow);
    window.addEventListener("scroll", onReflow, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onReflow);
      window.removeEventListener("scroll", onReflow, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !hubspot.apiConfigured) return;
    const api = desktopAPI();
    if (!api?.hubspotSuggest) return;
    let cancelled = false;
    void api
      .hubspotSuggest(recipientEmails)
      .then((rows) => {
        if (!cancelled) setSuggested(rows);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load HubSpot records.");
      });
    return () => {
      cancelled = true;
    };
  }, [open, recipientEmails.join("|")]);

  useEffect(() => {
    const q = query.trim();
    if (!open || !hubspot.apiConfigured || q.length < 2) {
      setHits([]);
      setSearching(false);
      return;
    }
    const search = desktopAPI()?.hubspotSearch;
    if (!search) return;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void search(q)
        .then((rows) => {
          setHits(rows);
          setError(null);
        })
        .catch((err: unknown) => {
          setHits([]);
          setError(err instanceof Error ? err.message : "Search failed.");
        })
        .finally(() => setSearching(false));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [open, query]);

  const unusedSuggested = suggested.filter((item) => !associatedKeys.has(`${item.kind}:${item.id}`));
  const unusedHits = hits.filter((item) => !associatedKeys.has(`${item.kind}:${item.id}`));

  return (
    <div className={open ? "composer-hubspot-menu is-open" : "composer-hubspot-menu"} ref={rootRef}>
      <button
        ref={triggerRef}
        className={open || associated.length > 0 ? "composer-tool is-active" : "composer-tool"}
        type="button"
        title={associated.length ? `HubSpot · ${associated.length} attached` : "HubSpot"}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={associated.length ? `HubSpot, ${associated.length} attached` : "HubSpot"}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((on) => !on)}
      >
        <HubSpotIcon size={15} />
        {associated.length > 0 ? (
          <span className="hubspot-assoc-count" aria-hidden>
            {associated.length}
          </span>
        ) : null}
      </button>
      {open ? (
        <div
          ref={popoverRef}
          className="composer-size-popover composer-hubspot-popover"
          role="dialog"
          aria-label="HubSpot"
          style={{
            position: "fixed",
            bottom: position.bottom,
            left: Math.max(8, position.left),
          }}
        >
          {hubspotAddressConfigured(hubspot.bccAddress) ? (
            <label className="composer-hubspot-option">
              <input
                type="checkbox"
                checked={hubspot.trackingEnabled}
                onChange={(e) => setHubSpotTracking(e.target.checked)}
              />
              Track with HubSpot
            </label>
          ) : null}

          {!hubspot.apiConfigured ? (
            <p className="hubspot-assoc-hint">
              Add a private app token in Settings → Plugins to attach contacts, companies, and deals.
            </p>
          ) : null}

          {hubspot.apiConfigured && associated.length > 0 ? (
            <div className="hubspot-assoc-chips">
              {associated.map((item) => (
                <button
                  key={`${item.kind}:${item.id}`}
                  className="hubspot-chip"
                  type="button"
                  onClick={() => toggleHubSpotAssociation(draftId, item)}
                >
                  <span className="hubspot-chip-kind">{kindLabel(item.kind)}</span>
                  {item.name}
                  <span aria-hidden>×</span>
                </button>
              ))}
            </div>
          ) : null}

          {hubspot.apiConfigured && unusedSuggested.length > 0 && query.trim().length < 2 ? (
            <div className="hubspot-assoc-section">
              <div className="hubspot-assoc-label">From this email</div>
              {unusedSuggested.map((item) => (
                <button
                  key={`${item.kind}:${item.id}`}
                  className="hubspot-assoc-row"
                  type="button"
                  onClick={() => toggleHubSpotAssociation(draftId, item)}
                >
                  <span className="hubspot-assoc-kind">{kindLabel(item.kind)}</span>
                  <span className="hubspot-assoc-copy">
                    <strong>{item.name}</strong>
                    {item.subtitle ? <span>{item.subtitle}</span> : null}
                  </span>
                </button>
              ))}
            </div>
          ) : null}

          {hubspot.apiConfigured ? (
            <>
              <input
                className="hubspot-assoc-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search contacts, companies, deals"
              />
              {error ? <p className="hubspot-assoc-error">{error}</p> : null}
              {query.trim().length >= 2 ? (
                <div className="hubspot-assoc-section">
                  {searching && unusedHits.length === 0 ? (
                    <div className="hubspot-assoc-empty is-loading">Searching…</div>
                  ) : unusedHits.length === 0 ? (
                    <div className="hubspot-assoc-empty">No matching records.</div>
                  ) : (
                    unusedHits.map((item) => (
                      <button
                        key={`${item.kind}:${item.id}`}
                        className="hubspot-assoc-row"
                        type="button"
                        onClick={() => {
                          toggleHubSpotAssociation(draftId, item);
                          setQuery("");
                        }}
                      >
                        <span className="hubspot-assoc-kind">{kindLabel(item.kind)}</span>
                        <span className="hubspot-assoc-copy">
                          <strong>{item.name}</strong>
                          {item.subtitle ? <span>{item.subtitle}</span> : null}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
