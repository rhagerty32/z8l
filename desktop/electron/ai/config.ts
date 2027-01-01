import fs from "node:fs";
import path from "node:path";
import { userDataDir } from "../paths.js";
import { DEFAULT_AI_CONFIG, sanitizeAiConfig, type AiProviderConfig } from "./types.js";

export { sanitizeAiConfig };

function configPath(): string {
  return path.join(userDataDir(), "ai-config.json");
}

export function loadAiConfig(): AiProviderConfig {
  try {
    const raw = fs.readFileSync(configPath(), "utf8");
    return sanitizeAiConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_AI_CONFIG };
  }
}

export function saveAiConfig(next: AiProviderConfig): AiProviderConfig {
  const sanitized = sanitizeAiConfig(next);
  fs.writeFileSync(configPath(), JSON.stringify(sanitized, null, 2), { mode: 0o600 });
  return sanitized;
}

export function clearAiConfig(): AiProviderConfig {
  return saveAiConfig({ ...DEFAULT_AI_CONFIG });
}

/** Renderer-safe snapshot: no secrets. */
export function publicAiConfig(config = loadAiConfig()): AiProviderConfig {
  return { ...config };
}
