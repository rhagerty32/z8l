import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent as ReactClipboardEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { EmptyState, PreviewLoading } from "./EmptyState";
import { eventMatchesShortcut } from "../shortcuts";
import {
  HEADER_HEIGHT,
  ROW_HEIGHT,
  capNotice,
  clampPos,
  columnAt,
  columnOffsets,
  computeColumnWidths,
  findCells,
  formatCount,
  inRange,
  normalizeRange,
  overflowWidth,
  rangeToTsv,
  rowHeaderWidth,
  rowHeights,
  rowOffsets,
  type CellPos,
  type CellRange,
} from "../sheet/gridModel";
import { bytesFromSrc, parseSpreadsheetBytes, releaseSheetWorker } from "../sheet/sheetClient";
import type { CellLook, SheetData, SheetMerge, SheetParseError, Workbook } from "../sheet/model";
import { columnLetters } from "../sheet/xml";
import "./sheetPreview.css";

/**
 * Spreadsheet preview inside the attachment viewer: CSV/TSV and Excel (.xlsx/.xls/.xlsm) as a
 * virtualized grid with sticky column letters and row numbers, sheet tabs, range copy as TSV and find.
 * Loaded lazily with its parser, so none of it is in the startup bundle.
 */

type LoadState =
  | { status: "loading" }
  | { status: "ready"; workbook: Workbook }
  | { status: "error"; error: SheetParseError };

const OVERSCAN_ROWS = 6;
const OVERSCAN_COLS = 2;

export function SheetPreview({ src, filename, mime }: { src: string; filename: string; mime: string | null }) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [findTick, setFindTick] = useState(0);

  // ⌘F opens find even when the grid isn't focused (the viewer focuses a chip first). Registered for
  // the whole preview, including while the file is still loading.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!eventMatchesShortcut(event, "findInThread")) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      setFindTick((tick) => tick + 1);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    void (async () => {
      try {
        const bytes = await bytesFromSrc(src);
        const result = await parseSpreadsheetBytes(bytes, filename, mime);
        if (cancelled) return;
        setState(result.ok ? { status: "ready", workbook: result.workbook } : { status: "error", error: result.error });
      } catch {
        if (!cancelled) {
          setState({
            status: "error",
            error: { code: "corrupt", title: "Couldn’t read this spreadsheet", detail: "The file looks damaged or isn’t a spreadsheet. Download it to open it in another app." },
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [src, filename, mime]);

  useEffect(() => () => releaseSheetWorker(), []);

  if (state.status === "loading") {
    return (
      <div className="sheet-preview is-message">
        <PreviewLoading title="Loading preview" detail="Reading this spreadsheet…" />
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div className="sheet-preview is-message" data-sheet-error={state.error.code}>
        <EmptyState compact icon="paperclip" kicker={filename.split(".").pop()?.toUpperCase()} title={state.error.title} detail={state.error.detail} />
      </div>
    );
  }
  return <WorkbookView workbook={state.workbook} findTick={findTick} />;
}

function WorkbookView({ workbook, findTick }: { workbook: Workbook; findTick: number }) {
  const [sheetIndex, setSheetIndex] = useState(0);
  const seenFind = useRef(0);
  const [findToken, setFindToken] = useState(0);
  // A new ⌘F opens find. Switching sheets remounts the grid but must not reopen a find the user closed.
  useEffect(() => {
    if (!findTick || seenFind.current === findTick) return;
    seenFind.current = findTick;
    setFindToken(findTick);
  }, [findTick]);
  const sheet = workbook.sheets[Math.min(sheetIndex, workbook.sheets.length - 1)];
  return (
    <div className="sheet-preview" data-sheet-kind={workbook.kind}>
      <SheetGrid key={sheetIndex} sheet={sheet} findToken={findToken} />
      {workbook.sheets.length > 1 ? (
        <div className="sheet-tabs" role="tablist" aria-label="Sheets">
          {workbook.sheets.map((s, i) => (
            <button
              key={`${i}:${s.name}`}
              type="button"
              role="tab"
              aria-selected={i === sheetIndex}
              className={i === sheetIndex ? "sheet-tab is-active" : "sheet-tab"}
              onClick={() => setSheetIndex(i)}
            >
              {s.name}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

type Selection = { anchor: CellPos; focus: CellPos };

function SheetGrid({ sheet, findToken }: { sheet: SheetData; findToken: number }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const widths = useMemo(() => computeColumnWidths(sheet), [sheet]);
  const offsets = useMemo(() => columnOffsets(widths), [widths]);
  const heights = useMemo(() => rowHeights(sheet), [sheet]);
  const rowOff = useMemo(() => rowOffsets(heights), [heights]);
  const rowHeadW = rowHeaderWidth(sheet.rowCount);
  const totalW = offsets[offsets.length - 1] ?? 0;
  const totalH = rowOff[rowOff.length - 1] ?? 0;
  const [viewport, setViewport] = useState({ w: 0, h: 0, left: 0, top: 0 });
  const [selection, setSelection] = useState<Selection>({ anchor: { row: 0, col: 0 }, focus: { row: 0, col: 0 } });
  const [findOpen, setFindOpen] = useState(false);
  const [query, setQuery] = useState("");
  const hits = useMemo(() => findCells(sheet, query), [sheet, query]);
  const [hitIndex, setHitIndex] = useState(0);
  const hitSet = useMemo(() => new Set(hits.map((h) => `${h.row}:${h.col}`)), [hits]);
  const dragging = useRef(false);
  const notice = capNotice(sheet);
  // Size the grid to its rows (plus the header) so a small sheet gets a small viewer; big sheets scroll.
  const contentH = HEADER_HEIGHT + totalH + 2;

  const range: CellRange = normalizeRange(selection.anchor, selection.focus);

  // The viewer closes on Escape from a window capture listener. While find is open, Escape closes
  // find first, so catch it before that listener (window capture runs ahead of React's root).
  const findOpenRef = useRef(findOpen);
  findOpenRef.current = findOpen;
  const stepFindRef = useRef<(delta: number) => void>(() => {});
  const seenFind = useRef(findToken);
  useEffect(() => {
    if (!findToken || seenFind.current === findToken) return;
    seenFind.current = findToken;
    setFindOpen(true);
    window.requestAnimationFrame(() => {
      findRef.current?.focus();
      findRef.current?.select();
    });
  }, [findToken]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!findOpenRef.current) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        setFindOpen(false);
        setQuery("");
        gridRef.current?.focus({ preventScroll: true });
        return;
      }
      const next = eventMatchesShortcut(event, "findNext");
      const prev = eventMatchesShortcut(event, "findPrevious");
      if (!next && !prev) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      stepFindRef.current(prev ? -1 : 1);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const measure = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setViewport({ w: el.clientWidth, h: el.clientHeight, left: el.scrollLeft, top: el.scrollTop });
  }, []);

  useLayoutEffect(() => {
    measure();
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);

  const scrollCellIntoView = useCallback(
    (pos: CellPos) => {
      const el = scrollRef.current;
      if (!el) return;
      const top = rowOff[pos.row] ?? 0;
      const bottom = rowOff[pos.row + 1] ?? top + ROW_HEIGHT;
      const viewTop = el.scrollTop;
      const viewBottom = viewTop + el.clientHeight - HEADER_HEIGHT;
      if (top < viewTop) el.scrollTop = top;
      else if (bottom > viewBottom) el.scrollTop = bottom - (el.clientHeight - HEADER_HEIGHT);
      const left = offsets[pos.col] ?? 0;
      const right = offsets[pos.col + 1] ?? left;
      const viewLeft = el.scrollLeft;
      const viewRight = viewLeft + el.clientWidth - rowHeadW;
      if (left < viewLeft) el.scrollLeft = left;
      else if (right > viewRight) el.scrollLeft = right - (el.clientWidth - rowHeadW);
    },
    [offsets, rowHeadW, rowOff],
  );

  const select = useCallback(
    (anchor: CellPos, focus: CellPos, scroll = true) => {
      const a = clampPos(sheet, anchor);
      const f = clampPos(sheet, focus);
      setSelection({ anchor: a, focus: f });
      if (scroll) scrollCellIntoView(f);
    },
    [sheet, scrollCellIntoView],
  );

  const goToHit = useCallback(
    (index: number) => {
      if (!hits.length) return;
      const i = ((index % hits.length) + hits.length) % hits.length;
      setHitIndex(i);
      select(hits[i], hits[i]);
    },
    [hits, select],
  );
  stepFindRef.current = (delta) => goToHit(hitIndex + delta);

  useEffect(() => {
    setHitIndex(0);
    if (hits.length) select(hits[0], hits[0]);
    // Only when the hit list changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hits]);

  const posFromEvent = (event: { clientX: number; clientY: number }): CellPos | null => {
    const el = scrollRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const x = event.clientX - rect.left + el.scrollLeft - rowHeadW;
    const y = event.clientY - rect.top + el.scrollTop - HEADER_HEIGHT;
    if (x < 0 || y < 0) return null;
    const row = columnAt(rowOff, y);
    const col = columnAt(offsets, x);
    if (row >= sheet.rowCount || col >= sheet.colCount) return null;
    return { row, col };
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    const colHead = target.closest<HTMLElement>("[data-col-head]");
    const rowHead = target.closest<HTMLElement>("[data-row-head]");
    gridRef.current?.focus({ preventScroll: true });
    if (colHead) {
      const col = Number(colHead.dataset.colHead);
      select({ row: 0, col }, { row: sheet.rowCount - 1, col }, false);
      event.preventDefault();
      return;
    }
    if (rowHead) {
      const row = Number(rowHead.dataset.rowHead);
      select({ row, col: 0 }, { row, col: sheet.colCount - 1 }, false);
      event.preventDefault();
      return;
    }
    const pos = posFromEvent(event);
    if (!pos) return;
    if (event.shiftKey) select(selection.anchor, pos, false);
    else select(pos, pos, false);
    dragging.current = true;
    try {
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    event.preventDefault();
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    const pos = posFromEvent(event);
    if (!pos) return;
    if (pos.row !== selection.focus.row || pos.col !== selection.focus.col) {
      setSelection((s) => ({ anchor: s.anchor, focus: pos }));
    }
  };

  const onPointerUp = () => {
    dragging.current = false;
  };

  const copySelection = (event: ReactClipboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    event.clipboardData.setData("text/plain", rangeToTsv(sheet, range));
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const inFind = target === findRef.current;
    if (eventMatchesShortcut(event.nativeEvent, "findInThread")) {
      event.preventDefault();
      event.stopPropagation();
      setFindOpen(true);
      window.requestAnimationFrame(() => findRef.current?.select());
      return;
    }
    if (inFind) {
      if (event.key === "Escape" && findOpen) {
        event.preventDefault();
        event.stopPropagation();
        setFindOpen(false);
        setQuery("");
        gridRef.current?.focus({ preventScroll: true });
      } else if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        goToHit(hitIndex + (event.shiftKey ? -1 : 1));
      }
      return;
    }
    if (eventMatchesShortcut(event.nativeEvent, "selectThread")) {
      event.preventDefault();
      event.stopPropagation();
      select({ row: 0, col: 0 }, { row: sheet.rowCount - 1, col: sheet.colCount - 1 }, false);
      return;
    }
    const page = Math.max(1, Math.floor((viewport.h - HEADER_HEIGHT) / ROW_HEIGHT) - 1);
    const move = (dRow: number, dCol: number) => {
      event.preventDefault();
      event.stopPropagation();
      const next = { row: selection.focus.row + dRow, col: selection.focus.col + dCol };
      if (event.shiftKey) select(selection.anchor, next);
      else select(next, next);
    };
    switch (event.key) {
      case "ArrowDown":
        return move(1, 0);
      case "ArrowUp":
        return move(-1, 0);
      case "ArrowRight":
        return move(0, 1);
      case "ArrowLeft":
        return move(0, -1);
      case "PageDown":
        return move(page, 0);
      case "PageUp":
        return move(-page, 0);
      case "Home": {
        event.preventDefault();
        event.stopPropagation();
        const next = event.metaKey || event.ctrlKey ? { row: 0, col: 0 } : { row: selection.focus.row, col: 0 };
        if (event.shiftKey) select(selection.anchor, next);
        else select(next, next);
        return;
      }
      case "End": {
        event.preventDefault();
        event.stopPropagation();
        const next = event.metaKey || event.ctrlKey ? { row: sheet.rowCount - 1, col: sheet.colCount - 1 } : { row: selection.focus.row, col: sheet.colCount - 1 };
        if (event.shiftKey) select(selection.anchor, next);
        else select(next, next);
        return;
      }
      case "Escape":
        if (findOpen) {
          event.preventDefault();
          event.stopPropagation();
          setFindOpen(false);
          setQuery("");
        }
        return;
      default:
        return;
    }
  };

  // Visible window
  const firstRow = Math.max(0, columnAt(rowOff, viewport.top) - OVERSCAN_ROWS);
  const lastRow = Math.min(sheet.rowCount - 1, columnAt(rowOff, viewport.top + viewport.h) + OVERSCAN_ROWS);
  const firstCol = Math.max(0, columnAt(offsets, viewport.left) - OVERSCAN_COLS);
  const lastCol = Math.min(sheet.colCount - 1, columnAt(offsets, viewport.left + viewport.w) + OVERSCAN_COLS);

  const rows: number[] = [];
  for (let r = firstRow; r <= lastRow; r++) rows.push(r);
  const cols: number[] = [];
  for (let c = firstCol; c <= lastCol; c++) cols.push(c);
  const covered = useMemo(() => coveredCells(sheet.merges), [sheet]);
  const spans = (sheet.merges ?? []).filter(
    (merge) =>
      merge.r <= lastRow &&
      merge.r + merge.rows - 1 >= firstRow &&
      merge.c <= lastCol &&
      merge.c + merge.cols - 1 >= firstCol,
  );

  const selRows = range.r2 - range.r1 + 1;
  const selCols = range.c2 - range.c1 + 1;
  const selectionLabel =
    selRows === 1 && selCols === 1
      ? sheet.letters
        ? `${columnLetters(range.c1)}${range.r1 + 1}`
        : `Row ${range.r1 + 1}, column ${range.c1 + 1}`
      : `${formatCount(selRows)} × ${formatCount(selCols)} selected`;

  return (
    <>
      <div className="sheet-toolbar">
        <span className="sheet-status">
          {formatCount(sheet.totalRows)} {sheet.totalRows === 1 ? "row" : "rows"} · {formatCount(sheet.totalCols)}{" "}
          {sheet.totalCols === 1 ? "column" : "columns"}
          <span className="sheet-status-sep">·</span>
          <span className="sheet-selection-label">{selectionLabel}</span>
        </span>
        {findOpen ? (
          <div className="sheet-find">
            <input
              ref={findRef}
              className="sheet-find-input"
              type="text"
              value={query}
              placeholder="Find in sheet"
              aria-label="Find in sheet"
              autoFocus
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onKeyDown}
            />
            <span className="sheet-find-count" aria-live="polite">
              {query.trim() ? (hits.length ? `${hitIndex + 1} of ${formatCount(hits.length)}` : "No matches") : ""}
            </span>
            <button type="button" className="sheet-find-btn" aria-label="Previous match" disabled={!hits.length} onClick={() => goToHit(hitIndex - 1)}>
              ‹
            </button>
            <button type="button" className="sheet-find-btn" aria-label="Next match" disabled={!hits.length} onClick={() => goToHit(hitIndex + 1)}>
              ›
            </button>
            <button
              type="button"
              className="sheet-find-btn"
              aria-label="Close find"
              onClick={() => {
                setFindOpen(false);
                setQuery("");
                gridRef.current?.focus({ preventScroll: true });
              }}
            >
              ×
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="sheet-find-toggle"
            onClick={() => {
              setFindOpen(true);
              window.requestAnimationFrame(() => findRef.current?.focus());
            }}
          >
            Find
          </button>
        )}
      </div>
      {notice ? <p className="sheet-cap-notice">{notice}</p> : null}
      <div
        className="sheet-scroll"
        ref={scrollRef}
        onScroll={measure}
        style={{ height: contentH }}
      >
        <div
          className="sheet-grid"
          ref={gridRef}
          role="grid"
          tabIndex={0}
          aria-rowcount={sheet.rowCount}
          aria-colcount={sheet.colCount}
          aria-label="Spreadsheet"
          style={{ width: rowHeadW + totalW, height: HEADER_HEIGHT + totalH }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onKeyDown={onKeyDown}
          onCopy={copySelection}
        >
          <div
            className="sheet-col-heads"
            style={{ height: HEADER_HEIGHT, paddingLeft: rowHeadW, transform: `translateY(${viewport.top}px)` }}
          >
            <div className="sheet-corner" style={{ width: rowHeadW, height: HEADER_HEIGHT, transform: `translateX(${viewport.left}px)` }} />
            {cols.map((c) => (
              <div
                key={c}
                className={[
                  "sheet-col-head",
                  c >= range.c1 && c <= range.c2 ? "is-in-selection" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                data-col-head={c}
                style={{ left: rowHeadW + offsets[c], width: widths[c], height: HEADER_HEIGHT }}
              >
                {sheet.letters ? columnLetters(c) : c + 1}
              </div>
            ))}
          </div>
          {rows.map((r) => {
            const row = sheet.rows.get(r);
            const rowSelected = r >= range.r1 && r <= range.r2;
            const height = heights[r] ?? ROW_HEIGHT;
            return (
              <div key={r} className="sheet-row" style={{ top: HEADER_HEIGHT + (rowOff[r] ?? 0), height }}>
                <div
                  className={["sheet-row-head", rowSelected ? "is-in-selection" : ""].filter(Boolean).join(" ")}
                  data-row-head={r}
                  style={{ width: rowHeadW, height, transform: `translateX(${viewport.left}px)` }}
                >
                  {r + 1}
                </div>
                {cols.map((c) => {
                  if (covered.has(`${r}:${c}`) || spanOrigin(sheet, r, c)) return null;
                  const cell = row?.get(c);
                  const selected = inRange(range, r, c);
                  const active = r === selection.focus.row && c === selection.focus.col;
                  const hit = hitSet.has(`${r}:${c}`);
                  const look = cell?.s != null ? sheet.looks?.[cell.s] : undefined;
                  const colW = widths[c] ?? 0;
                  const wrap = !!look?.w && colW >= 96;
                  const spanW = wrap ? colW : overflowWidth(sheet, widths, r, c);
                  const wide = spanW > colW + 1;
                  const quiet = selected || hit;
                  return (
                    <div
                      key={c}
                      role="gridcell"
                      aria-selected={selected}
                      className={[
                        "sheet-cell",
                        cell?.n ? "is-number" : "",
                        wrap ? "is-wrap" : "",
                        wide ? "is-overflow" : "",
                        selected ? "is-selected" : "",
                        active ? "is-active" : "",
                        hit ? "is-hit" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      style={{ left: rowHeadW + offsets[c], width: spanW, height, ...lookStyle(look, quiet || wide) }}
                      title={cell && cell.t.length > 40 ? cell.t : undefined}
                    >
                      {wide && !quiet && look?.f ? <span className="sheet-cell-fill" style={{ width: colW, background: look.f }} /> : null}
                      {cell?.t ?? ""}
                    </div>
                  );
                })}
              </div>
            );
          })}
          {spans.map((merge) => {
            const cell = sheet.rows.get(merge.r)?.get(merge.c);
            const look = cell?.s != null ? sheet.looks?.[cell.s] : undefined;
            const selected = inRange(range, merge.r, merge.c);
            const active = merge.r === selection.focus.row && merge.c === selection.focus.col;
            const hit = hitSet.has(`${merge.r}:${merge.c}`);
            const endCol = Math.min(sheet.colCount, merge.c + merge.cols);
            const endRow = Math.min(sheet.rowCount, merge.r + merge.rows);
            const width = (offsets[endCol] ?? totalW) - (offsets[merge.c] ?? 0);
            const top = rowOff[merge.r] ?? 0;
            const height = (rowOff[endRow] ?? top) - top;
            return (
              <div
                key={`span-${merge.r}:${merge.c}`}
                role="gridcell"
                className={["sheet-cell", "is-span", look?.w ? "is-wrap" : "", cell?.n ? "is-number" : "", selected ? "is-selected" : "", active ? "is-active" : "", hit ? "is-hit" : ""].filter(Boolean).join(" ")}
                style={{
                  top: HEADER_HEIGHT + top,
                  left: rowHeadW + (offsets[merge.c] ?? 0),
                  width,
                  height,
                  ...lookStyle(look, selected || hit),
                }}
                title={cell && cell.t.length > 40 ? cell.t : undefined}
              >
                {cell?.t ?? ""}
              </div>
            );
          })}
          {(sheet.images ?? []).map((image, index) => (
            <img
              key={`pic-${index}`}
              className="sheet-pic"
              alt=""
              src={image.src}
              style={{
                top: HEADER_HEIGHT + (rowOff[image.r] ?? 0) + image.y,
                left: rowHeadW + (offsets[image.c] ?? 0) + image.x,
                width: image.w,
                height: image.h,
              }}
            />
          ))}
        </div>
      </div>
    </>
  );
}

function coveredCells(merges: SheetMerge[] | undefined): Set<string> {
  const covered = new Set<string>();
  for (const merge of merges ?? []) {
    for (let r = merge.r; r < merge.r + merge.rows; r++) {
      for (let c = merge.c; c < merge.c + merge.cols; c++) {
        if (r === merge.r && c === merge.c) continue;
        covered.add(`${r}:${c}`);
      }
    }
  }
  return covered;
}

function spanOrigin(sheet: SheetData, row: number, col: number): boolean {
  return (sheet.merges ?? []).some((merge) => merge.r === row && merge.c === col && (merge.rows > 1 || merge.cols > 1));
}

function lookStyle(look: CellLook | undefined, quiet: boolean): { background?: string; color?: string; fontWeight?: number; fontStyle?: string; fontSize?: number; textDecoration?: "underline"; textAlign?: "left" | "center" | "right"; justifyContent?: "flex-start" | "center" | "flex-end" } {
  if (!look) return {};
  const align = look.a === "center" ? "center" : look.a === "right" ? "flex-end" : look.a === "left" ? "flex-start" : undefined;
  return {
    background: quiet ? undefined : look.f,
    color: look.c,
    fontWeight: look.b ? 700 : undefined,
    fontStyle: look.i ? "italic" : undefined,
    textDecoration: look.u ? "underline" : undefined,
    fontSize: look.z,
    textAlign: look.a,
    justifyContent: align,
  };
}
