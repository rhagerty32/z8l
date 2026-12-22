export const LINEAR_PREFS_KEY = "z8l-linear";

export type LinearTeamChoice = {
  id: string;
  key: string;
  name: string;
};

export type LinearPrefs = {
  defaultTeamId: string;
};

export type LinearIssueRef = {
  id: string;
  identifier: string;
  url: string;
  teamId: string;
  teamName: string;
  teamKey: string;
};

export function parseLinearPrefs(raw: string | null | undefined): LinearPrefs {
  if (!raw) return { defaultTeamId: "" };
  try {
    const parsed = JSON.parse(raw) as Partial<LinearPrefs>;
    return { defaultTeamId: typeof parsed.defaultTeamId === "string" ? parsed.defaultTeamId : "" };
  } catch {
    return { defaultTeamId: "" };
  }
}

export function serializeLinearPrefs(prefs: LinearPrefs): string {
  return JSON.stringify({ defaultTeamId: prefs.defaultTeamId });
}

export function readLinearDefaultTeamId(storage: { getItem(key: string): string | null }): string {
  try {
    return parseLinearPrefs(storage.getItem(LINEAR_PREFS_KEY)).defaultTeamId;
  } catch {
    return "";
  }
}

export function writeLinearDefaultTeamId(
  storage: { setItem(key: string, value: string): void },
  teamId: string,
): string {
  const defaultTeamId = teamId.trim();
  storage.setItem(LINEAR_PREFS_KEY, serializeLinearPrefs({ defaultTeamId }));
  return defaultTeamId;
}

/** Settings sync watches z8l-linear through the localStorage wrapper. */
export function linearPrefsStorageKey() {
  return LINEAR_PREFS_KEY;
}

/** Saved team if Linear still returns it, otherwise the first team. */
export function resolveDefaultTeam<T extends { id: string }>(
  teams: T[],
  savedTeamId: string | null | undefined,
): T | null {
  if (teams.length === 0) return null;
  const saved = savedTeamId?.trim() ?? "";
  if (saved) {
    const match = teams.find((team) => team.id === saved);
    if (match) return match;
  }
  return teams[0] ?? null;
}

export function linearTeamLabel(team: { key: string; name: string }): string {
  const name = team.name.trim();
  const key = team.key.trim();
  if (name && key && name.toUpperCase() !== key.toUpperCase()) return `${name} (${key})`;
  return name || key;
}

export function linearIssueFromLink(result: {
  id?: string;
  identifier: string;
  url: string;
  team?: { id: string; name: string; key: string };
}): LinearIssueRef | null {
  if (!result.id || !result.identifier) return null;
  return {
    id: result.id,
    identifier: result.identifier,
    url: result.url,
    teamId: result.team?.id ?? "",
    teamName: result.team?.name ?? "",
    teamKey: result.team?.key ?? "",
  };
}

export function applyLinearIssueTeamUpdate(
  current: LinearIssueRef,
  updated: {
    id?: string;
    identifier?: string;
    url?: string;
    team?: { id: string; name: string; key: string };
  },
): LinearIssueRef {
  return {
    id: updated.id || current.id,
    identifier: updated.identifier || current.identifier,
    url: updated.url || current.url,
    teamId: updated.team?.id || current.teamId,
    teamName: updated.team?.name ?? current.teamName,
    teamKey: updated.team?.key ?? current.teamKey,
  };
}
