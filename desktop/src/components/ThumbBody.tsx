import { useEffect, useRef, useState, type ReactNode } from "react";
import { THUMB_MAX_BYTES, thumbKind } from "../attachmentThumb";
import type { Attachment } from "../types";
import { useVideoPoster } from "../videoFrames";
import { BoundedCache } from "../boundedCache.ts";

/**
 * The picture, first PDF page, or top of a spreadsheet inside a thumbnail.
 * Parsers stay out of the startup bundle until a tile of that type is actually on screen.
 */

type ThumbCell = { t: string; n: boolean };
type ThumbGrid = ThumbCell[][];

const SHEET_ROWS = 6;
const SHEET_COLS = 4;
const sheetGrids = new BoundedCache<string, Promise<ThumbGrid | null>>(48);

function mimeFromSrc(src: string | null): string | null {
  if (!src?.startsWith("data:")) return null;
  return src.slice(5).split(";")[0] ?? null;
}

async function loadSheetGrid(src: string, filename: string, mime: string | null): Promise<ThumbGrid | null> {
  const { bytesFromSrc, parseSpreadsheetBytes } = await import("../sheet/sheetClient");
  const bytes = await bytesFromSrc(src);
  const result = await parseSpreadsheetBytes(bytes, filename, mime);
  if (!result.ok) return null;
  const sheet = result.workbook.sheets.find((item) => item.rows.size) ?? result.workbook.sheets[0];
  if (!sheet) return null;
  const cols = Math.min(Math.max(sheet.colCount, 1), SHEET_COLS);
  const rows = Math.min(Math.max(sheet.rowCount, 1), SHEET_ROWS);
  const grid: ThumbGrid = [];
  for (let r = 0; r < rows; r++) {
    const row: ThumbCell[] = [];
    for (let c = 0; c < cols; c++) {
      const cell = sheet.rows.get(r)?.get(c);
      row.push({ t: cell?.t ?? "", n: Boolean(cell?.n) });
    }
    grid.push(row);
  }
  return grid.some((row) => row.some((cell) => cell.t)) ? grid : null;
}

function sheetGrid(id: string, filename: string, mimeType: string | undefined, src: string): Promise<ThumbGrid | null> {
  const key = `${id}:${filename}:${src.length}`;
  const cached = sheetGrids.get(key);
  if (cached) return cached;
  const pending = loadSheetGrid(src, filename, mimeType ?? null).catch(() => null);
  sheetGrids.set(key, pending);
  return pending;
}

function SheetTable({ grid }: { grid: ThumbGrid }) {
  return (
    <div className="attach-sheet-thumb" aria-hidden>
      <table>
        <tbody>
          {grid.map((row, r) => (
            <tr key={r}>
              {row.map((cell, c) => (
                <td key={c} className={cell.n ? "is-num" : undefined}>
                  {cell.t}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ThumbBody({
  file,
  src,
  pdfWidth,
  fallback,
  onReady,
  onPending,
}: {
  file: Attachment;
  src: string | null;
  pdfWidth: number;
  fallback: ReactNode;
  onReady?: (ready: boolean) => void;
  onPending?: (pending: boolean) => void;
}) {
  const kind = thumbKind(file);
  const heavy = file.byteCount > THUMB_MAX_BYTES;
  const mime = mimeFromSrc(src);
  const image = Boolean(src) && !heavy && (kind === "image" || Boolean(mime?.startsWith("image/") && mime !== "image/svg+xml"));
  const pdf = Boolean(src) && !heavy && !image && (kind === "pdf" || mime === "application/pdf");
  const sheet = Boolean(src) && !heavy && !image && !pdf && kind === "sheet";
  const video = Boolean(src) && !heavy && !image && !pdf && !sheet && kind === "video";
  const poster = useVideoPoster(video ? src : null, file.filename, video);
  const [page, setPage] = useState<string | null>(null);
  const [pdfFailed, setPdfFailed] = useState(false);
  const [grid, setGrid] = useState<ThumbGrid | null>(null);
  const [sheetFailed, setSheetFailed] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const onReadyRef = useRef(onReady);
  const onPendingRef = useRef(onPending);
  onReadyRef.current = onReady;
  onPendingRef.current = onPending;

  useEffect(() => {
    setImgFailed(false);
  }, [src]);

  useEffect(() => {
    if (!pdf || !src) {
      setPage(null);
      setPdfFailed(false);
      return;
    }
    let cancelled = false;
    setPage(null);
    setPdfFailed(false);
    void import("../pdfPreview")
      .then(({ pdfFirstPageThumb }) => pdfFirstPageThumb(src, pdfWidth))
      .then(
        (url) => {
          if (!cancelled) setPage(url);
        },
        () => {
          if (!cancelled) setPdfFailed(true);
        },
      );
    return () => {
      cancelled = true;
    };
  }, [pdf, src, pdfWidth]);

  const fileId = file.id;
  const filename = file.filename;
  const mimeType = file.mimeType;
  useEffect(() => {
    if (!sheet || !src) {
      setGrid(null);
      setSheetFailed(false);
      return;
    }
    let cancelled = false;
    setGrid(null);
    setSheetFailed(false);
    void sheetGrid(fileId, filename, mimeType, src).then((next) => {
      if (cancelled) return;
      if (next) setGrid(next);
      else setSheetFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [sheet, src, fileId, filename, mimeType]);

  const showImage = Boolean(image && src && !imgFailed);
  const showPage = Boolean(page);
  const showGrid = Boolean(grid);
  const showPoster = Boolean(poster);
  const ready = showImage || showPage || showGrid || showPoster;
  const pending = Boolean((pdf && !page && !pdfFailed) || (sheet && !grid && !sheetFailed) || (video && !poster));

  useEffect(() => {
    onReadyRef.current?.(ready);
  }, [ready]);
  useEffect(() => {
    onPendingRef.current?.(pending);
  }, [pending]);

  if (showImage && src) return <img src={src} alt="" draggable={false} onError={() => setImgFailed(true)} />;
  if (showPage && page) return <img className="is-page" src={page} alt="" draggable={false} />;
  if (showGrid && grid) return <SheetTable grid={grid} />;
  if (showPoster && poster) return <img src={poster} alt="" draggable={false} />;
  return <>{fallback}</>;
}
