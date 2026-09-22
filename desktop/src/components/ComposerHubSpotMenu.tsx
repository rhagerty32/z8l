import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Search } from "lucide-react";
import hubspotIcon from "../assets/hubspot.webp";
import { desktopAPI, type HubSpotRecord } from "../desktopApi";
import { kindLabel, toggleHubSpotAssociation, useHubSpotAssociations } from "../hubspotAssociations";
import {
  filterHubSpotPreview,
  HUBSPOT_PREVIEW_SUGGESTIONS,
  hubspotAddressConfigured,
  setHubSpotTracking,
  useHubSpot,
} from "../hubspotStore";
import { HubSpotIcon } from "../icons";
import type { ShortcutBinding } from "../shortcuts";
import { isUiPreviewEnv } from "../uiPreview";
import { ShortcutKeys } from "./ShortcutHint";
import { placeComposerPopover } from "./ComposerSizeMenu";

const ESCAPE_BINDING: ShortcutBinding = { key: "escape" };
const ENTER_BINDING: ShortcutBinding = { key: "enter" };
const UP_BINDING: ShortcutBinding = { key: "arrowup" };
const DOWN_BINDING: ShortcutBinding = { key: "arrowdown" };
const TAB_BINDING: ShortcutBinding = { key: "tab" };

function previewFallback(): boolean {
  return isUiPreviewEnv() && !desktopAPI()?.hubspotSuggest;
}

function cycleFocus(
  event: ReactKeyboardEvent,
  items: HTMLElement[],
  onIndex?: (index: number) => void,
) {
  if (!["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return false;
  if (!items.length) return false;
  const active = event.target instanceof HTMLElement ? items.indexOf(event.target) : -1;
  if (active < 0 && event.target !== event.currentTarget) return false;
  event.preventDefault();
  const last = items.length - 1;
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? last
        : event.key === "ArrowRight" || event.key === "ArrowDown"
          ? active < 0
            ? 0
            : (active + 1) % items.length
          : active < 0
            ? last
            : (active - 1 + items.length) % items.length;
  items[next]?.focus();
  onIndex?.(next);
  return true;
}

function itemButtons(root: HTMLElement | null): HTMLButtonElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLButtonElement>("[data-hubspot-item]")).filter(
    (el) => !el.disabled && el.offsetParent !== null,
  );
}

function focusables(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(
    root.querySelectorAll<HTMLElement>("button[data-hubspot-item], .composer-hubspot-search input"),
  ).filter((el) => !("disabled" in el && (el as HTMLButtonElement | HTMLInputElement).disabled));
}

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
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [position, setPosition] = useState({ left: 0, top: 0, width: 320, placed: false });
  const associatedKeys = new Set(associated.map((item) => `${item.kind}:${item.id}`));
  const canTrack = hubspotAddressConfigured(hubspot.bccAddress);
  const apiReady = hubspot.apiConfigured;

  const updatePosition = () => {
    const trigger = triggerRef.current;
    const popover = popoverRef.current;
    if (!trigger || !popover) return;
    const rect = trigger.getBoundingClientRect();
    const next = placeComposerPopover(rect, Math.max(popover.offsetWidth, 320), popover.offsetHeight);
    setPosition((prev) =>
      prev.left === next.left && prev.top === next.top && prev.width === next.width && prev.placed
        ? prev
        : { ...next, placed: true },
    );
  };

  useLayoutEffect(() => {
    if (!open) {
      setPosition((prev) => (prev.placed ? { ...prev, placed: false } : prev));
      return;
    }
    updatePosition();
    const popover = popoverRef.current;
    const ro = new ResizeObserver(updatePosition);
    if (popover) ro.observe(popover);
    const raf = window.requestAnimationFrame(() => {
      const node = popoverRef.current;
      if (node && node !== popover) ro.observe(node);
      updatePosition();
    });
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [open, query, associated.length, suggested.length, hits.length, searching, error, apiReady]);

  useLayoutEffect(() => {
    if (!open || !position.placed) return;
    const search = searchRef.current;
    const first = itemButtons(popoverRef.current)[0];
    const target = search ?? first;
    if (!target) return;
    target.focus();
    const id = window.requestAnimationFrame(() => {
      if (document.activeElement !== target) target.focus();
    });
    return () => window.cancelAnimationFrame(id);
  }, [open, position.placed, apiReady]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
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
    if (!open) {
      setQuery("");
      setHits([]);
      setError(null);
      setSelectedKey(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open || !apiReady) return;
    if (previewFallback()) {
      setSuggested(HUBSPOT_PREVIEW_SUGGESTIONS);
      setError(null);
      return;
    }
    const api = desktopAPI();
    if (!api?.hubspotSuggest) return;
    let cancelled = false;
    void api
      .hubspotSuggest(recipientEmails)
      .then((rows) => {
        if (!cancelled) {
          setSuggested(rows);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load HubSpot records.");
      });
    return () => {
      cancelled = true;
    };
  }, [open, apiReady, recipientEmails.join("|")]);

  useEffect(() => {
    const q = query.trim();
    if (!open || !apiReady || q.length < 2) {
      setHits([]);
      setSearching(false);
      return;
    }
    if (previewFallback()) {
      setSearching(false);
      setHits(filterHubSpotPreview(q));
      setError(null);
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
  }, [open, apiReady, query]);

  const unusedSuggested = suggested.filter((item) => !associatedKeys.has(`${item.kind}:${item.id}`));
  const unusedHits = hits.filter((item) => !associatedKeys.has(`${item.kind}:${item.id}`));
  const searchingNow = query.trim().length >= 2;
  const listRows = searchingNow ? unusedHits : unusedSuggested;
  const emptyCopy = !apiReady
    ? "Add a private app token in Settings → Plugins to attach contacts, companies, and deals."
    : searchingNow
      ? searching && unusedHits.length === 0
        ? "Searching…"
        : "No matching records."
      : associated.length === 0
        ? "No suggested records for this email."
        : "No other records from this email.";

  const attach = (item: HubSpotRecord, clearQuery = false) => {
    toggleHubSpotAssociation(draftId, item);
    if (clearQuery) setQuery("");
    setSelectedKey(`${item.kind}:${item.id}`);
  };

  const onPopoverKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    const items = itemButtons(popoverRef.current);
    const fields = focusables(popoverRef.current);

    if (event.key === "Tab" && fields.length) {
      const active = event.target instanceof HTMLElement ? fields.indexOf(event.target) : -1;
      if (active < 0) return;
      event.preventDefault();
      const next = event.shiftKey
        ? (active - 1 + fields.length) % fields.length
        : (active + 1) % fields.length;
      fields[next]?.focus();
      const key = fields[next]?.getAttribute("data-hubspot-key");
      if (key) setSelectedKey(key);
      return;
    }

    if (event.key === "Enter" && event.target instanceof HTMLButtonElement) {
      const key = event.target.getAttribute("data-hubspot-key");
      if (key) setSelectedKey(key);
      return;
    }

    if (event.key === "Enter" && event.target === searchRef.current) {
      const row = listRows[0];
      if (!row) return;
      event.preventDefault();
      event.stopPropagation();
      attach(row, searchingNow);
      return;
    }

    const rows = items.filter((el) => el.getAttribute("data-hubspot-item") === "row");
    if (event.target instanceof HTMLButtonElement && event.target.getAttribute("data-hubspot-item") === "row") {
      if (event.key === "ArrowUp" && rows[0] === event.target) {
        event.preventDefault();
        searchRef.current?.focus();
        return;
      }
    }

    cycleFocus(event, items, (index) => {
      const key = items[index]?.getAttribute("data-hubspot-key");
      if (key) setSelectedKey(key);
    });
  };

  const listTitle = searchingNow ? "Search" : "From this email";

  return (
    <div className={open ? "composer-hubspot-menu is-open" : "composer-hubspot-menu"} ref={rootRef}>
      <button
        ref={triggerRef}
        className={open || associated.length > 0 ? "composer-tool is-active" : "composer-tool"}
        type="button"
        data-composer-tool=""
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
      {open
        ? createPortal(
            <div
              ref={popoverRef}
              className={position.placed ? "composer-hubspot-popover is-placed" : "composer-hubspot-popover"}
              role="dialog"
              aria-labelledby="composer-hubspot-title"
              style={{
                position: "fixed",
                top: position.top,
                left: Math.max(8, position.left),
                minWidth: position.width,
              }}
              onKeyDown={onPopoverKeyDown}
            >
              <header className="composer-hubspot-head">
                <img src={hubspotIcon} alt="" width={22} height={22} />
                <div className="composer-hubspot-head-copy">
                  <span className="composer-hubspot-kicker">Plugin</span>
                  <h2 id="composer-hubspot-title">HubSpot</h2>
                </div>
              </header>

              {canTrack ? (
                <div className="composer-hubspot-well">
                  <div className="composer-hubspot-kicker">Tracking</div>
                  <button
                    className={
                      hubspot.trackingEnabled ? "composer-hubspot-chip is-on" : "composer-hubspot-chip"
                    }
                    type="button"
                    role="switch"
                    aria-checked={hubspot.trackingEnabled}
                    data-hubspot-item="track"
                    data-hubspot-key="track"
                    onClick={() => setHubSpotTracking(!hubspot.trackingEnabled)}
                    onFocus={() => setSelectedKey("track")}
                  >
                    Track with HubSpot
                    <span className="composer-hubspot-chip-note">
                      {hubspot.trackingEnabled ? "On" : "Off"}
                    </span>
                  </button>
                </div>
              ) : null}

              {apiReady && associated.length > 0 ? (
                <div className="composer-hubspot-well">
                  <div className="composer-hubspot-kicker">Attached</div>
                  <div className="composer-hubspot-chip-row" role="list" aria-label="Attached records">
                    {associated.map((item) => {
                      const key = `${item.kind}:${item.id}`;
                      return (
                        <button
                          key={key}
                          className={
                            selectedKey === key ? "composer-hubspot-chip is-selected" : "composer-hubspot-chip"
                          }
                          type="button"
                          role="listitem"
                          data-hubspot-item="chip"
                          data-hubspot-key={key}
                          aria-label={`Remove ${kindLabel(item.kind)} ${item.name}`}
                          onClick={() => attach(item)}
                          onFocus={() => setSelectedKey(key)}
                        >
                          <span className="composer-hubspot-chip-kind">{kindLabel(item.kind)}</span>
                          {item.name}
                          <span aria-hidden>×</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {!apiReady ? (
                <div className="composer-hubspot-well composer-hubspot-empty" role="status">
                  {emptyCopy}
                </div>
              ) : (
                <div className="composer-hubspot-well composer-hubspot-records">
                  <div className="composer-hubspot-kicker">{listTitle}</div>
                  <label className="composer-hubspot-search">
                    <Search size={14} strokeWidth={1.75} aria-hidden />
                    <input
                      ref={searchRef}
                      type="search"
                      value={query}
                      placeholder="Search contacts, companies, deals"
                      aria-label="Search contacts, companies, deals"
                      onChange={(e) => setQuery(e.target.value)}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing || event.key === "Process") return;
                        if (event.key === "Enter") {
                          const row = listRows[0];
                          if (!row) return;
                          event.preventDefault();
                          event.stopPropagation();
                          attach(row, searchingNow);
                          return;
                        }
                        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                        const rows = Array.from(
                          popoverRef.current?.querySelectorAll<HTMLButtonElement>('[data-hubspot-item="row"]') ?? [],
                        );
                        const extras = Array.from(
                          popoverRef.current?.querySelectorAll<HTMLButtonElement>(
                            '[data-hubspot-item="track"], [data-hubspot-item="chip"]',
                          ) ?? [],
                        );
                        const next =
                          event.key === "ArrowDown"
                            ? rows[0] ?? extras[0]
                            : extras[extras.length - 1] ?? rows[rows.length - 1];
                        if (!next) return;
                        event.preventDefault();
                        next.focus();
                        const key = next.getAttribute("data-hubspot-key");
                        if (key) setSelectedKey(key);
                      }}
                    />
                  </label>
                  {error ? (
                    <div className="composer-hubspot-callout is-error" role="alert">
                      {error}
                    </div>
                  ) : null}
                  <div className="composer-hubspot-list" role="listbox" aria-label="HubSpot records">
                    {searchingNow && searching && unusedHits.length === 0 ? (
                      <div className="composer-hubspot-empty is-loading">Searching…</div>
                    ) : listRows.length === 0 ? (
                      <div className="composer-hubspot-empty" role="status">
                        {emptyCopy}
                      </div>
                    ) : (
                      listRows.map((item) => {
                        const key = `${item.kind}:${item.id}`;
                        return (
                          <button
                            key={key}
                            className={
                              selectedKey === key ? "composer-hubspot-row is-selected" : "composer-hubspot-row"
                            }
                            type="button"
                            role="option"
                            aria-selected={selectedKey === key}
                            data-hubspot-item="row"
                            data-hubspot-key={key}
                            onClick={() => attach(item, searchingNow)}
                            onFocus={() => setSelectedKey(key)}
                          >
                            <span className="composer-hubspot-kind">{kindLabel(item.kind)}</span>
                            <span className="composer-hubspot-copy">
                              <strong>{item.name}</strong>
                              {item.subtitle ? <span>{item.subtitle}</span> : null}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              <footer className="composer-hubspot-actions">
                <button className="ghost-chip" type="button" onClick={() => setOpen(false)}>
                  Close
                  <ShortcutKeys binding={ESCAPE_BINDING} />
                </button>
                <p className="composer-hubspot-hint">
                  <span>
                    <ShortcutKeys binding={UP_BINDING} />
                    <ShortcutKeys binding={DOWN_BINDING} />
                    <ShortcutKeys binding={TAB_BINDING} />
                    move
                  </span>
                  <span>
                    <ShortcutKeys binding={ENTER_BINDING} />
                    {searchingNow ? "attach" : associated.length ? "toggle" : "attach"}
                  </span>
                </p>
              </footer>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
