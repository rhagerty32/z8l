import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Search } from "lucide-react";
import hubspotIcon from "../assets/hubspot.webp";
import { desktopAPI, type HubSpotRecord } from "../desktopApi";
import {
  kindLabel,
  setHubSpotAssociations,
  toggleHubSpotAssociation,
  useHubSpotAssociations,
} from "../hubspotAssociations";
import {
  filterHubSpotPreview,
  HUBSPOT_PREVIEW_SUGGESTIONS,
  hubspotAddressConfigured,
  setHubSpotTracking,
  useHubSpot,
} from "../hubspotStore";
import { HubSpotIcon } from "../icons";
import { menuMoveDelta } from "../menuTypeahead";
import { formatShortcut, getBinding, useShortcutBindings, type ShortcutBinding } from "../shortcuts";
import { hubspotPreview, isUiPreviewEnv, type HubSpotPreview } from "../uiPreview";
import { ShortcutKeys } from "./ShortcutHint";
import { placeComposerPopover, useComposerMenuCommand } from "./ComposerSizeMenu";

const ESCAPE_BINDING: ShortcutBinding = { key: "escape" };
const ENTER_BINDING: ShortcutBinding = { key: "enter" };
const UP_BINDING: ShortcutBinding = { key: "arrowup" };
const DOWN_BINDING: ShortcutBinding = { key: "arrowdown" };
const J_BINDING: ShortcutBinding = { key: "j" };
const K_BINDING: ShortcutBinding = { key: "k" };
const TAB_BINDING: ShortcutBinding = { key: "tab" };
const RETURN_CLASS = "composer-hubspot-return";

function previewFallback(): boolean {
  return isUiPreviewEnv() && !desktopAPI()?.hubspotSuggest;
}

function itemButtons(root: HTMLElement | null): HTMLButtonElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLButtonElement>("[data-hubspot-item]")).filter(
    (el) => !el.disabled && el.offsetParent !== null,
  );
}

function dialogFocusables(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>("button, input, textarea, select, a[href]")).filter((el) => {
    if (el.tabIndex < 0) return false;
    if (
      el instanceof HTMLButtonElement ||
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement
    ) {
      if (el.disabled) return false;
    }
    return el.offsetParent !== null;
  });
}

function moveStops(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  const track = root.querySelector<HTMLButtonElement>('[data-hubspot-item="track"]');
  const chips = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-hubspot-item="chip"]'));
  const search = root.querySelector<HTMLInputElement>(".composer-hubspot-search input");
  const rows = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-hubspot-item="row"]'));
  const nodes: Array<HTMLElement | null> = [track, ...chips, search, ...rows];
  return nodes.filter((el): el is HTMLElement => {
    if (!el || el.offsetParent === null) return false;
    return !("disabled" in el && Boolean((el as HTMLButtonElement).disabled));
  });
}

function focusStop(el: HTMLElement | null | undefined) {
  el?.focus({ preventScroll: true });
}

function restoreHubSpotTrigger(trigger: HTMLElement | null) {
  if (!trigger?.isConnected) return;
  const paint = () => {
    if (!trigger.isConnected) return;
    trigger.classList.add(RETURN_CLASS);
    if (document.activeElement !== trigger) {
      trigger.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
    }
  };
  paint();
  const frame = window.requestAnimationFrame(() => {
    const current = document.activeElement;
    const lost =
      !(current instanceof HTMLElement) ||
      current === document.body ||
      current === document.documentElement ||
      !current.isConnected;
    if (lost || current !== trigger) paint();
  });
  const clear = () => {
    window.cancelAnimationFrame(frame);
    trigger.classList.remove(RETURN_CLASS);
    trigger.removeEventListener("blur", clear);
  };
  trigger.addEventListener("blur", clear);
}

export function ComposerHubSpotMenu({
  draftId,
  recipientEmails,
}: {
  draftId: string;
  recipientEmails: string[];
}) {
  const previewSeed = useRef<HubSpotPreview>(hubspotPreview()).current;
  const previewOn = previewSeed.mode !== "off";
  const hubspot = useHubSpot();
  const associated = useHubSpotAssociations(draftId);
  const [open, setOpen] = useState(previewSeed.open);
  const [query, setQuery] = useState(previewSeed.query);
  const [hits, setHits] = useState<HubSpotRecord[]>([]);
  const [suggested, setSuggested] = useState<HubSpotRecord[]>([]);
  const [searching, setSearching] = useState(previewSeed.loading);
  const [error, setError] = useState<string | null>(previewSeed.error);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [trackingOverride, setTrackingOverride] = useState<boolean | null>(previewSeed.tracking);
  useShortcutBindings();
  const openBinding = getBinding("openHubSpot");
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const wasOpen = useRef(false);
  const didInitialFocus = useRef(false);
  const [position, setPosition] = useState({ left: 0, top: 0, width: 320, placed: false });
  const associatedKeys = new Set(associated.map((item) => `${item.kind}:${item.id}`));
  const canTrack = hubspotAddressConfigured(hubspot.bccAddress);
  const apiReady = previewOn && !previewSeed.api ? false : hubspot.apiConfigured;
  const trackingEnabled = trackingOverride ?? hubspot.trackingEnabled;

  useComposerMenuCommand("hubspot", rootRef, () => setOpen(true));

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
    if (!open || !position.placed) {
      if (!open) didInitialFocus.current = false;
      return;
    }
    if (didInitialFocus.current) return;
    const root = popoverRef.current;
    const rows = itemButtons(root).filter((el) => el.getAttribute("data-hubspot-item") === "row");
    if (previewSeed.mode === "focus" && rows.length === 0) return;
    let target: HTMLElement | null = searchRef.current ?? itemButtons(root)[0] ?? null;
    if (previewSeed.mode === "focus" && rows.length) {
      target = rows[Math.min(previewSeed.active, rows.length - 1)] ?? rows[0] ?? target;
      const key = target?.getAttribute("data-hubspot-key");
      if (key) setSelectedKey(key);
    }
    if (!target) return;
    didInitialFocus.current = true;
    target.focus({ preventScroll: true });
    const id = window.requestAnimationFrame(() => {
      if (target && document.activeElement !== target && didInitialFocus.current) target.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(id);
  }, [open, position.placed, apiReady, suggested.length, hits.length, previewSeed.active, previewSeed.mode]);

  useLayoutEffect(() => {
    if (open) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    restoreHubSpotTrigger(triggerRef.current);
  }, [open]);

  useEffect(() => {
    if (!previewSeed.attached) return;
    setHubSpotAssociations(draftId, HUBSPOT_PREVIEW_SUGGESTIONS.slice(0, 2));
  }, [draftId, previewSeed.attached]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" && e.key !== "Tab") return;
      const popover = popoverRef.current;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        return;
      }
      const fields = dialogFocusables(popover);
      if (!fields.length) return;
      e.preventDefault();
      e.stopPropagation();
      const current = e.target instanceof HTMLElement ? fields.indexOf(e.target) : -1;
      const next = e.shiftKey
        ? current <= 0
          ? fields.length - 1
          : current - 1
        : current < 0 || current === fields.length - 1
          ? 0
          : current + 1;
      const el = fields[next];
      focusStop(el);
      const key = el?.getAttribute("data-hubspot-key");
      if (key) setSelectedKey(key);
    };
    const onReflow = () => updatePosition();
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onReflow);
    window.addEventListener("scroll", onReflow, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onReflow);
      window.removeEventListener("scroll", onReflow, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      setQuery(previewSeed.open ? previewSeed.query : "");
      setHits([]);
      setError(previewSeed.error);
      setSelectedKey(null);
      setSearching(previewSeed.loading);
    }
  }, [open, previewSeed.error, previewSeed.loading, previewSeed.open, previewSeed.query]);

  useEffect(() => {
    if (!open || !apiReady) return;
    if (previewSeed.error) {
      setSuggested(HUBSPOT_PREVIEW_SUGGESTIONS);
      setError(previewSeed.error);
      return;
    }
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
  }, [open, apiReady, recipientEmails.join("|"), previewSeed.error]);

  useEffect(() => {
    const q = query.trim();
    if (!open || !apiReady || q.length < 2) {
      setHits([]);
      if (!previewSeed.loading) setSearching(false);
      return;
    }
    if (previewSeed.loading) {
      setHits([]);
      setSearching(true);
      return;
    }
    if (previewFallback()) {
      setSearching(false);
      setHits(filterHubSpotPreview(q));
      if (!previewSeed.error) setError(null);
      return;
    }
    const search = desktopAPI()?.hubspotSearch;
    if (!search) return;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void search(q)
        .then((rows) => {
          setHits(rows);
          if (!previewSeed.error) setError(null);
        })
        .catch((err: unknown) => {
          setHits([]);
          setError(err instanceof Error ? err.message : "Search failed.");
        })
        .finally(() => setSearching(false));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [open, apiReady, query, previewSeed.error, previewSeed.loading]);

  const unusedSuggested = suggested.filter((item) => !associatedKeys.has(`${item.kind}:${item.id}`));
  const unusedHits = hits.filter((item) => !associatedKeys.has(`${item.kind}:${item.id}`));
  const searchingNow = query.trim().length >= 2;
  const listRows = searchingNow ? unusedHits : unusedSuggested;
  const emptyTitle = searchingNow ? "No matches" : associated.length === 0 ? "Nothing suggested" : "All attached";
  const emptyDetail = searchingNow
    ? `Nothing for “${query.trim()}”. Try a contact, company, or deal.`
    : associated.length === 0
      ? "No HubSpot records match this email yet."
      : "No other records from this email.";

  const attach = (item: HubSpotRecord, clearQuery = false) => {
    toggleHubSpotAssociation(draftId, item);
    if (clearQuery) setQuery("");
    setSelectedKey(`${item.kind}:${item.id}`);
  };

  const toggleTracking = () => {
    const next = !trackingEnabled;
    setTrackingOverride(next);
    setHubSpotTracking(next);
  };

  const rememberKey = (el: HTMLElement | null | undefined) => {
    const key = el?.getAttribute("data-hubspot-key");
    if (key) setSelectedKey(key);
  };

  const onPopoverKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    if (event.key === "Tab" || event.key === "Escape") return;
    const mods = { meta: event.metaKey, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey };
    const move = menuMoveDelta(event.key, mods);
    if (move && event.target instanceof HTMLInputElement && event.target.value.trim() !== "") return;
    const key = move === 1 ? "ArrowDown" : move === -1 ? "ArrowUp" : event.key;
    const root = popoverRef.current;
    const stops = moveStops(root);
    const active = event.target instanceof HTMLElement ? stops.indexOf(event.target) : -1;

    if (key === "Enter" && event.target === searchRef.current) {
      const row = listRows[0];
      if (!row) return;
      event.preventDefault();
      event.stopPropagation();
      attach(row, searchingNow);
      return;
    }

    if (key === "ArrowDown" || key === "ArrowUp") {
      if (event.target instanceof HTMLInputElement && event.target !== searchRef.current && !move) return;
      const delta = key === "ArrowDown" ? 1 : -1;
      if (!stops.length) return;
      if (active < 0) {
        event.preventDefault();
        const next = delta > 0 ? stops[0] : stops[stops.length - 1];
        focusStop(next);
        rememberKey(next);
        return;
      }
      const nextIndex = active + delta;
      if (nextIndex < 0 || nextIndex >= stops.length) {
        event.preventDefault();
        return;
      }
      event.preventDefault();
      focusStop(stops[nextIndex]);
      rememberKey(stops[nextIndex]);
      return;
    }

    if (key === "Home" || key === "End") {
      if (event.target instanceof HTMLInputElement) return;
      if (!stops.length) return;
      event.preventDefault();
      const next = key === "Home" ? stops[0] : stops[stops.length - 1];
      focusStop(next);
      rememberKey(next);
      return;
    }

    if (key !== "ArrowLeft" && key !== "ArrowRight") return;
    if (!(event.target instanceof HTMLButtonElement)) return;
    const kind = event.target.getAttribute("data-hubspot-item");
    const group =
      kind === "row"
        ? stops.filter((el) => el.getAttribute("data-hubspot-item") === "row")
        : kind === "chip" || kind === "track"
          ? stops.filter((el) => {
              const item = el.getAttribute("data-hubspot-item");
              return item === "chip" || item === "track";
            })
          : [];
    if (!group.length) return;
    const index = group.indexOf(event.target);
    if (index < 0) return;
    event.preventDefault();
    const delta = key === "ArrowRight" ? 1 : -1;
    const next = group[(index + delta + group.length) % group.length];
    focusStop(next);
    rememberKey(next);
  };

  const listTitle = searchingNow ? "Search" : "From this email";

  return (
    <div className={open ? "composer-hubspot-menu is-open" : "composer-hubspot-menu"} ref={rootRef}>
      <button
        ref={triggerRef}
        className={open || associated.length > 0 ? "composer-tool is-active" : "composer-tool"}
        type="button"
        data-composer-tool=""
        title={
          associated.length
            ? `HubSpot · ${associated.length} attached (${formatShortcut(openBinding)})`
            : `HubSpot (${formatShortcut(openBinding)})`
        }
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={
          associated.length
            ? `HubSpot, ${associated.length} attached (${formatShortcut(openBinding)})`
            : `HubSpot (${formatShortcut(openBinding)})`
        }
        onMouseDown={(e) => e.preventDefault()}
        onKeyDown={(event) => {
          if (open) return;
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          event.stopPropagation();
          setOpen(true);
        }}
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
              aria-modal="true"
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
                    className={trackingEnabled ? "composer-hubspot-chip is-on" : "composer-hubspot-chip"}
                    type="button"
                    role="switch"
                    aria-checked={trackingEnabled}
                    data-hubspot-item="track"
                    data-hubspot-key="track"
                    onClick={toggleTracking}
                    onFocus={() => setSelectedKey("track")}
                  >
                    Track with HubSpot
                    <span className="composer-hubspot-chip-note">{trackingEnabled ? "On" : "Off"}</span>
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
                <div className="composer-hubspot-callout is-warn" role="status">
                  <strong>Token</strong>
                  <span>Add a private app token in Settings → Plugins to attach contacts, companies, and deals.</span>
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
                      aria-controls="composer-hubspot-list"
                      aria-expanded={listRows.length > 0}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </label>
                  {error ? (
                    <div className="composer-hubspot-callout is-error" role="alert">
                      <strong>HubSpot</strong>
                      <span>{error}</span>
                    </div>
                  ) : null}
                  <div id="composer-hubspot-list" className="composer-hubspot-list" role="listbox" aria-label="HubSpot records">
                    {searchingNow && searching && unusedHits.length === 0 ? (
                      <div className="composer-hubspot-empty is-loading" role="status">
                        <strong>Searching</strong>
                        <span>Looking up contacts, companies, and deals.</span>
                      </div>
                    ) : listRows.length === 0 ? (
                      <div className="composer-hubspot-empty" role="status">
                        <strong>{emptyTitle}</strong>
                        <span>{emptyDetail}</span>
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
                    <ShortcutKeys binding={openBinding} />
                    open
                  </span>
                  <span>
                    <ShortcutKeys binding={UP_BINDING} />
                    <ShortcutKeys binding={DOWN_BINDING} />
                    <ShortcutKeys binding={J_BINDING} />
                    <ShortcutKeys binding={K_BINDING} />
                    <ShortcutKeys binding={TAB_BINDING} />
                    move
                  </span>
                  <span>
                    <ShortcutKeys binding={ENTER_BINDING} />
                    {searchingNow ? "attach" : associated.length ? "toggle" : "attach"}
                  </span>
                  <span>
                    <ShortcutKeys binding={ESCAPE_BINDING} />
                    close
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
