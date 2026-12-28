// Renders the plugin key sync section through react-dom/server. Node runs .ts natively here but
// not .tsx, so this file adds a small loader (same pattern as inviteRow.test.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { transformSync } from "rolldown/experimental";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/\?url$/.test(specifier)) return { url: `data:text/javascript,export default ${JSON.stringify(specifier.replace(/\?url$/, ""))};`, shortCircuit: true };
    if (/\.css$/.test(specifier)) return { url: "data:text/javascript,export {};", shortCircuit: true };
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:") && !/\.[cm]?[jt]sx?$/.test(specifier)) {
      for (const ext of [".ts", ".tsx", "/index.ts", "/index.tsx"]) {
        const candidate = new URL(specifier + ext, context.parentURL);
        if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.endsWith(".tsx")) {
      const source = readFileSync(fileURLToPath(url), "utf8").replaceAll(
        "import.meta.env.Z8L_UI_PREVIEW === true",
        "false",
      );
      const out = transformSync(fileURLToPath(url), source, { jsx: { runtime: "automatic" } });
      if (out.errors.length) throw new Error(`${url}: ${out.errors.map((e) => e.message).join("; ")}`);
      return { format: "module", source: out.code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const here = new URL(".", import.meta.url);
const load = async <T>(rel: string): Promise<T> => (await import(pathToFileURL(fileURLToPath(new URL(rel, here))).href)) as T;

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { PluginKeySyncSection } = await load<typeof import("./SettingsPluginKeySync.tsx")>("./SettingsPluginKeySync.tsx");
const { pluginKeySyncView } = await load<typeof import("../pluginKeySyncView.ts")>("../pluginKeySyncView.ts");
import type { PluginKeySyncStatus } from "../desktopApi.ts";

const noop = () => undefined;

function status(patch: Partial<PluginKeySyncStatus> = {}): PluginKeySyncStatus {
  return {
    encryptionAvailable: true,
    paired: false,
    needsPairing: false,
    mismatch: false,
    decryptFailed: false,
    message: null,
    keyVersion: null,
    fingerprint: null,
    ...patch,
  };
}

function render(patch: {
  status?: PluginKeySyncStatus | null;
  recoveryOpen?: boolean;
  qr?: string | null;
  recovery?: string | null;
  copied?: "idle" | "copied" | "failed";
  resetConfirm?: boolean;
  error?: string | null;
} = {}): string {
  const current = patch.status === undefined ? status() : patch.status;
  return renderToStaticMarkup(
    createElement(PluginKeySyncSection, {
      view: pluginKeySyncView(current, patch.recoveryOpen ?? false),
      qr: patch.qr ?? null,
      recovery: patch.recovery ?? null,
      entry: "",
      error: patch.error ?? null,
      copied: patch.copied ?? "idle",
      resetConfirm: patch.resetConfirm ?? false,
      recoveryOpen: patch.recoveryOpen ?? false,
      busy: false,
      onEnable: noop,
      onPair: noop,
      onCloseQr: noop,
      onShowRecovery: noop,
      onHideRecovery: noop,
      onCopyRecovery: noop,
      onToggleRecovery: noop,
      onEntryChange: noop,
      onEnterRecovery: noop,
      onAskReset: noop,
      onCancelReset: noop,
      onReset: noop,
    }),
  );
}

test("off state shows the enable CTA and hides paired actions and Copy", () => {
  const html = render();
  assert.match(html, /Sync plugin keys/);
  assert.match(html, /Only those devices can read them/);
  assert.match(html, />Turn on</);
  assert.match(html, /Already on another device/);
  assert.doesNotMatch(html, /Pair iPhone/);
  assert.doesNotMatch(html, /Recovery key/);
  assert.doesNotMatch(html, />Copy</);
  assert.doesNotMatch(html, />Reset</);
  assert.doesNotMatch(html, /aria-label="Recovery key"/);
  assert.doesNotMatch(html, /placeholder="Z8L1-/);
});

test("recovery disclosure open shows the recovery field", () => {
  const html = render({ recoveryOpen: true });
  assert.match(html, /Enter recovery key/);
  assert.match(html, /Z8L1-/);
});

test("paired state shows Pair iPhone and hides Copy until the recovery key is visible", () => {
  const html = render({
    status: status({ paired: true, keyVersion: 1, fingerprint: "aabbccddeeff0011" }),
  });
  assert.match(html, />On</);
  assert.match(html, /Only your devices can read them/);
  assert.match(html, /Pair iPhone/);
  assert.match(html, /Recovery key/);
  assert.match(html, />Reset</);
  assert.match(html, /Pair iPhone shows a QR code/);
  assert.doesNotMatch(html, /aabbccdd/);
  assert.doesNotMatch(html, />Copy</);
  assert.doesNotMatch(html, />Turn on</);
});

test("visible recovery key shows the monospace code and an inline Copy button", () => {
  const html = render({
    status: status({ paired: true, keyVersion: 1, fingerprint: "aabbccddeeff0011" }),
    recovery: "Z8L1-TEST-KEY",
  });
  assert.match(html, /Z8L1-TEST-KEY/);
  assert.match(html, /plugin-key-recovery-code/);
  assert.match(html, />Copy</);
  assert.match(html, /Hide recovery key/);
  assert.match(html, /aabbccdd/);
});

test("copied feedback replaces the Copy label", () => {
  const html = render({
    status: status({ paired: true, keyVersion: 1, fingerprint: "aabbccddeeff0011" }),
    recovery: "Z8L1-TEST-KEY",
    copied: "copied",
  });
  assert.match(html, /Copied/);
});

test("QR panel includes the code and a close button", () => {
  const html = render({
    status: status({ paired: true, keyVersion: 1, fingerprint: "aabbccddeeff0011" }),
    qr: "z8l-plugin-sync:v1:payload",
  });
  assert.match(html, /Plugin key pairing QR code/);
  assert.match(html, /Close/);
});

test("reset asks for inline confirmation", () => {
  const html = render({
    status: status({ paired: true, keyVersion: 1, fingerprint: "aabbccddeeff0011" }),
    resetConfirm: true,
  });
  assert.match(html, /Other devices must pair again/);
  assert.match(html, /Cancel/);
  assert.match(html, /Confirm reset sync key/);
});

test("mismatch shows the recovery banner and form", () => {
  const html = render({
    status: status({
      paired: true,
      mismatch: true,
      fingerprint: "aabbccddeeff0011",
      message: "This device has a different sync key.",
    }),
  });
  assert.match(html, /This device has a different sync key/);
  assert.match(html, /Enter recovery key/);
});
