/**
 * Selectable text in the attachment viewer: which files get a plain-text preview, how a PDF text
 * layer is scaled to the drawn page, and the select-all / copy / click-outside rules.
 * Kept free of React and pdf.js so it can be tested directly.
 */

/** Extensions shown as plain text. HTML and Office files are left out: they need a renderer, not a text dump. */
const TEXT_EXTENSIONS = new Set([
  "txt", "text", "log", "md", "markdown", "csv", "tsv", "json", "jsonl", "ndjson", "xml", "yml", "yaml",
  "toml", "ini", "cfg", "conf", "env.example", "ics", "vcf", "eml", "diff", "patch", "sql", "rtf",
  "js", "mjs", "cjs", "jsx", "ts", "tsx", "py", "rb", "go", "rs", "java", "kt", "swift", "c", "h",
  "cc", "cpp", "hpp", "cs", "php", "sh", "bash", "zsh", "css", "scss", "less", "lua", "r", "pl",
]);

const TEXT_MIME = /^(text\/(?!html\b)[\w.+-]+|application\/(json|ld\+json|xml|x-yaml|yaml|toml|x-sh|javascript|sql|x-ndjson))$/i;

/** Above this many characters the preview stops and says so, so a huge log can't stall the modal. */
export const TEXT_PREVIEW_MAX_CHARS = 400_000;

function extensionOf(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".env.example")) return "env.example";
  const dot = lower.lastIndexOf(".");
  return dot > 0 ? lower.slice(dot + 1) : "";
}

/** True when a file should open as selectable plain text. */
export function isTextPreviewable(filename: string, mime: string | null): boolean {
  if (mime && /^text\/html\b/i.test(mime)) return false;
  if (mime && TEXT_MIME.test(mime)) return true;
  return TEXT_EXTENSIONS.has(extensionOf(filename));
}

function bytesOf(src: string): Uint8Array | null {
  const comma = src.indexOf(",");
  if (!src.startsWith("data:") || comma < 0) return null;
  const meta = src.slice(5, comma);
  const payload = src.slice(comma + 1);
  try {
    if (/;base64/i.test(meta)) {
      const binary = atob(payload);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes;
    }
    return new TextEncoder().encode(decodeURIComponent(payload));
  } catch {
    return null;
  }
}

export type TextPreview = { text: string; truncated: boolean };

/** Decode a data: URL as UTF-8 text. Null when it isn't a data URL or looks binary (NUL bytes up front). */
export function decodeTextPreview(src: string, maxChars = TEXT_PREVIEW_MAX_CHARS): TextPreview | null {
  const bytes = bytesOf(src);
  if (!bytes) return null;
  const probe = bytes.subarray(0, 4096);
  if (probe.includes(0)) return null;
  let text = new TextDecoder("utf-8").decode(bytes);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (text.length <= maxChars) return { text, truncated: false };
  return { text: text.slice(0, maxChars), truncated: true };
}

/**
 * pdf.js sizes text-layer spans as `--total-scale-factor × PDF points`. The page image is laid out
 * `cssWidth` CSS pixels wide (before the viewer's CSS zoom), so that ratio is the factor that puts
 * every span on top of its glyphs. CSS zoom then scales image and text together.
 */
export function textLayerScale(cssWidth: number, pointWidth: number): number {
  if (!(cssWidth > 0) || !(pointWidth > 0)) return 1;
  return cssWidth / pointWidth;
}

/**
 * The modal closes on a click on the dim backdrop, but not when a text drag started inside the card
 * and ended outside it: the browser fires that click on the backdrop too.
 */
export function backdropClickCloses(downOnBackdrop: boolean, clickOnBackdrop: boolean): boolean {
  return downOnBackdrop && clickOnBackdrop;
}

/** What to put on the clipboard for a text-layer selection: plain text, NULs dropped, then pdf.js's own Unicode clean-up (ligatures and the like). */
export function cleanCopiedPdfText(text: string, normalize: (text: string) => string = (t) => t): string {
  return normalize(text.replace(/\u0000/g, ""));
}

/**
 * Select the open document's text: every pdf.js text layer under `root` from the first to the last,
 * or all of `root` (a plain-text preview). Never reaches the app behind the modal.
 */
export function selectDocumentText(root: HTMLElement): void {
  const doc = root.ownerDocument;
  const selection = doc.getSelection();
  if (!selection) return;
  const layers = Array.from(root.querySelectorAll<HTMLElement>(".textLayer"));
  const first = layers[0];
  const last = layers.at(-1);
  const range = doc.createRange();
  if (first && last) {
    range.setStart(first, 0);
    range.setEnd(last, last.childNodes.length);
  } else {
    range.selectNodeContents(root);
  }
  selection.removeAllRanges();
  selection.addRange(range);
}
