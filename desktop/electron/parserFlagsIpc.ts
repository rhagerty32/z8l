import { app, type IpcMain } from "electron";
import { relayConfig, uiPreviewConfig } from "./config.js";
import { timedFetch } from "./fetchTimeout.js";
import { validAccessToken } from "./oauth.js";
import { ParserFlags, parserFlagPlatform } from "./parserFlags.js";
import { tokenStore } from "./tokenStore.js";

let client: ParserFlags | null = null;

function parserFlagsClient(): ParserFlags {
  client ??= new ParserFlags({
    config: uiPreviewConfig.isEnabled() ? null : relayConfig.get(),
    account: () => tokenStore.load()?.email ?? null,
    accessToken: () => validAccessToken(),
    fetch: (url, init) => timedFetch(url, init, 60_000, "Parser flag"),
    nowSec: () => Math.floor(Date.now() / 1000),
    appVersion: app.getVersion(),
    platform: parserFlagPlatform(),
  });
  return client;
}

export function registerParserFlagsIpc(ipcMain: IpcMain): void {
  ipcMain.handle("z8l:submit-parser-flag", (_event, payload: unknown) => parserFlagsClient().submit(payload));
}

export function resetParserFlags(): void {
  client?.reset();
  client = null;
}
