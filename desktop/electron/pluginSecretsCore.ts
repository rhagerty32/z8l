export type PluginSecretBundle = {
  grokKey: string;
  museKey: string;
};

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asKey(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Pull Grok and Muse keys out of a saved `z8l.integrations` blob. */
export function extractIntegrationsSecrets(raw: string | null | undefined): PluginSecretBundle {
  if (!raw) return { grokKey: "", museKey: "" };
  try {
    const parsed = asObject(JSON.parse(raw));
    const grok = asObject(parsed?.grokBot);
    const muse = asObject(parsed?.muse);
    return { grokKey: asKey(grok?.key), museKey: asKey(muse?.key) };
  } catch {
    return { grokKey: "", museKey: "" };
  }
}

/** Keep plugin settings, drop the keys. */
export function stripIntegrationsSecrets(raw: string): string {
  try {
    const parsed = asObject(JSON.parse(raw));
    if (!parsed) return raw;
    const grok = asObject(parsed.grokBot);
    const muse = asObject(parsed.muse);
    if (grok) parsed.grokBot = { ...grok, key: "" };
    if (muse) parsed.muse = { ...muse, key: "" };
    return JSON.stringify(parsed);
  } catch {
    return raw;
  }
}

export function stripUiSettingsSecrets(settings: Record<string, string>): Record<string, string> {
  const raw = settings["z8l.integrations"];
  if (!raw) return settings;
  return { ...settings, "z8l.integrations": stripIntegrationsSecrets(raw) };
}
