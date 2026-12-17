import { access, constants } from "node:fs/promises";
import { execFile } from "node:child_process";

export const REPOSITORY = "rhagerty32/z8l";
export const GITHUB_URL = "https://github.com/rhagerty32/z8l";
export const VENMO_URL = "https://account.venmo.com/u/rdhagerty";

const GH_CANDIDATES = ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"];

export type GitHubStarOffer = {
  installed: boolean;
  /** Null when `gh` is missing or the status line could not be read. */
  starred: boolean | null;
  venmoUrl: string;
  githubUrl: string;
};

/** `owner/name` only. "." and ".." would leave the starred path. */
export function starredPath(repository: string): string | undefined {
  const segments = repository.split("/");
  if (segments.length !== 2 || segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    return undefined;
  }
  return `user/starred/${segments.map(encodeURIComponent).join("/")}`;
}

export function allowedSupportUrl(url: string): boolean {
  return url === GITHUB_URL || url === VENMO_URL;
}

/** First HTTP status in `gh api -i` output. Null when the command did not reach GitHub. */
export function httpStatus(output: string): number | null {
  const match = output.match(/HTTP\/\d(?:\.\d)?\s+(\d{3})/);
  if (!match) return null;
  return Number(match[1]);
}

/** Only 204 means the account starred the repo. Any other status means it did not. */
export function interpretStarCheck(status: number | null): boolean | null {
  if (status === null) return null;
  return status === 204;
}

export function interpretStarPut(status: number | null): boolean {
  return status === 204;
}

export async function resolveGhBinary(
  pathEnv: string,
  exists: (file: string) => Promise<boolean>,
): Promise<string | null> {
  const seen = new Set<string>();
  const candidates = [
    ...pathEnv.split(":").filter(Boolean).map((dir) => `${dir}/gh`),
    ...GH_CANDIDATES,
  ];
  for (const file of candidates) {
    if (seen.has(file)) continue;
    seen.add(file);
    if (await exists(file)) return file;
  }
  return null;
}

type GhResult = { output: string };

let cachedBin: string | null | undefined;

async function ghBin(): Promise<string | null> {
  if (cachedBin !== undefined) return cachedBin;
  cachedBin = await resolveGhBinary(process.env.PATH ?? "", async (file) => {
    try {
      await access(file, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
  return cachedBin;
}

function runGh(bin: string, args: string[]): Promise<GhResult> {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: 15_000 }, (error, stdout, stderr) => {
      resolve({ output: `${stdout ?? ""}\n${stderr ?? ""}` });
      void error;
    });
  });
}

export async function githubStarOffer(): Promise<GitHubStarOffer> {
  const links = { venmoUrl: VENMO_URL, githubUrl: GITHUB_URL };
  const bin = await ghBin();
  if (!bin) return { installed: false, starred: null, ...links };
  const path = starredPath(REPOSITORY);
  if (!path) return { installed: true, starred: null, ...links };
  const result = await runGh(bin, ["api", "-i", path]);
  return { installed: true, starred: interpretStarCheck(httpStatus(result.output)), ...links };
}

export async function starRepository(): Promise<boolean> {
  const bin = await ghBin();
  const path = starredPath(REPOSITORY);
  if (!bin || !path) return false;
  const result = await runGh(bin, ["api", "--method", "PUT", "-i", path]);
  return interpretStarPut(httpStatus(result.output));
}
