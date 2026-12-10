import type { Space, SpaceSwatch, SpaceThumb } from "./spaceTypes";
import { isValidDomain } from "./spaceRules.ts";

/**
 * Where a domain's icon might live, best first. Only the domain's own site is asked: no
 * third-party favicon service learns which companies are in your Spaces.
 */
export function thumbCandidates(domain: string): string[] {
  const host = domain.trim().toLowerCase();
  if (!isValidDomain(host)) return [];
  return [
    `https://${host}/apple-touch-icon.png`,
    `https://${host}/apple-touch-icon-precomposed.png`,
    `https://www.${host}/apple-touch-icon.png`,
    `https://${host}/favicon.ico`,
    `https://${host}/favicon.png`,
    `https://${host}/favicon.svg`,
  ];
}

/** True when `url` is an http(s) image on this domain or one of its subdomains. */
export function sameSiteIcon(domain: string, url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
    const root = domain.trim().toLowerCase();
    return host === root || host.endsWith(`.${root}`);
  } catch {
    return false;
  }
}

/** Next URL to try after `failed` ones, or null to fall back to the monogram. `discovered` comes from the site's own `<link rel="icon">`. */
export function nextThumbSource(domain: string, failed: ReadonlySet<string>, discovered: readonly string[] = []): string | null {
  const extras = discovered.filter((url) => sameSiteIcon(domain, url) && !thumbCandidates(domain).includes(url));
  return [...thumbCandidates(domain), ...extras].find((url) => !failed.has(url)) ?? null;
}

export function monogramLetter(name: string, letter?: string): string {
  const pick = (letter ?? "").trim() || name.trim().replace(/^[^\p{L}\p{N}]+/u, "");
  return (pick[0] ?? "?").toUpperCase();
}

const SWATCHES: SpaceSwatch[] = ["green", "purple", "orange", "red", "blue", "pink", "moss"];

/** The same name always gets the same color. */
export function swatchFor(name: string): SpaceSwatch {
  let hash = 0;
  for (const ch of name.toLowerCase()) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0;
  return SWATCHES[hash % SWATCHES.length];
}

/** Fill and ink for a monogram, from the Figma `avatar/*` tokens. */
export const SWATCH_FILL: Record<SpaceSwatch, { fill: string; ink: string }> = {
  green: { fill: "#34c759", ink: "#1c1c1e" },
  moss: { fill: "var(--accent)", ink: "var(--bg-elev)" },
  purple: { fill: "#af52de", ink: "#1c1c1e" },
  orange: { fill: "#ff9500", ink: "#1c1c1e" },
  red: { fill: "#ff3b30", ink: "#1c1c1e" },
  blue: { fill: "#007aff", ink: "#1c1c1e" },
  pink: { fill: "#ff2d55", ink: "#1c1c1e" },
  gray: { fill: "#8e8e93", ink: "#1c1c1e" },
};

/** Options for the Configure picker: one per domain, then the monogram, then any custom image. */
export function thumbOptions(space: Pick<Space, "name" | "rules" | "thumb">): SpaceThumb[] {
  const options: SpaceThumb[] = space.rules.domains.map((domain) => ({ kind: "domain", domain }));
  options.push({ kind: "monogram", letter: space.thumb.kind === "monogram" ? space.thumb.letter : undefined, color: space.thumb.kind === "monogram" ? space.thumb.color : swatchFor(space.name) });
  if (space.thumb.kind === "custom") options.push(space.thumb);
  return options;
}

/** A new Space shows its first domain's icon; with no domain, a monogram. */
export function defaultThumb(name: string, domains: string[]): SpaceThumb {
  return domains[0] ? { kind: "domain", domain: domains[0] } : { kind: "monogram", color: swatchFor(name) };
}

/** Drop a domain thumb whose domain left the rules. */
export function reconcileThumb(space: Pick<Space, "name" | "rules" | "thumb">): SpaceThumb {
  if (space.thumb.kind === "domain" && !space.rules.domains.includes(space.thumb.domain)) return defaultThumb(space.name, space.rules.domains);
  return space.thumb;
}

export function sameThumb(a: SpaceThumb, b: SpaceThumb): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "domain" && b.kind === "domain") return a.domain === b.domain;
  if (a.kind === "custom" && b.kind === "custom") return a.dataURL === b.dataURL;
  return true;
}
