import assert from "node:assert/strict";
import test from "node:test";
import type { PluginKeySyncStatus } from "./desktopApi.ts";
import {
  PLUGIN_KEY_SYNC_OFF_NOTE,
  PLUGIN_KEY_SYNC_ON_NOTE,
  pluginKeySyncView,
  shortPluginKeyFingerprint,
} from "./pluginKeySyncView.ts";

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

test("loading state hides every action", () => {
  const view = pluginKeySyncView(null, false);
  assert.equal(view.loading, true);
  assert.equal(view.showEnable, false);
  assert.equal(view.showPairedActions, false);
  assert.equal(view.showRecoveryForm, false);
  assert.equal(view.showRecoveryDisclosure, false);
});

test("off state shows enable and a tucked recovery disclosure", () => {
  const view = pluginKeySyncView(status(), false);
  assert.equal(view.badge, "Off");
  assert.equal(view.badgeTone, "off");
  assert.equal(view.note, PLUGIN_KEY_SYNC_OFF_NOTE);
  assert.equal(view.showEnable, true);
  assert.equal(view.showRecoveryDisclosure, true);
  assert.equal(view.showRecoveryForm, false);
  assert.equal(view.showPairedActions, false);
  assert.equal(view.banner, null);
});

test("opening the recovery disclosure reveals the recovery form", () => {
  const view = pluginKeySyncView(status(), true);
  assert.equal(view.showEnable, true);
  assert.equal(view.showRecoveryDisclosure, true);
  assert.equal(view.showRecoveryForm, true);
});

test("needsPairing shows the recovery form without dumping paired actions", () => {
  const view = pluginKeySyncView(
    status({ needsPairing: true, message: "Pair this device to sync plugin keys." }),
    false,
  );
  assert.equal(view.badge, "Not set up");
  assert.equal(view.badgeTone, "partial");
  assert.equal(view.showEnable, false);
  assert.equal(view.showRecoveryDisclosure, false);
  assert.equal(view.showRecoveryForm, true);
  assert.equal(view.showPairedActions, false);
  assert.equal(view.banner?.message, "Pair this device to sync plugin keys.");
  assert.equal(view.banner?.showRecovery, true);
});

test("paired state shows active badge, fingerprint, and paired actions", () => {
  const view = pluginKeySyncView(
    status({ paired: true, keyVersion: 1, fingerprint: "aabbccddeeff0011" }),
    false,
  );
  assert.equal(view.badge, "Encrypted sync active");
  assert.equal(view.badgeTone, "connected");
  assert.equal(view.note, PLUGIN_KEY_SYNC_ON_NOTE);
  assert.equal(view.fingerprint, "aabbccdd");
  assert.equal(view.showEnable, false);
  assert.equal(view.showRecoveryDisclosure, false);
  assert.equal(view.showRecoveryForm, false);
  assert.equal(view.showPairedActions, true);
});

test("mismatch shows a danger banner and the recovery form with replace", () => {
  const view = pluginKeySyncView(
    status({
      paired: true,
      mismatch: true,
      fingerprint: "1122334455667788",
      message: "This device has a different sync key.",
    }),
    false,
  );
  assert.equal(view.badge, "Key mismatch");
  assert.equal(view.badgeTone, "error");
  assert.equal(view.recoveryReplace, true);
  assert.equal(view.showRecoveryForm, true);
  assert.equal(view.showPairedActions, true);
  assert.equal(view.banner?.tone, "danger");
  assert.equal(view.banner?.showRecovery, true);
});

test("decrypt failure shows a warning banner and recovery", () => {
  const view = pluginKeySyncView(
    status({
      paired: true,
      decryptFailed: true,
      fingerprint: "1122334455667788",
      message: "A synced plugin key could not be read.",
    }),
    false,
  );
  assert.equal(view.badge, "Could not read");
  assert.equal(view.badgeTone, "warn");
  assert.equal(view.showRecoveryForm, true);
  assert.equal(view.banner?.tone, "warn");
  assert.equal(view.banner?.showRecovery, true);
});

test("unavailable encryption hides enable and shows a danger banner", () => {
  const view = pluginKeySyncView(
    status({
      encryptionAvailable: false,
      message: "This Mac cannot store a sync key.",
    }),
    false,
  );
  assert.equal(view.badge, "Unavailable");
  assert.equal(view.showEnable, false);
  assert.equal(view.showRecoveryForm, false);
  assert.equal(view.showPairedActions, false);
  assert.equal(view.banner?.tone, "danger");
  assert.equal(view.banner?.message, "This Mac cannot store a sync key.");
});

test("short fingerprint keeps the first eight hex characters", () => {
  assert.equal(shortPluginKeyFingerprint("aabbccddeeff0011"), "aabbccdd");
  assert.equal(shortPluginKeyFingerprint(null), null);
});
