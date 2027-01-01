import assert from "node:assert/strict";
import test from "node:test";
import { UI_SETTING_KEYS } from "./uiSettingsMirror.ts";
import {
  DEVICE_LOCAL_MAC_KEYS,
  canonicalPluginToMac,
  canonicalToMac,
  defaultForKey,
  isSyncedMacKey,
  isUnsetMacValue,
  lastWriteWins,
  macPluginSecret,
  macPluginsToCanonical,
  macToCanonical,
  mergeListValues,
  mergeSchedulePresets,
  type CanonicalRow,
  type LocalSnapshot,
  type PluginConfigRow,
} from "./settingsSyncMap.ts";

const EMAIL = "ryan@spotparking.com";
const ctx = { accountEmail: EMAIL };

function roundTrip(snapshot: LocalSnapshot, settingKey: string, scope = "global") {
  const rows = macToCanonical(snapshot, ctx);
  const row = rows.find((item) => item.setting_key === settingKey && item.scope === scope);
  assert.ok(row, `missing canonical ${scope}|${settingKey}`);
  const applied = canonicalToMac(row, {}, ctx);
  return { row, applied };
}

test("row 1 signatures.library maps the Mac library both ways", () => {
  const library = {
    version: 2,
    signatures: [{ id: "sig-1", name: "Work", blocks: [{ id: "b1", type: "text", value: "Ryan" }], font: "sans", fontSize: 14, textColor: "#111", accentHex: "#3D7A59" }],
    byAccount: { [EMAIL]: { newMessages: "sig-1", replies: "sig-1" } },
    fallback: { newMessages: "sig-1", replies: null },
    aboveQuote: true,
  };
  const { row, applied } = roundTrip({ "z8l-signatures": JSON.stringify(library) }, "signatures.library");
  assert.deepEqual(row.value, library);
  assert.equal(applied.writes[0].key, "z8l-signatures");
  assert.deepEqual(JSON.parse(applied.writes[0].value ?? ""), library);
});

test("row 2 snippets.list maps html and keeps an empty Mac name", () => {
  const { row, applied } = roundTrip({ "z8l-slash-snippets": JSON.stringify([{ id: "sn-1", trigger: "pricing", html: "<b>Hi</b>" }]) }, "snippets.list");
  assert.deepEqual(row.value, [{ id: "sn-1", trigger: "pricing", name: "", html: "<b>Hi</b>" }]);
  assert.deepEqual(JSON.parse(applied.writes[0].value ?? ""), [{ id: "sn-1", trigger: "pricing", html: "<b>Hi</b>" }]);
  const fromCloud = canonicalToMac({ scope: "global", setting_key: "snippets.list", value: [{ id: "sn-1", trigger: "pricing", name: "Pricing", html: "Hello" }] }, {}, ctx);
  assert.deepEqual(JSON.parse(fromCloud.writes[0].value ?? ""), [{ id: "sn-1", trigger: "pricing", html: "Hello" }]);
});

test("row 3 muted.senders lower-cases addresses and stores one list row", () => {
  const { row, applied } = roundTrip({ "z8l.mutedSenders": JSON.stringify(["Ann@Example.COM"]) }, "muted.senders");
  assert.equal(row.setting_key, "muted.senders");
  assert.deepEqual((row.value as { items: { id: string }[] }).items.map((item) => item.id), ["ann@example.com"]);
  assert.deepEqual(JSON.parse(applied.writes[0].value ?? ""), ["ann@example.com"]);
});

test("row 4 muted.threads uses the Gmail thread id list", () => {
  const { row, applied } = roundTrip({ "z8l.mutedThreadIDs": JSON.stringify(["thread-1"]) }, "muted.threads");
  assert.deepEqual((row.value as { items: { id: string }[] }).items.map(( item ) => item.id), ["thread-1"]);
  assert.deepEqual(JSON.parse(applied.writes[0].value ?? ""), ["thread-1"]);
});

test("row 5 VIPs are deferred and have no Mac mapping", () => {
  const rows = macToCanonical({}, ctx);
  assert.equal(rows.some((row) => row.setting_key.includes("vip")), false);
});

test("row 6 team.members keeps iOS names in the cloud value", () => {
  const rows = macToCanonical({ "z8l.teamEmails": JSON.stringify(["Alex@SpotParking.com"]) }, { ...ctx, teamNames: { "alex@spotparking.com": "Alex" } });
  const row = rows.find((item) => item.setting_key === "team.members");
  assert.deepEqual(row?.value, [{ email: "alex@spotparking.com", name: "Alex" }]);
  const applied = canonicalToMac({ scope: "global", setting_key: "team.members", value: [{ email: "alex@spotparking.com", name: "Alex" }] }, {}, ctx);
  assert.deepEqual(JSON.parse(applied.writes[0].value ?? ""), ["alex@spotparking.com"]);
});

test("row 7 search.saved syncs the Mac list", () => {
  const saved = [{ id: "saved-1", name: "Invoices", query: "invoice" }];
  const { row, applied } = roundTrip({ "z8l.savedSearches": JSON.stringify(saved) }, "search.saved");
  assert.deepEqual(row.value, saved);
  assert.deepEqual(JSON.parse(applied.writes[0].value ?? ""), saved);
});

test("row 8 schedule.presets keeps Mac custom presets and merges the iOS default", () => {
  const custom = [{ id: "p1", label: "Tonight", kind: "timeOfDay", hour: 20, minute: 0 }];
  const rows = macToCanonical({ "z8l.schedulePresets": JSON.stringify(custom) }, { ...ctx, held: { "schedule.presets": { custom: [], default: "tonight" } } });
  const row = rows.find((item) => item.setting_key === "schedule.presets");
  assert.deepEqual((row?.value as { custom: unknown[]; default: string }).custom, custom);
  assert.equal((row?.value as { default: string }).default, "tonight");
  const applied = canonicalToMac({ scope: "global", setting_key: "schedule.presets", value: { custom, default: "monday8" } }, { "z8l.schedulePresets": "[]" }, ctx);
  assert.deepEqual(JSON.parse(applied.writes[0].value ?? ""), custom);
  assert.equal((applied.held as { default: string }).default, "monday8");
});

test("row 9 behavior keys map Mac values and hold iOS-only keys", () => {
  const snapshot = {
    "z8l.mentionDropCc": "0",
    "z8l.threadQuoteStyle": "peek",
    "z8l.modifiedSend": "archive",
    "z8l.otpAutoArchive": "0",
    "z8l.waitingEnabled": "1",
  };
  const rows = macToCanonical(snapshot, ctx);
  assert.equal(rows.find((row) => row.setting_key === "behavior.mention_drop_cc")?.value, false);
  assert.equal(rows.find((row) => row.setting_key === "behavior.quoted_text")?.value, "peek");
  assert.equal(rows.find((row) => row.setting_key === "behavior.modified_send")?.value, "archive");
  assert.equal(rows.find((row) => row.setting_key === "behavior.otp_auto_archive")?.value, false);
  assert.equal(rows.find((row) => row.setting_key === "behavior.waiting_enabled")?.value, true);
  assert.equal(canonicalToMac({ scope: "global", setting_key: "behavior.mention_drop_cc", value: false }, {}, ctx).writes[0].value, "0");
  assert.equal(canonicalToMac({ scope: "global", setting_key: "behavior.quoted_text", value: "none" }, {}, ctx).writes[0].value, "none");
  assert.equal(canonicalToMac({ scope: "global", setting_key: "behavior.modified_send", value: "archive" }, {}, ctx).writes[0].value, "archive");
  assert.equal(canonicalToMac({ scope: "global", setting_key: "behavior.otp_auto_archive", value: false }, {}, ctx).writes[0].value, "0");
  assert.equal(canonicalToMac({ scope: "global", setting_key: "behavior.waiting_enabled", value: true }, {}, ctx).writes[0].value, "1");
  assert.deepEqual(canonicalToMac({ scope: "global", setting_key: "behavior.default_reply_mode", value: "replyAll" }, {}, ctx), { writes: [], held: "replyAll" });
  assert.deepEqual(canonicalToMac({ scope: "global", setting_key: "behavior.auto_quote_original", value: false }, {}, ctx), { writes: [], held: false });
});

test("row 10 compose.default_from uses account scope and a lower-case email", () => {
  const { row, applied } = roundTrip({ "z8l.sendAsFrom": "Ryan@SpotParking.com" }, "compose.default_from", `account:${EMAIL}`);
  assert.equal(row.value, "ryan@spotparking.com");
  assert.equal(applied.writes[0].value, "ryan@spotparking.com");
  const skipped = macToCanonical({ "z8l.sendAsFrom": "spot" }, ctx);
  assert.equal(skipped.some((item) => item.setting_key === "compose.default_from"), false);
});

test("row 11 display keys keep the rest of the Mac threadList object", () => {
  const threadList = { avatars: false, preview: 2, unread: "dot" };
  const snapshot = {
    "z8l.threadDensity": "comfortable",
    "z8l.threadList": JSON.stringify(threadList),
    "z8l.messagePreviewLength": "large",
    "z8l.avatarMarkFill": "0",
  };
  const rows = macToCanonical(snapshot, ctx);
  assert.equal(rows.find((row) => row.setting_key === "display.density")?.value, "comfortable");
  assert.equal(rows.find((row) => row.setting_key === "display.avatars")?.value, false);
  assert.equal(rows.find((row) => row.setting_key === "display.preview_length")?.value, "large");
  assert.equal(rows.find((row) => row.setting_key === "display.avatar_fill")?.value, false);
  const applied = canonicalToMac({ scope: "global", setting_key: "display.avatars", value: true }, snapshot, ctx);
  assert.deepEqual(JSON.parse(applied.writes[0].value ?? ""), { ...threadList, avatars: true });
  assert.equal(canonicalToMac({ scope: "global", setting_key: "display.density", value: "comfortable" }, {}, ctx).writes[0].value, "comfortable");
  assert.equal(canonicalToMac({ scope: "global", setting_key: "display.preview_length", value: "small" }, {}, ctx).writes[0].value, "small");
  assert.equal(canonicalToMac({ scope: "global", setting_key: "display.avatar_fill", value: true }, {}, ctx).writes[0].value, "1");
});

test("row 12 sidebar keys stay Mac-shaped; home.views is held", () => {
  const snapshot = {
    "z8l.sidebarLabelOrder": JSON.stringify(["Label_1"]),
    "z8l.sidebarMailboxOrder": JSON.stringify(["inbox"]),
    "z8l.sidebarSectionOrder": JSON.stringify(["labels", "external", "spaces"]),
    "z8l.sidebarItems": JSON.stringify({ inbox: true }),
    "z8l.foldHiddenCategories": "1",
  };
  const rows = macToCanonical(snapshot, ctx);
  assert.deepEqual(rows.find((row) => row.setting_key === "sidebar.label_order")?.value, ["Label_1"]);
  assert.deepEqual(rows.find((row) => row.setting_key === "sidebar.mailbox_order")?.value, ["inbox"]);
  assert.deepEqual(rows.find((row) => row.setting_key === "sidebar.section_order")?.value, ["labels", "external", "spaces"]);
  assert.deepEqual(
    canonicalToMac({ scope: "global", setting_key: "sidebar.section_order", value: ["spaces", "labels", "external"] }, {}, ctx).writes,
    [{ key: "z8l.sidebarSectionOrder", value: JSON.stringify(["spaces", "labels", "external"]) }],
  );
  assert.deepEqual(rows.find((row) => row.setting_key === "sidebar.items")?.value, { inbox: true });
  assert.equal(rows.find((row) => row.setting_key === "home.labels_on_home")?.value, true);
  assert.equal(canonicalToMac({ scope: "global", setting_key: "home.labels_on_home", value: false }, {}, ctx).writes[0].value, "0");
  assert.deepEqual(canonicalToMac({ scope: "global", setting_key: "home.views", value: [{ id: "inbox", on: true }] }, {}, ctx).held, [{ id: "inbox", on: true }]);
});

test("row 13 appearance uses the Mac theme mode and color object", () => {
  const color = { presetId: "night-desk", windowGradient: true, custom: { light: { navigation: "#fff" }, dark: { navigation: "#000" } } };
  const { row, applied } = roundTrip({ "z8l-theme": "system", "z8l-color-theme": JSON.stringify(color) }, "appearance.theme_mode");
  assert.equal(row.value, "system");
  assert.equal(applied.writes[0].value, "system");
  const colorRow = macToCanonical({ "z8l-color-theme": JSON.stringify(color) }, ctx).find((item) => item.setting_key === "appearance.color_theme");
  assert.deepEqual(colorRow?.value, color);
  assert.deepEqual(JSON.parse(canonicalToMac(colorRow as CanonicalRow, {}, ctx).writes[0].value ?? ""), color);
});

test("row 14 review syncs groups and settings, never sends or composer", () => {
  const review = {
    groups: [{ id: "g1", accountId: EMAIL, name: "Team", memberEmails: ["a@b.c"], isDefault: true }],
    settings: [{ accountId: EMAIL, defaultDelay: 15, notifyOnVotes: true, quietHours: { enabled: false, days: [1], start: "08:00", end: "18:00" }, timeZone: "UTC", suggestReview: false }],
    sends: [{ id: "secret-send" }],
    composer: { draft: { enabled: true } },
  };
  const rows = macToCanonical({ "z8l.reviewWindow": JSON.stringify(review) }, ctx);
  assert.deepEqual(rows.find((row) => row.setting_key === "review.groups")?.value, review.groups);
  assert.deepEqual(rows.find((row) => row.setting_key === "review.settings")?.value, review.settings[0]);
  assert.equal(JSON.stringify(rows).includes("secret-send"), false);
  const applied = canonicalToMac({ scope: "global", setting_key: "review.groups", value: review.groups }, { "z8l.reviewWindow": JSON.stringify(review) }, ctx);
  const next = JSON.parse(applied.writes[0].value ?? "") as typeof review;
  assert.deepEqual(next.sends, review.sends);
  assert.deepEqual(next.composer, review.composer);
});

test("row 15 ai.apple_intelligence stores the Mac object", () => {
  const prefs = { enabled: false, draftedReplies: true, replySuggestions: false, summaries: true, dictation: true };
  const { row, applied } = roundTrip({ "z8l.appleIntelligence": JSON.stringify(prefs) }, "ai.apple_intelligence");
  assert.deepEqual(row.value, prefs);
  assert.deepEqual(JSON.parse(applied.writes[0].value ?? ""), prefs);
});

test("extra Mac-only keys sync pinned reactions, locked names, and the Drive folder", () => {
  const snapshot = {
    "z8l.pinnedReactions": JSON.stringify(["👍"]),
    "z8l-locked-names": JSON.stringify({ "a@b.c": "Ann" }),
    "z8l.driveFolder": JSON.stringify({ id: "folder-1", name: "Mail" }),
  };
  const rows = macToCanonical(snapshot, ctx);
  assert.deepEqual(rows.find((row) => row.setting_key === "reactions.pinned")?.value, ["👍"]);
  assert.deepEqual(rows.find((row) => row.setting_key === "contacts.locked_names")?.value, { "a@b.c": "Ann" });
  assert.deepEqual(rows.find((row) => row.setting_key === "drive.folder")?.value, { id: "folder-1", name: "Mail" });
  assert.deepEqual(JSON.parse(canonicalToMac({ scope: "global", setting_key: "reactions.pinned", value: ["👍"] }, {}, ctx).writes[0].value ?? ""), ["👍"]);
  assert.deepEqual(JSON.parse(canonicalToMac({ scope: "global", setting_key: "contacts.locked_names", value: { "a@b.c": "Ann" } }, {}, ctx).writes[0].value ?? ""), { "a@b.c": "Ann" });
  assert.deepEqual(JSON.parse(canonicalToMac({ scope: "global", setting_key: "drive.folder", value: { id: "folder-1", name: "Mail" } }, {}, ctx).writes[0].value ?? ""), { id: "folder-1", name: "Mail" });
});

test("session caches stay off sync", () => {
  for (const key of DEVICE_LOCAL_MAC_KEYS) assert.equal(isSyncedMacKey(key), false, key);
});

test("every mirrored preference syncs", () => {
  const legacy = new Set(["z8l.unreadShowDot", "z8l.unreadShowBackground", "z8l.unreadBold", "z8l-signature"]);
  for (const key of UI_SETTING_KEYS) {
    if (legacy.has(key)) continue;
    assert.equal(isSyncedMacKey(key), true, key);
  }
  assert.equal(isSyncedMacKey("z8l-shortcuts.v2"), true);
  assert.equal(isSyncedMacKey("z8l.appIcon"), true);
});

test("every remaining preference maps to a cloud key", () => {
  const snapshot = {
    "z8l.unreadAccent": "purple",
    "z8l.threadWidth": "wide",
    "z8l.glassOpacity": "64",
    "z8l-shortcuts.v2": JSON.stringify({ version: 1, bindings: { archive: { key: "e" } }, labels: {} }),
    "z8l-editor-settings": JSON.stringify({ showBold: false, showUnderline: true, showItalic: true, showStrikethrough: true, showSize: true, defaultSize: "p" }),
  };
  const rows = macToCanonical(snapshot, ctx);
  assert.equal(rows.find((row) => row.setting_key === "mac.unread_accent")?.value, "purple");
  assert.equal(rows.find((row) => row.setting_key === "mac.thread_width")?.value, "wide");
  assert.equal(rows.find((row) => row.setting_key === "mac.glass_opacity")?.value, 64);
  assert.equal(canonicalToMac({ scope: "global", setting_key: "mac.unread_accent", value: "purple" }, {}, ctx).writes[0].value, "purple");
  assert.equal(canonicalToMac({ scope: "global", setting_key: "mac.glass_opacity", value: 64 }, {}, ctx).writes[0].value, "64");
  assert.equal(isSyncedMacKey("z8l.unreadAccent"), true);
  assert.equal(isSyncedMacKey("z8l-shortcuts.v2"), true);
  assert.equal(isSyncedMacKey("z8l.desktopNotificationsEnabled"), true);
});

test("plugin mapping covers every plugin both directions", () => {
  const snapshot: LocalSnapshot = {
    "z8l.integrations": JSON.stringify({ grokBot: { enabled: true, postUrl: "https://grok.example/hook", key: "" }, muse: { enabled: true, watchUrl: "https://muse/watch", jobsUrl: "https://muse/jobs", ackUrl: "https://muse/ack", key: "" } }),
    "z8l-hubspot": JSON.stringify({ bccAddress: "bcc@hubspot.com", trackingEnabled: false, historyEnabled: true, portalId: "1234567", uiDomain: "https://app-eu1.hubspot.com/contacts/1234567" }),
    "z8l-linear": JSON.stringify({ defaultTeamId: "team-1" }),
    "z8l.gohighlevelLogOnSend": "1",
    "z8l.gohighlevelHistoryEnabled": "1",
  };
  const rows = macPluginsToCanonical(snapshot, {
    enabled: { grok: true, muse: true, hubspot: true, slack: true, linear: true, ticktick: true, gohighlevel: true },
    slackWorkspace: "Spot",
    slackUser: "Ryan",
    ghlLocationId: "loc-1",
  });
  const byId = Object.fromEntries(rows.map((row) => [row.plugin_id, row])) as Record<string, PluginConfigRow>;
  assert.deepEqual(byId.grok.settings.bots, [{ id: "default", name: "Grok", postUrl: "https://grok.example/hook" }]);
  assert.equal(byId.muse.settings.watchUrl, "https://muse/watch");
  assert.equal(byId.hubspot.settings.bccAddress, "bcc@hubspot.com");
  assert.equal(byId.hubspot.settings.trackingEnabled, false);
  // BCC tracking off, CRM history/search on: the toggles are independent.
  assert.equal(byId.hubspot.settings.historyEnabled, true);
  // Link overrides sync (not secrets), normalized on the way out.
  assert.equal(byId.hubspot.settings.portalId, "1234567");
  assert.equal(byId.hubspot.settings.uiDomain, "app-eu1.hubspot.com");
  assert.equal(byId.slack.settings.workspace, "Spot");
  assert.equal(byId.linear.settings.defaultTeamId, "team-1");
  assert.equal(byId.ticktick.settings.send, true);
  assert.equal(byId.gohighlevel.settings.locationId, "loc-1");
  assert.equal(byId.gohighlevel.settings.logOnSend, true);
  assert.equal(byId.gohighlevel.settings.historyEnabled, true);

  const grokBack = canonicalPluginToMac(byId.grok, snapshot);
  assert.equal(JSON.parse(grokBack[0].value ?? "").grokBot.postUrl, "https://grok.example/hook");
  assert.equal(JSON.parse(grokBack[0].value ?? "").grokBot.key, "");
  const museBack = canonicalPluginToMac(byId.muse, snapshot);
  assert.equal(JSON.parse(museBack[0].value ?? "").muse.jobsUrl, "https://muse/jobs");
  assert.equal(JSON.parse(canonicalPluginToMac(byId.hubspot, snapshot)[0].value ?? "").bccAddress, "bcc@hubspot.com");
  const hubspotBack = JSON.parse(canonicalPluginToMac(byId.hubspot, snapshot)[0].value ?? "");
  assert.equal(hubspotBack.trackingEnabled, false);
  assert.equal(hubspotBack.historyEnabled, true);
  assert.equal(hubspotBack.portalId, "1234567");
  assert.equal(hubspotBack.uiDomain, "app-eu1.hubspot.com");
  // A row from an older client without historyEnabled keeps the local toggle.
  const legacyRow = { ...byId.hubspot, settings: { bccAddress: "bcc@hubspot.com", trackingEnabled: true } };
  const legacyBack = JSON.parse(canonicalPluginToMac(legacyRow, snapshot)[0].value ?? "");
  assert.equal(legacyBack.trackingEnabled, true);
  assert.equal(legacyBack.historyEnabled, true);
  assert.equal(JSON.parse(canonicalPluginToMac(byId.linear, snapshot)[0].value ?? "").defaultTeamId, "team-1");
  assert.equal(canonicalPluginToMac(byId.gohighlevel, snapshot)[0].value, "1");
  assert.deepEqual(canonicalPluginToMac(byId.gohighlevel, snapshot)[1], {
    key: "z8l.gohighlevelHistoryEnabled",
    value: "1",
  });
  // Legacy GHL row without historyEnabled must not turn history off.
  const legacyGhl = { ...byId.gohighlevel, settings: { logOnSend: true } };
  assert.equal(canonicalPluginToMac(legacyGhl, snapshot).length, 1);
  assert.deepEqual(canonicalPluginToMac(byId.slack, snapshot), []);
  assert.deepEqual(canonicalPluginToMac(byId.ticktick, snapshot), []);
});

test("plugin secrets use the canonical string and never a hint", () => {
  assert.deepEqual(macPluginSecret("grok", "", "bot-key"), { plugin_id: "grok", secret_name: "default", secret: "bot-key" });
  assert.deepEqual(macPluginSecret("muse", "", "muse-key"), { plugin_id: "muse", secret_name: "", secret: "muse-key" });
  assert.deepEqual(macPluginSecret("hubspot", "", "hub-token"), { plugin_id: "hubspot", secret_name: "", secret: "hub-token" });
  const slack = JSON.stringify({ accessToken: "xoxp", userId: "U1", teamId: "T1", teamName: "Spot", userName: "Ryan" });
  assert.equal(macPluginSecret("slack", "", slack)?.secret, slack);
  const linear = JSON.stringify({ accessToken: "lin", userId: "1", userName: "Ryan", organizationName: "Spot" });
  assert.equal(macPluginSecret("linear", "", linear)?.secret, linear);
  assert.equal(macPluginSecret("ticktick", "", "tt")?.secret, "tt");
  assert.equal(
    macPluginSecret("gohighlevel", "", JSON.stringify({ token: "ghl-token", locationId: "loc-1" }))?.secret,
    JSON.stringify({ token: "ghl-token", locationId: "loc-1" }),
  );
});

test("tracked HubSpot and GoHighLevel pins sync as lists with tombstones", () => {
  const hubspot = {
    items: [{ key: "deal:3", kind: "deal", id: "3", title: "Q3 offsite", subtitle: "Negotiation", trackedAt: 5000, lastActivityAt: 2000, emailCount: 2, latestSubject: "Newer", refreshedAt: 5000 }],
    removed: [],
  };
  const ghl = {
    items: [{ id: "c1", name: "Sam Lee", email: "sam@example.com", companyName: "Acme", tags: ["vip"], trackedAt: 6000 }],
    removed: [],
  };
  const { row, applied } = roundTrip({ "z8l-hubspot-tracked": JSON.stringify(hubspot) }, "hubspot.tracked");
  assert.equal((row.value as { items: { id: string; title: string }[] }).items[0]?.id, "deal:3");
  assert.equal((row.value as { items: { title: string }[] }).items[0]?.title, "Q3 offsite");
  const written = JSON.parse(applied.writes[0].value ?? "") as { items: { id: string; recordId?: string }[] };
  assert.equal(written.items[0]?.id, "deal:3");
  const ghlTrip = roundTrip({ "z8l.gohighlevelTrackedContacts": JSON.stringify([{ id: "c1", name: "Sam Lee", email: "sam@example.com", companyName: "Acme", tags: ["vip"] }]) }, "gohighlevel.tracked");
  assert.equal((ghlTrip.row.value as { items: { id: string }[] }).items[0]?.id, "c1");
  assert.equal(isSyncedMacKey("z8l-hubspot-tracked"), true);
  assert.equal(isSyncedMacKey("z8l.gohighlevelTrackedContacts"), true);
  const untracked = mergeListValues(
    { items: [{ id: "deal:3", addedAt: "2027-01-01T21:00:00.000Z", title: "Q3 offsite" }], removed: [] },
    { items: [], removed: [{ id: "deal:3", at: "2027-01-01T22:00:00.000Z" }] },
  );
  assert.equal(untracked.items.length, 0);
  void ghl;
});

test("plugin config mapping never includes a secret field", () => {
  const rows = macPluginsToCanonical({
    "z8l.integrations": JSON.stringify({ grokBot: { enabled: true, postUrl: "https://grok.example/hook", key: "should-not-sync" }, muse: { enabled: false, watchUrl: "", jobsUrl: "", ackUrl: "", key: "muse-secret" } }),
  });
  const blob = JSON.stringify(rows);
  assert.equal(blob.includes("should-not-sync"), false);
  assert.equal(blob.includes("muse-secret"), false);
  assert.equal(blob.includes("\"key\""), false);
});

test("conflict rule: clean local takes cloud; dirty local uses updated_at then device id", () => {
  assert.equal(lastWriteWins({ updatedAt: "2026-12-22T10:00:00Z", device: "mac-a", dirty: false }, { updated_at: "2026-12-22T09:00:00Z", updated_by_device: "ios" }), "cloud");
  assert.equal(lastWriteWins({ updatedAt: "2026-12-22T11:00:00Z", device: "mac-a", dirty: true }, { updated_at: "2026-12-22T10:00:00Z", updated_by_device: "ios" }), "local");
  assert.equal(lastWriteWins({ updatedAt: "2026-12-22T10:00:00Z", device: "mac-a", dirty: true }, { updated_at: "2026-12-22T11:00:00Z", updated_by_device: "ios" }), "cloud");
  assert.equal(lastWriteWins({ updatedAt: "2026-12-22T10:00:00Z", device: "mac-b", dirty: true }, { updated_at: "2026-12-22T10:00:00Z", updated_by_device: "mac-a" }), "local");
  assert.equal(lastWriteWins({ updatedAt: "2026-12-22T10:00:00Z", device: "mac-a", dirty: true }, { updated_at: "2026-12-22T10:00:00Z", updated_by_device: "mac-b" }), "cloud");
});

test("list merge unions items and lets a newer removal win", () => {
  const merged = mergeListValues(
    { items: [{ id: "x@example.com", mutedAt: "2026-12-22T10:00:00Z" }], removed: [] },
    { items: [{ id: "y@example.com", mutedAt: "2026-12-22T10:01:00Z" }], removed: [] },
  );
  assert.deepEqual(merged.items.map((item) => item.id).sort(), ["x@example.com", "y@example.com"]);
  const removed = mergeListValues(
    { items: [{ id: "x@example.com", mutedAt: "2026-12-22T10:00:00Z" }], removed: [] },
    { items: [], removed: [{ id: "x@example.com", at: "2026-12-22T11:00:00Z" }] },
  );
  assert.deepEqual(removed.items, []);
  const readd = mergeListValues(
    { items: [{ id: "x@example.com", mutedAt: "2026-12-22T12:00:00Z" }], removed: [] },
    { items: [], removed: [{ id: "x@example.com", at: "2026-12-22T11:00:00Z" }] },
  );
  assert.equal(readd.items[0]?.id, "x@example.com");
});

test("sample-data guard treats an untouched empty Mac list as unset", () => {
  assert.equal(isUnsetMacValue("snippets.list", [], false), true);
  assert.equal(isUnsetMacValue("snippets.list", [], true), false);
  assert.equal(isUnsetMacValue("muted.senders", { items: [], removed: [] }, false), true);
  assert.equal(isUnsetMacValue("display.density", defaultForKey("display.density"), false), true);
  assert.equal(isUnsetMacValue("display.density", "comfortable", false), false);
});

test("deleted rows apply the Mac default", () => {
  const applied = canonicalToMac({ scope: "global", setting_key: "display.density", value: "comfortable", deleted: true }, {}, ctx);
  assert.equal(applied.writes[0].value, "compact");
});

test("schedule merge keeps custom from Mac and default from iOS", () => {
  const merged = mergeSchedulePresets({ custom: [{ id: "p1" }] }, { custom: [], default: "tomorrow8" });
  assert.deepEqual(merged.custom, [{ id: "p1" }]);
  assert.equal(merged.default, "tomorrow8");
});

test("label order, hotkeys, and collapsed ids sync under the account scope", () => {
  const snapshot = {
    "z8l.sidebarLabelOrder": JSON.stringify(["Label_1"]),
    "z8l.labelHotkeys": JSON.stringify({ Label_1: { key: "c" } }),
    "z8l.collapsedLabelIds": JSON.stringify(["Label_2"]),
  };
  const rows = macToCanonical(snapshot, ctx);
  for (const key of ["sidebar.label_order", "mac.label_hotkeys", "mac.collapsed_label_ids"]) {
    assert.equal(rows.find((row) => row.setting_key === key)?.scope, `account:${EMAIL}`, key);
  }
  // Writes land in the account-scoped local key, including legacy global rows.
  const order = canonicalToMac(
    { scope: "global", setting_key: "sidebar.label_order", value: ["Label_1"] },
    {},
    ctx,
  );
  assert.equal(order.writes[0]!.key, `z8l.sidebarLabelOrder:${EMAIL}`);
  const hotkeys = canonicalToMac(
    { scope: `account:${EMAIL}`, setting_key: "mac.label_hotkeys", value: { Label_1: { key: "c" } } },
    {},
    ctx,
  );
  assert.equal(hotkeys.writes[0]!.key, `z8l.labelHotkeys:${EMAIL}`);
  assert.equal(isSyncedMacKey(`z8l.sidebarLabelOrder:${EMAIL}`), true);
  assert.equal(isSyncedMacKey("z8l.gmailLabels"), false);
});
