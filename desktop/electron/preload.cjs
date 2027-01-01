const { contextBridge, ipcRenderer, webUtils } = require("electron");

// Main passes the saved app icon choice as `--z8l-app-icon=<style>` (see
// electron/appIconChoice.ts APP_ICON_ARG_PREFIX) so Settings paints it on the
// first frame instead of flashing "System" until IPC answers.
const APP_ICON_ARG_PREFIX = "--z8l-app-icon=";
const APP_ICON_STYLES = ["system", "light", "dark", "clear"];

function initialAppIconFromArgv(argv) {
  if (!Array.isArray(argv)) return null;
  for (let i = argv.length - 1; i >= 0; i -= 1) {
    const arg = argv[i];
    if (typeof arg !== "string" || !arg.startsWith(APP_ICON_ARG_PREFIX)) continue;
    const value = arg.slice(APP_ICON_ARG_PREFIX.length);
    return APP_ICON_STYLES.includes(value) ? value : null;
  }
  return null;
}

// Local search (flag-gated in main). Main hands this window a MessagePort to the "z8l-search"
// utility process; ports can't cross contextBridge, so it stays here and only plain data crosses.
let localSearchPort = null;
const localSearchListeners = new Set();
function emitLocalSearch(data) {
  for (const listener of localSearchListeners) {
    try {
      listener(data);
    } catch {
      /* a broken listener must not stop the others */
    }
  }
}
function dropLocalSearchPort() {
  if (!localSearchPort) return;
  try {
    localSearchPort.close();
  } catch {
    /* already closed */
  }
  localSearchPort = null;
  emitLocalSearch({ type: "capabilities", fts: false, semantic: false, recentPassComplete: false, threadsIndexed: 0, chunksEmbedded: 0, chunksTotal: 0 });
}
ipcRenderer.on("z8l:local-search-port", (event) => {
  const port = event.ports && event.ports[0];
  if (!port) return;
  dropLocalSearchPort();
  localSearchPort = port;
  port.onmessage = (message) => emitLocalSearch(message.data);
  port.addEventListener("close", () => {
    if (localSearchPort === port) dropLocalSearchPort();
  });
  port.start();
  port.postMessage({ type: "status" });
});
ipcRenderer.on("z8l:local-search-down", () => dropLocalSearchPort());

contextBridge.exposeInMainWorld("z8l", {
  platform: process.platform,
  // Main passes --z8l-dev-build for unpackaged launches. process.defaultApp is false
  // when the local copy runs as z8l.app, so that flag cannot mark a dev build.
  devBuild: Array.isArray(process.argv) && process.argv.includes("--z8l-dev-build"),
  bootstrap: () => ipcRenderer.invoke("z8l:bootstrap"),
  googleSignIn: () => ipcRenderer.invoke("z8l:google-sign-in"),
  googleSignOut: () => ipcRenderer.invoke("z8l:google-sign-out"),
  googleCancel: () => ipcRenderer.invoke("z8l:google-cancel"),
  resync: () => ipcRenderer.invoke("z8l:resync"),
  checkMail: () => ipcRenderer.invoke("z8l:check-mail"),
  gmailUsage: () => ipcRenderer.invoke("z8l:gmail-usage"),
  syncPart: (part) => ipcRenderer.invoke("z8l:sync-part", part),
  loadOlder: (request) => ipcRenderer.invoke("z8l:load-older", request),
  prefetchOlder: (request) => ipcRenderer.invoke("z8l:prefetch-older", request),
  searchMail: (request) => ipcRenderer.invoke("z8l:search-mail", request),
  searchFiles: (request) => ipcRenderer.invoke("z8l:search-files", request),
  localSearch: {
    connected: () => localSearchPort !== null,
    query: (message) => {
      if (!localSearchPort || !message || typeof message !== "object") return false;
      localSearchPort.postMessage({
        type: String(message.type),
        requestId: Number(message.requestId) || 0,
        q: typeof message.q === "string" ? message.q : "",
        limit: typeof message.limit === "number" ? message.limit : undefined,
        stages: Array.isArray(message.stages) ? message.stages.map(String) : undefined,
      });
      return true;
    },
    onMessage: (callback) => {
      localSearchListeners.add(callback);
      return () => localSearchListeners.delete(callback);
    },
    cacheThreads: (ids) => ipcRenderer.invoke("z8l:local-search-cache-threads", Array.isArray(ids) ? ids.slice(0, 10).map(String) : []),
    status: () => ipcRenderer.invoke("z8l:local-search-enabled"),
    setEnabled: (on) => ipcRenderer.invoke("z8l:set-local-search-enabled", on === true),
    setLargerModel: (on) => ipcRenderer.invoke("z8l:set-larger-search-model", on === true),
  },
  messageRfcID: (conversationID, messageID) => ipcRenderer.invoke("z8l:message-rfc-id", conversationID, messageID),
  unsubscribe: (payload) => ipcRenderer.invoke("z8l:unsubscribe", payload),
  gmailPushStatus: () => ipcRenderer.invoke("z8l:gmail-push-status"),
  pushHealth: () => ipcRenderer.invoke("z8l:push-health"),
  reconnectPushHealth: () => ipcRenderer.invoke("z8l:push-health-reconnect"),
  onPushHealth: (callback) => {
    const handler = (_event, health) => callback(health);
    ipcRenderer.on("z8l:push-health", handler);
    return () => ipcRenderer.removeListener("z8l:push-health", handler);
  },
  popThread: (id) => ipcRenderer.invoke("z8l:pop-thread", id),
  hydrateThread: (id) => ipcRenderer.invoke("z8l:hydrate-thread", id),
  statsFacts: (timeZone) => ipcRenderer.invoke("z8l:stats-facts", timeZone),
  advancedStats: (accountEmail) => ipcRenderer.invoke("z8l:advanced-stats", accountEmail),
  nerdCounter: (event, value) => ipcRenderer.invoke("z8l:nerd-counter", event, value),
  mailUsage: () => ipcRenderer.invoke("z8l:mail-usage"),
  prefetchThreads: (ids, options) => ipcRenderer.invoke("z8l:prefetch-threads", ids, options),
  fetchAttachment: (payload) => ipcRenderer.invoke("z8l:fetch-attachment", payload),
  downloadFolder: () => ipcRenderer.invoke("z8l:download-folder"),
  chooseDownloadFolder: () => ipcRenderer.invoke("z8l:choose-download-folder"),
  resetDownloadFolder: () => ipcRenderer.invoke("z8l:reset-download-folder"),
  showInFolder: (filePath) => ipcRenderer.invoke("z8l:show-in-folder", filePath),
  onDownloadSaved: (cb) => {
    const handler = (_event, payload) => cb(payload);
    ipcRenderer.on("z8l:download-saved", handler);
    return () => ipcRenderer.removeListener("z8l:download-saved", handler);
  },
  attachmentHashes: (ids) => ipcRenderer.invoke("z8l:attachment-hashes", ids),
  hashAttachments: (items) => ipcRenderer.invoke("z8l:hash-attachments", items),
  sendMail: (payload) => ipcRenderer.invoke("z8l:send-mail", payload),
  queueSend: (payload, delayMs) => ipcRenderer.invoke("z8l:queue-send", payload, delayMs),
  cancelQueuedSend: (id) => ipcRenderer.invoke("z8l:cancel-queued-send", id),
  flushQueuedSends: () => ipcRenderer.invoke("z8l:flush-queued-sends"),
  listQueuedSends: () => ipcRenderer.invoke("z8l:list-queued-sends"),
  listFailedSends: () => ipcRenderer.invoke("z8l:list-failed-sends"),
  ackFailedSend: (id) => ipcRenderer.invoke("z8l:ack-failed-send", id),
  onSendResult: (cb) => {
    const handler = (_event, result) => cb(result);
    ipcRenderer.on("z8l:send-result", handler);
    return () => ipcRenderer.removeListener("z8l:send-result", handler);
  },
  upsertGmailDraft: (input) => ipcRenderer.invoke("z8l:upsert-gmail-draft", input),
  deleteGmailDraft: (draftId) => ipcRenderer.invoke("z8l:delete-gmail-draft", draftId),
  lookupGmailDraftId: (gmailMessageID) => ipcRenderer.invoke("z8l:lookup-gmail-draft", gmailMessageID),
  sendReaction: (payload) => ipcRenderer.invoke("z8l:send-reaction", payload),
  scheduleMail: (payload) => ipcRenderer.invoke("z8l:schedule-mail", payload),
  cancelScheduledMail: (payload) => ipcRenderer.invoke("z8l:cancel-scheduled-mail", payload),
  sendReviewPreview: (payload) => ipcRenderer.invoke("z8l:send-review-preview", payload),
  patchScheduledMail: (payload) => ipcRenderer.invoke("z8l:patch-scheduled-mail", payload),
  getScheduledMail: (scheduleId) => ipcRenderer.invoke("z8l:get-scheduled-mail", scheduleId),
  updateScheduledDraft: (payload) => ipcRenderer.invoke("z8l:update-scheduled-draft", payload),
  archive: (id) => ipcRenderer.invoke("z8l:archive", id),
  unarchive: (id) => ipcRenderer.invoke("z8l:unarchive", id),
  trash: (id) => ipcRenderer.invoke("z8l:trash", id),
  untrash: (id, restore) => ipcRenderer.invoke("z8l:untrash", id, restore),
  markRead: (id) => ipcRenderer.invoke("z8l:mark-read", id),
  markQueryRead: (query, labelIds) => ipcRenderer.invoke("z8l:mark-query-read", query, labelIds),
  autoReadFilters: () => ipcRenderer.invoke("z8l:auto-read-filters"),
  spacesLoad: () => ipcRenderer.invoke("z8l:spaces-load"),
  spacesSave: (spaces) => ipcRenderer.invoke("z8l:spaces-save", spaces),
  spacesBytes: () => ipcRenderer.invoke("z8l:spaces-bytes"),
  spacesBackfill: (request) => ipcRenderer.invoke("z8l:spaces-backfill", request),
  calendarStatus: () => ipcRenderer.invoke("z8l:calendar-status"),
  calendarGrant: () => ipcRenderer.invoke("z8l:calendar-grant"),
  calendarDismiss: (dismissed) => ipcRenderer.invoke("z8l:calendar-dismiss", dismissed),
  calendarEvents: () => ipcRenderer.invoke("z8l:calendar-events"),
  inviteDay: (request) => ipcRenderer.invoke("z8l:invite-day", request),
  inviteRsvp: (request) => ipcRenderer.invoke("z8l:invite-rsvp", request),
  spacesThreadMeta: (ids) => ipcRenderer.invoke("z8l:spaces-thread-meta", ids),
  spacesDomainIcon: (domain) => ipcRenderer.invoke("z8l:spaces-domain-icon", domain),
  spacesCloudStatus: () => ipcRenderer.invoke("z8l:spaces-cloud-status"),
  spacesCloudPull: () => ipcRenderer.invoke("z8l:spaces-cloud-pull"),
  spacesCloudPush: (rows) => ipcRenderer.invoke("z8l:spaces-cloud-push", rows),
  spacesCloudSettings: (settings) => ipcRenderer.invoke("z8l:spaces-cloud-settings", settings),
  submitParserFlag: (payload) => ipcRenderer.invoke("z8l:submit-parser-flag", payload),
  settingsSyncStatus: () => ipcRenderer.invoke("z8l:settings-sync-status"),
  settingsSyncNow: () => ipcRenderer.invoke("z8l:settings-sync-now"),
  settingsLocalChanged: (payload) => ipcRenderer.invoke("z8l:settings-local-changed", payload),
  settingsRemoteApplied: (payload) => ipcRenderer.invoke("z8l:settings-remote-applied", payload),
  onSettingsRemoteApplied: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("z8l:settings-remote-applied", handler);
    return () => ipcRenderer.removeListener("z8l:settings-remote-applied", handler);
  },
  pluginKeySyncStatus: () => ipcRenderer.invoke("z8l:plugin-key-sync-status"),
  pluginKeySyncEnable: () => ipcRenderer.invoke("z8l:plugin-key-sync-enable"),
  pluginKeySyncQr: () => ipcRenderer.invoke("z8l:plugin-key-sync-qr"),
  pluginKeySyncRecovery: () => ipcRenderer.invoke("z8l:plugin-key-sync-recovery"),
  pluginKeySyncEnterRecovery: (value, replace) => ipcRenderer.invoke("z8l:plugin-key-sync-enter-recovery", value, replace),
  pluginKeySyncReset: () => ipcRenderer.invoke("z8l:plugin-key-sync-reset"),
  pluginKeySyncCopyRecovery: () => ipcRenderer.invoke("z8l:plugin-key-sync-copy-recovery"),
  setAutoRead: (target, on) => ipcRenderer.invoke("z8l:set-auto-read", target, on),
  listFilterRules: () => ipcRenderer.invoke("z8l:list-filter-rules"),
  createFilterRule: (draft) => ipcRenderer.invoke("z8l:create-filter-rule", draft),
  deleteFilterRule: (id) => ipcRenderer.invoke("z8l:delete-filter-rule", id),
  listMailFilters: () => ipcRenderer.invoke("z8l:list-mail-filters"),
  grantGmailSettings: () => ipcRenderer.invoke("z8l:grant-gmail-settings"),
  googleScopes: () => ipcRenderer.invoke("z8l:google-scopes"),
  countMailFilterMatches: (draft) => ipcRenderer.invoke("z8l:count-mail-filter-matches", draft),
  saveMailFilter: (draft, editId, applyExisting) => ipcRenderer.invoke("z8l:save-mail-filter", draft, editId, applyExisting),
  deleteMailFilter: (id) => ipcRenderer.invoke("z8l:delete-mail-filter", id),
  openGmailForwardingSettings: () => ipcRenderer.invoke("z8l:open-gmail-forwarding-settings"),
  blockSender: (email) => ipcRenderer.invoke("z8l:block-sender", email),
  categorizeSender: (email, tab) => ipcRenderer.invoke("z8l:categorize-sender", email, tab),
  routeSender: (email, route) => ipcRenderer.invoke("z8l:route-sender", email, route),
  vacationSettings: () => ipcRenderer.invoke("z8l:vacation-settings"),
  updateVacationSettings: (settings) => ipcRenderer.invoke("z8l:update-vacation-settings", settings),
  sendAsIdentities: () => ipcRenderer.invoke("z8l:send-as-identities"),
  markUnread: (id) => ipcRenderer.invoke("z8l:mark-unread", id),
  pin: (id, pinned) => ipcRenderer.invoke("z8l:pin", id, pinned),
  setStarred: (id, starred) => ipcRenderer.invoke("z8l:set-starred", id, starred),
  setInboxCategory: (id, tab) => ipcRenderer.invoke("z8l:set-inbox-category", id, tab),
  setImportant: (id, important) => ipcRenderer.invoke("z8l:set-important", id, important),
  syncThreadTag: (id, tag, on) => ipcRenderer.invoke("z8l:sync-thread-tag", id, tag, on),
  exportThread: (payload) => ipcRenderer.invoke("z8l:export-thread", payload),
  deleteUserLabel: (id) => ipcRenderer.invoke("z8l:delete-user-label", id),
  renameUserLabel: (id, name) => ipcRenderer.invoke("z8l:rename-user-label", id, name),
  createUserLabel: (input) => ipcRenderer.invoke("z8l:create-user-label", input),
  setUserLabelColor: (id, color) => ipcRenderer.invoke("z8l:set-user-label-color", id, color),
  setThreadUserLabels: (conversationID, add, remove) =>
    ipcRenderer.invoke("z8l:set-thread-user-labels", conversationID, add, remove),
  persistFork: (payload) => ipcRenderer.invoke("z8l:persist-fork", payload),
  persistUnfork: (payload) => ipcRenderer.invoke("z8l:persist-unfork", payload),
  renameConversation: (id, localTitle) => ipcRenderer.invoke("z8l:rename-conversation", id, localTitle),
  setSpam: (id, spam) => ipcRenderer.invoke("z8l:set-spam", id, spam),
  deleteMessage: (conversationID, messageID) =>
    ipcRenderer.invoke("z8l:delete-message", conversationID, messageID),
  renamePerson: (email, name) => ipcRenderer.invoke("z8l:rename-person", email, name),
  lockSignature: (payload) => ipcRenderer.invoke("z8l:lock-signature", payload),
  loadContactOverrides: () => ipcRenderer.invoke("z8l:contact-overrides:load"),
  saveContactOverrides: (overrides) => ipcRenderer.invoke("z8l:contact-overrides:save", overrides),
  loadContactNotes: () => ipcRenderer.invoke("z8l:contact-notes:load"),
  saveContactNotes: (notes) => ipcRenderer.invoke("z8l:contact-notes:save", notes),
  deviceSyncStatus: () => ipcRenderer.invoke("z8l:device-sync-status"),
  deviceSyncAddPhone: () => ipcRenderer.invoke("z8l:device-sync-add-phone"),
  deviceSyncCancelPairing: () => ipcRenderer.invoke("z8l:device-sync-cancel-pairing"),
  deviceSyncUnpair: (deviceId) => ipcRenderer.invoke("z8l:device-sync-unpair", deviceId),
  onDeviceSyncStatus: (callback) => {
    const handler = (_event, status) => callback(status);
    ipcRenderer.on("z8l:device-sync-status", handler);
    return () => ipcRenderer.removeListener("z8l:device-sync-status", handler);
  },
  onDeviceSyncOps: (callback) => {
    const handler = (_event, ops) => callback(ops);
    ipcRenderer.on("z8l:device-sync-ops", handler);
    return () => ipcRenderer.removeListener("z8l:device-sync-ops", handler);
  },
  contactHistory: (email) => ipcRenderer.invoke("z8l:contact-history", email),
  draftStatus: () => ipcRenderer.invoke("z8l:draft-status"),
  draftReply: (prompt, mode) => ipcRenderer.invoke("z8l:draft-reply", prompt, mode),
  aiDetect: () => ipcRenderer.invoke("z8l:ai-detect"),
  aiStatus: () => ipcRenderer.invoke("z8l:ai-status"),
  aiValidateKey: (payload) => ipcRenderer.invoke("z8l:ai-validate-key", payload),
  aiTestKey: (payload) => ipcRenderer.invoke("z8l:ai-test-key", payload),
  aiSetKey: (payload) => ipcRenderer.invoke("z8l:ai-set-key", payload),
  aiUseEnvKey: (kind) => ipcRenderer.invoke("z8l:ai-use-env-key", { kind }),
  aiUseCli: (id) => ipcRenderer.invoke("z8l:ai-use-cli", { id }),
  aiInstallCli: (id) => ipcRenderer.invoke("z8l:ai-install-cli", id),
  aiLogin: (id) => ipcRenderer.invoke("z8l:ai-login", id),
  aiSignInChatGpt: (payload) => ipcRenderer.invoke("z8l:ai-chatgpt-signin", payload ?? {}),
  aiChatGptWelcome: () => ipcRenderer.invoke("z8l:ai-chatgpt-welcome"),
  aiCancelLogin: () => ipcRenderer.invoke("z8l:ai-cancel-login"),
  aiLogout: () => ipcRenderer.invoke("z8l:ai-logout"),
  aiClearKey: (kind) => ipcRenderer.invoke("z8l:ai-clear-key", kind),
  aiSetModels: (payload) => ipcRenderer.invoke("z8l:ai-set-models", payload),
  aiTest: () => ipcRenderer.invoke("z8l:ai-test"),
  aiOpenUrl: (url) => ipcRenderer.invoke("z8l:ai-open-url", url),
  aiCopyCommand: (command) => ipcRenderer.invoke("z8l:ai-copy-command", command),
  onAiSetup: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("z8l:ai-setup", handler);
    return () => ipcRenderer.removeListener("z8l:ai-setup", handler);
  },
  dictationStatus: () => ipcRenderer.invoke("z8l:dictation-status"),
  dictationStart: (engine) => ipcRenderer.invoke("z8l:dictation-start", engine),
  dictationStop: () => ipcRenderer.invoke("z8l:dictation-stop"),
  dictationPrewarm: (engine) => ipcRenderer.invoke("z8l:dictation-prewarm", engine),
  dictationAudio: (pcm) => ipcRenderer.send("z8l:dictation-audio", pcm),
  onDictation: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("z8l:dictation", handler);
    return () => ipcRenderer.removeListener("z8l:dictation", handler);
  },
  dictationModelStatus: (engine) => ipcRenderer.invoke("z8l:dictation-model-status", engine),
  dictationModelDownload: () => ipcRenderer.invoke("z8l:dictation-model-download"),
  dictationModelCancel: () => ipcRenderer.invoke("z8l:dictation-model-cancel"),
  dictationModelRemove: () => ipcRenderer.invoke("z8l:dictation-model-remove"),
  onDictationModel: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("z8l:dictation-model", handler);
    return () => ipcRenderer.removeListener("z8l:dictation-model", handler);
  },
  summary: (request) => ipcRenderer.invoke("z8l:summary", request),
  hubspotStatus: () => ipcRenderer.invoke("z8l:hubspot-status"),
  hubspotSetToken: (token) => ipcRenderer.invoke("z8l:hubspot-set-token", token),
  hubspotSearch: (query) => ipcRenderer.invoke("z8l:hubspot-search", query),
  hubspotSuggest: (emails) => ipcRenderer.invoke("z8l:hubspot-suggest", emails),
  hubspotLogEmail: (payload) => ipcRenderer.invoke("z8l:hubspot-log-email", payload),
  gohighlevelStatus: () => ipcRenderer.invoke("z8l:gohighlevel-status"),
  gohighlevelSetCredentials: (token, locationId) => ipcRenderer.invoke("z8l:gohighlevel-set-credentials", token, locationId),
  gohighlevelDisconnect: () => ipcRenderer.invoke("z8l:gohighlevel-disconnect"),
  gohighlevelSearch: (query) => ipcRenderer.invoke("z8l:gohighlevel-search", query),
  gohighlevelLookup: (emails) => ipcRenderer.invoke("z8l:gohighlevel-lookup", emails),
  gohighlevelUpsert: (input) => ipcRenderer.invoke("z8l:gohighlevel-upsert", input),
  gohighlevelNote: (contactId, body) => ipcRenderer.invoke("z8l:gohighlevel-note", contactId, body),
  gohighlevelTags: (contactId, tags) => ipcRenderer.invoke("z8l:gohighlevel-tags", contactId, tags),
  gohighlevelTask: (input) => ipcRenderer.invoke("z8l:gohighlevel-task", input),
  gohighlevelWorkflows: () => ipcRenderer.invoke("z8l:gohighlevel-workflows"),
  gohighlevelEnroll: (contactId, workflowId) => ipcRenderer.invoke("z8l:gohighlevel-enroll", contactId, workflowId),
  gohighlevelLogEmail: (payload) => ipcRenderer.invoke("z8l:gohighlevel-log-email", payload),
  slackStatus: () => ipcRenderer.invoke("z8l:slack-status"),
  slackConnect: () => ipcRenderer.invoke("z8l:slack-connect"),
  slackDisconnect: () => ipcRenderer.invoke("z8l:slack-disconnect"),
  slackCancel: () => ipcRenderer.invoke("z8l:slack-cancel"),
  slackListConversations: (query) => ipcRenderer.invoke("z8l:slack-list-conversations", query),
  slackSend: (payload) => ipcRenderer.invoke("z8l:slack-send", payload),
  linearStatus: () => ipcRenderer.invoke("z8l:linear-status"),
  linearConnect: () => ipcRenderer.invoke("z8l:linear-connect"),
  linearDisconnect: () => ipcRenderer.invoke("z8l:linear-disconnect"),
  linearCancel: () => ipcRenderer.invoke("z8l:linear-cancel"),
  linearBrowse: (query) => ipcRenderer.invoke("z8l:linear-browse", query),
  linearAttach: (input) => ipcRenderer.invoke("z8l:linear-attach", input),
  linearCreate: (input) => ipcRenderer.invoke("z8l:linear-create", input),
  linearUpdateTeam: (input) => ipcRenderer.invoke("z8l:linear-update-team", input),
  linearOpenDraft: (input) => ipcRenderer.invoke("z8l:linear-open-draft", input),
  ticktickStatus: () => ipcRenderer.invoke("z8l:ticktick-status"),
  ticktickSetToken: (token) => ipcRenderer.invoke("z8l:ticktick-set-token", token),
  ticktickDisconnect: () => ipcRenderer.invoke("z8l:ticktick-disconnect"),
  ticktickProjects: () => ipcRenderer.invoke("z8l:ticktick-projects"),
  ticktickTags: () => ipcRenderer.invoke("z8l:ticktick-tags"),
  ticktickCreate: (input) => ipcRenderer.invoke("z8l:ticktick-create", input),
  openTickTickLink: (url) => ipcRenderer.invoke("z8l:open-ticktick-link", url),
  pluginSecrets: () => ipcRenderer.invoke("z8l:plugin-secrets"),
  setPluginSecret: (kind, key) => ipcRenderer.invoke("z8l:plugin-secret-set", kind, key),
  setTheme: (theme) => ipcRenderer.invoke("z8l:set-theme", theme),
  displayPortrait: () => ipcRenderer.invoke("z8l:display-portrait"),
  onDisplayPortrait: (callback) => {
    const handler = (_event, portrait) => callback(portrait === true);
    ipcRenderer.on("z8l:display-portrait", handler);
    return () => ipcRenderer.removeListener("z8l:display-portrait", handler);
  },
  initialAppIcon: initialAppIconFromArgv(process.argv),
  appIcon: () => ipcRenderer.invoke("z8l:app-icon"),
  setAppIcon: (style) => ipcRenderer.invoke("z8l:set-app-icon", style),
  appIconInfo: () => ipcRenderer.invoke("z8l:app-icon-info"),
  exportSettings: (uiSettings) => ipcRenderer.invoke("z8l:export-settings", uiSettings),
  exportSettingsJson: (uiSettings) => ipcRenderer.invoke("z8l:export-settings-json", uiSettings),
  saveDownloadFile: (filename, contents) => ipcRenderer.invoke("z8l:save-download-file", filename, contents),
  importSettings: () => ipcRenderer.invoke("z8l:import-settings"),
  resetSettings: () => ipcRenderer.invoke("z8l:reset-settings"),
  reloadApp: () => ipcRenderer.invoke("z8l:reload-app"),
  loadUiSettings: () => ipcRenderer.invoke("z8l:ui-settings"),
  saveUiSettings: (settings, rev) => ipcRenderer.invoke("z8l:set-ui-settings", settings, rev),
  saveUiSettingsNow: (settings, rev) => ipcRenderer.sendSync("z8l:set-ui-settings-now", settings, rev),
  shortcutPrefs: () => ipcRenderer.invoke("z8l:shortcut-prefs"),
  setShortcutPrefs: (shortcuts) => ipcRenderer.invoke("z8l:set-shortcut-prefs", shortcuts),
  setMenuShortcuts: (items) => ipcRenderer.send("z8l:menu-shortcuts", items),
  onMenuAction: (callback) => {
    const handler = (_event, id) => callback(id);
    ipcRenderer.on("z8l:menu-action", handler);
    return () => ipcRenderer.removeListener("z8l:menu-action", handler);
  },
  onHistoryGesture: (callback) => {
    const handler = (_event, direction) => {
      if (direction === "back" || direction === "forward") callback(direction);
    };
    ipcRenderer.on("z8l:history-gesture", handler);
    return () => ipcRenderer.removeListener("z8l:history-gesture", handler);
  },
  onEditorKey: (callback) => {
    const handler = (_event, payload) => {
      if (!payload || (payload.key !== "ArrowUp" && payload.key !== "ArrowDown")) return;
      callback({ key: payload.key, repeat: payload.repeat === true });
    };
    ipcRenderer.on("z8l:editor-key", handler);
    return () => ipcRenderer.removeListener("z8l:editor-key", handler);
  },
  windowClose: () => ipcRenderer.invoke("z8l:window-close"),
  windowMinimize: () => ipcRenderer.invoke("z8l:window-minimize"),
  windowZoom: () => ipcRenderer.invoke("z8l:window-zoom"),
  setCustomTrafficLights: (ready) => ipcRenderer.invoke("z8l:set-custom-traffic-lights", ready),
  setBadgeCount: (count) => ipcRenderer.invoke("z8l:set-badge-count", count),
  appVersion: () => ipcRenderer.invoke("z8l:app-version"),
  checkForUpdates: () => ipcRenderer.invoke("z8l:check-for-updates"),
  installUpdate: () => ipcRenderer.invoke("z8l:install-update"),
  onUpdateStatus: (callback) => {
    const handler = (_event, status) => callback(status);
    ipcRenderer.on("z8l:update-status", handler);
    return () => ipcRenderer.removeListener("z8l:update-status", handler);
  },
  readClipboardFiles: () => ipcRenderer.invoke("z8l:clipboard-files"),
  readDroppedFile: (file) => {
    if (!file || typeof file !== "object") return Promise.resolve(null);
    let filePath = "";
    try {
      filePath = webUtils.getPathForFile(file);
    } catch {
      return Promise.resolve(null);
    }
    if (typeof filePath !== "string" || !filePath) return Promise.resolve(null);
    return ipcRenderer.invoke("z8l:read-dropped-file", filePath);
  },
  pathForDroppedFile: (file) => {
    if (!file || typeof file !== "object") return "";
    try {
      const filePath = webUtils.getPathForFile(file);
      return typeof filePath === "string" ? filePath : "";
    } catch {
      return "";
    }
  },
  drivePickerConfigured: () => ipcRenderer.invoke("z8l:drive-picker-configured"),
  drivePickerStatus: () => ipcRenderer.invoke("z8l:drive-picker-status"),
  drivePickerGrant: () => ipcRenderer.invoke("z8l:drive-picker-grant"),
  driveListItems: (input) => ipcRenderer.invoke("z8l:drive-list-items", input),
  driveSearchItems: (input) => ipcRenderer.invoke("z8l:drive-search-items", input),
  driveDownloadFile: (input) => ipcRenderer.invoke("z8l:drive-download-file", input),
  driveShareLinks: (input) => ipcRenderer.invoke("z8l:drive-share-links", input),
  driveEnsureFolder: (name, parent) => ipcRenderer.invoke("z8l:drive-ensure-folder", name, parent),
  driveListFolders: (input) => ipcRenderer.invoke("z8l:drive-list-folders", input),
  driveListDrives: () => ipcRenderer.invoke("z8l:drive-list-drives"),
  driveSearchFolders: (input) => ipcRenderer.invoke("z8l:drive-search-folders", input),
  drivePickFolder: () => ipcRenderer.invoke("z8l:drive-pick-folder"),
  driveUpload: (input) => ipcRenderer.invoke("z8l:drive-upload", input),
  onDriveUploadProgress: (callback) => {
    const handler = (_event, progress) => callback(progress);
    ipcRenderer.on("z8l:drive-upload-progress", handler);
    return () => ipcRenderer.removeListener("z8l:drive-upload-progress", handler);
  },
  driveSyncShare: (input) => ipcRenderer.invoke("z8l:drive-sync-share", input),
  driveListShares: (input) => ipcRenderer.invoke("z8l:drive-list-shares", input),
  driveSetShare: (input) => ipcRenderer.invoke("z8l:drive-set-share", input),
  drivePreview: (input) => ipcRenderer.invoke("z8l:drive-preview", input),
  notificationAccess: () => ipcRenderer.invoke("z8l:notification-access"),
  requestNotificationAccess: () => ipcRenderer.invoke("z8l:request-notification-access"),
  notificationPolicy: () => ipcRenderer.invoke("z8l:notification-policy"),
  showNotification: (payload) => ipcRenderer.invoke("z8l:show-notification", payload),
  dismissRemoteNotification: (payload) => ipcRenderer.invoke("z8l:notification-dismiss", payload),
  onNotificationDismiss: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("z8l:notification-dismiss", handler);
    return () => ipcRenderer.removeListener("z8l:notification-dismiss", handler);
  },
  copyOtp: (code) => ipcRenderer.invoke("z8l:copy-otp", code),
  setCrashReportsEnabled: (on) => ipcRenderer.invoke("z8l:set-crash-reports-enabled", on === true),
  setUsageStatsEnabled: (on) => ipcRenderer.invoke("z8l:set-usage-stats-enabled", on === true),
  reportRendererError: (payload) => ipcRenderer.send("z8l:renderer-error", payload),
  // Product analytics. Main allowlists event names and property keys and
  // drops anything that is not a short identifier-shaped value.
  analyticsCapture: (event, props) => ipcRenderer.invoke("z8l:analytics-capture", event, props),
  setMailWatchPrefs: (payload) => ipcRenderer.invoke("z8l:mail-watch-prefs", payload),
  scheduleSnoozeNotification: (payload) => ipcRenderer.invoke("z8l:schedule-snooze-notification", payload),
  cancelSnoozeNotification: (id) => ipcRenderer.invoke("z8l:cancel-snooze-notification", id),
  cancelAllSnoozeNotifications: () => ipcRenderer.invoke("z8l:cancel-all-snooze-notifications"),
  deliveredMailNotificationIDs: () => ipcRenderer.invoke("z8l:delivered-mail-notifications"),
  dismissMailNotifications: (payload) => ipcRenderer.invoke("z8l:dismiss-mail-notifications", payload),
  postWebhook: (payload) => ipcRenderer.invoke("z8l:post-webhook", payload),
  museOpen: () => ipcRenderer.invoke("z8l:muse-open"),
  musePost: (payload) => ipcRenderer.invoke("z8l:muse-post", payload),
  typing: () => ipcRenderer.invoke("z8l:typing"),
  setTyping: (payload) => ipcRenderer.send("z8l:typing-set", payload),
  onTyping: (callback) => {
    const handler = (_event, snapshot) => callback(snapshot);
    ipcRenderer.on("z8l:typing", handler);
    return () => ipcRenderer.removeListener("z8l:typing", handler);
  },
  githubStarOffer: () => ipcRenderer.invoke("z8l:github-star-offer"),
  githubStar: () => ipcRenderer.invoke("z8l:github-star"),
  openSupportLink: (url) => ipcRenderer.invoke("z8l:open-support-link", url),
  stageAttachmentFile: (payload) => ipcRenderer.invoke("z8l:stage-attachment-file", payload),
  startAttachmentFileDrag: (payload) => ipcRenderer.sendSync("z8l:start-attachment-file-drag", payload),
  publishAttachmentDrag: (drag) => ipcRenderer.send("z8l:attachment-drag", drag),
  endAttachmentDrag: () => ipcRenderer.send("z8l:attachment-drag-end"),
  onAttachmentDrag: (callback) => {
    const handler = (_event, drag) => callback(drag);
    ipcRenderer.on("z8l:attachment-drag", handler);
    return () => ipcRenderer.removeListener("z8l:attachment-drag", handler);
  },
  onAttachmentDragEnd: (callback) => {
    const handler = () => callback();
    ipcRenderer.on("z8l:attachment-drag-end", handler);
    return () => ipcRenderer.removeListener("z8l:attachment-drag-end", handler);
  },
  onSnapshot: (callback) => {
    const handler = (_event, snapshot) => callback(snapshot);
    ipcRenderer.on("z8l:snapshot", handler);
    return () => ipcRenderer.removeListener("z8l:snapshot", handler);
  },
  onDelta: (callback) => {
    const handler = (_event, delta) => callback(delta);
    ipcRenderer.on("z8l:delta", handler);
    return () => ipcRenderer.removeListener("z8l:delta", handler);
  },
  onWriteFailed: (callback) => {
    const handler = (_event, failure) => callback(failure);
    ipcRenderer.on("z8l:write-failed", handler);
    return () => ipcRenderer.removeListener("z8l:write-failed", handler);
  },
  onSyncProgress: (callback) => {
    const handler = (_event, progress) => callback(progress);
    ipcRenderer.on("z8l:sync-progress", handler);
    return () => ipcRenderer.removeListener("z8l:sync-progress", handler);
  },
  onSpaceSync: (callback) => {
    const handler = (_event, progress) => callback(progress);
    ipcRenderer.on("z8l:space-sync", handler);
    return () => ipcRenderer.removeListener("z8l:space-sync", handler);
  },
  onOpenConversation: (callback) => {
    const handler = (_event, id) => callback(id);
    ipcRenderer.on("z8l:open-conversation", handler);
    return () => ipcRenderer.removeListener("z8l:open-conversation", handler);
  },
  rendererReady: () => ipcRenderer.send("z8l:renderer-ready"),
  openedConversation: (id) => ipcRenderer.send("z8l:opened-conversation", String(id ?? "")),
  onCloseThread: (callback) => {
    const handler = () => callback();
    ipcRenderer.on("z8l:close-thread", handler);
    return () => ipcRenderer.removeListener("z8l:close-thread", handler);
  },
  networkOnline: () => ipcRenderer.invoke("z8l:network-online"),
});

function markElectron() {
  try {
    document.documentElement.classList.add("electron");
    document.documentElement.dataset.platform = process.platform;
  } catch {
    /* document may not exist yet in preload */
  }
}

markElectron();
window.addEventListener("DOMContentLoaded", markElectron);
