import fs from "node:fs";
import path from "node:path";

/**
 * Find a domain's icon from its own homepage and keep the bytes on disk. Only that host and its
 * subdomains are fetched, so no favicon service learns which companies are in Spaces.
 * A later lookup reads the file and does not touch the network.
 */

const MAX_ICON_BYTES = 512_000;

const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export function isIconDomain(domain: string): boolean {
  return HOST.test(domain) && !/^\d+(\.\d+){3}$/.test(domain);
}

function hostAllowed(hostname: string, domain: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  const root = domain.toLowerCase();
  return host === root || host.endsWith(`.${root}`);
}

function attr(tag: string, name: string): string | null {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>]+))`, "i").exec(tag);
  return match ? (match[1] ?? match[2] ?? match[3] ?? "") : null;
}

/** Icon URLs declared on the page, apple-touch-icon first, then png. Off-site icons are dropped. */
export function iconUrlsFromHtml(html: string, pageUrl: string, domain: string): string[] {
  const tags = html.match(/<link\b[^>]*>/gi) ?? [];
  const found: { url: string; rank: number }[] = [];
  for (const tag of tags) {
    const rel = attr(tag, "rel");
    const href = attr(tag, "href");
    if (!rel || !href) continue;
    const rels = rel.toLowerCase().split(/\s+/);
    const apple = rels.some((item) => item.startsWith("apple-touch-icon"));
    if (!apple && !rels.includes("icon")) continue;
    let url: URL;
    try {
      url = new URL(href, pageUrl);
    } catch {
      continue;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") continue;
    if (!hostAllowed(url.hostname, domain)) continue;
    const type = (attr(tag, "type") ?? "").toLowerCase();
    const png = type.includes("png") || url.pathname.toLowerCase().endsWith(".png");
    const rank = apple ? 0 : png ? 1 : 2;
    found.push({ url: url.toString(), rank });
  }
  found.sort((a, b) => a.rank - b.rank);
  return [...new Set(found.map((item) => item.url))].slice(0, 6);
}

type ImageKind = "png" | "jpg" | "gif" | "webp" | "ico" | "svg";

const MIME: Record<ImageKind, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  ico: "image/x-icon",
  svg: "image/svg+xml",
};

type IconIndex = Record<string, { file: string | null }>;

function staticIconUrls(domain: string): string[] {
  return [`https://${domain}/apple-touch-icon.png`, `https://${domain}/favicon.png`, `https://${domain}/favicon.ico`, `https://${domain}/favicon.svg`];
}

/** Reject HTML error pages. Accept a real image by its magic bytes, then by content type. */
export function imageKind(bytes: Buffer, contentType: string, url: string): ImageKind | null {
  if (bytes.length < 16 || bytes.length > MAX_ICON_BYTES) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "jpg";
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return "gif";
  if (bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") return "webp";
  if (bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) return "ico";
  const head = bytes.subarray(0, 240).toString("utf8").trimStart().toLowerCase();
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) return "svg";
  const type = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (type === "image/png") return "png";
  if (type === "image/jpeg") return "jpg";
  if (type === "image/gif") return "gif";
  if (type === "image/webp") return "webp";
  if (type === "image/x-icon" || type === "image/vnd.microsoft.icon") return "ico";
  if (type === "image/svg+xml" || url.toLowerCase().endsWith(".svg")) return head.includes("<svg") ? "svg" : null;
  return null;
}

function readIndex(dir: string): IconIndex {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8")) as IconIndex;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeIndex(dir: string, index: IconIndex): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.json"), JSON.stringify(index), { mode: 0o600 });
}

function dataUrl(file: string, kind: ImageKind): string {
  return `data:${MIME[kind]};base64,${fs.readFileSync(file).toString("base64")}`;
}

function kindFromName(file: string): ImageKind | null {
  const ext = path.extname(file).slice(1);
  if (ext === "png" || ext === "jpg" || ext === "gif" || ext === "webp" || ext === "ico" || ext === "svg") return ext;
  return null;
}

const inflight = new Map<string, Promise<string | null>>();

/**
 * The domain's icon as a data URL. The first call downloads it from the site and saves the file.
 * Every later call reads that file.
 */
export function localDomainIcon(domain: string, opts: { dir: string; fetchImpl?: typeof fetch }): Promise<string | null> {
  const host = domain.trim().toLowerCase();
  if (!isIconDomain(host)) return Promise.resolve(null);
  const key = `${opts.dir}\0${host}`;
  const pending = inflight.get(key);
  if (pending) return pending;
  const job = loadLocalIcon(host, opts.dir, opts.fetchImpl ?? fetch).then(
    (src) => {
      if (!src) inflight.delete(key);
      return src;
    },
    (error: unknown) => {
      inflight.delete(key);
      throw error;
    },
  );
  inflight.set(key, job);
  return job;
}

async function loadLocalIcon(domain: string, dir: string, fetchImpl: typeof fetch): Promise<string | null> {
  const index = readIndex(dir);
  const saved = index[domain];
  if (saved) {
    if (!saved.file) return null;
    const kind = kindFromName(saved.file);
    const file = path.join(dir, path.basename(saved.file));
    if (kind && fs.existsSync(file)) return dataUrl(file, kind);
  }
  const got = await downloadIcon(domain, fetchImpl);
  if (got.status === "offline" || (got.status === "miss" && !got.remember)) return null;
  fs.mkdirSync(dir, { recursive: true });
  if (got.status === "miss") {
    index[domain] = { file: null };
    writeIndex(dir, index);
    return null;
  }
  const fileName = `${domain}.${got.kind}`;
  fs.writeFileSync(path.join(dir, fileName), got.bytes, { mode: 0o600 });
  index[domain] = { file: fileName };
  writeIndex(dir, index);
  return `data:${MIME[got.kind]};base64,${got.bytes.toString("base64")}`;
}

async function downloadIcon(
  domain: string,
  fetchImpl: typeof fetch,
): Promise<{ status: "offline" } | { status: "miss"; remember: boolean } | { status: "hit"; bytes: Buffer; kind: ImageKind }> {
  const home = await readHomepage(domain, fetchImpl).catch(() => ({ ok: false, urls: [] as string[] }));
  let reached = false;
  for (const url of [...staticIconUrls(domain), ...home.urls]) {
    try {
      const response = await fetchImpl(url, {
        redirect: "follow",
        signal: AbortSignal.timeout(8_000),
        headers: { Accept: "image/*,*/*;q=0.8", "User-Agent": "z8l" },
      });
      reached = true;
      if (!response.ok) continue;
      const finalUrl = response.url || url;
      if (!hostAllowed(new URL(finalUrl).hostname, domain)) continue;
      const bytes = Buffer.from(await response.arrayBuffer());
      const kind = imageKind(bytes, response.headers.get("content-type") ?? "", finalUrl);
      if (!kind) continue;
      return { status: "hit", bytes, kind };
    } catch {
      /* try the next URL */
    }
  }
  if (!reached && !home.ok) return { status: "offline" };
  return { status: "miss", remember: home.ok };
}

const cache = new Map<string, Promise<string[]>>();

/** `<link rel="icon">` URLs from the domain's own homepage, or none. */
export function discoverDomainIcons(domain: string, fetchImpl: typeof fetch = fetch): Promise<string[]> {
  const host = domain.trim().toLowerCase();
  if (!isIconDomain(host)) return Promise.resolve([]);
  const hit = cache.get(host);
  if (hit) return hit;
  const pending = readHomepage(host, fetchImpl).then((page) => page.urls).catch(() => [] as string[]);
  cache.set(host, pending);
  return pending;
}

async function readHomepage(domain: string, fetchImpl: typeof fetch): Promise<{ ok: boolean; urls: string[] }> {
  let ok = false;
  for (const page of [`https://${domain}/`, `https://www.${domain}/`]) {
    try {
      const response = await fetchImpl(page, {
        redirect: "follow",
        signal: AbortSignal.timeout(8_000),
        headers: { Accept: "text/html", "User-Agent": "z8l" },
      });
      ok = true;
      if (!response.ok) continue;
      const finalUrl = response.url || page;
      if (!hostAllowed(new URL(finalUrl).hostname, domain)) continue;
      const html = (await response.text()).slice(0, 300_000);
      const urls = iconUrlsFromHtml(html, finalUrl, domain);
      if (urls.length) return { ok: true, urls };
    } catch {
      /* the other host, or the monogram */
    }
  }
  return { ok, urls: [] };
}
