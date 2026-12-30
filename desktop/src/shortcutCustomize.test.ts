import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";

const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  },
});

const shortcuts = await import("./shortcuts.ts");
const router = await import("./keyRouter.ts");
const {
  SHORTCUTS,
  SHORTCUT_SCOPE_LABELS,
  getBinding,
  assignBinding,
  swapBindings,
  unbindShortcut,
  resetBinding,
  resetBindings,
  customizedShortcutIds,
  checkBinding,
  findShortcutConflict,
  findBindingConflict,
  serializeShortcuts,
  applyStoredShortcuts,
  connectShortcutPrefs,
  saveLabelBindings,
  getLabelBindings,
  getBindings,
  scopesOverlap,
  bindingsEqual,
  eventMatchesShortcut,
  firesWhileTyping,
} = shortcuts;

beforeEach(() => {
  resetBindings();
  saveLabelBindings({});
  store.clear();
});

function key(init: Partial<KeyboardEventInit> & { key: string }) {
  return { metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, target: null, ...init } as unknown as KeyboardEvent;
}

test("every action has a unique id, a label, a default, and a scope", () => {
  const ids = new Set<string>();
  for (const def of SHORTCUTS) {
    assert.ok(!ids.has(def.id), `duplicate id ${def.id}`);
    ids.add(def.id);
    assert.ok(def.label.length > 0, `${def.id} needs a label`);
    assert.ok(def.default && typeof def.default.key === "string", `${def.id} needs a default`);
    assert.ok(def.scopes.length > 0, `${def.id} needs a scope`);
    for (const scope of def.scopes) assert.ok(scope in SHORTCUT_SCOPE_LABELS, `${def.id} uses unknown scope ${scope}`);
  }
  assert.ok(SHORTCUTS.length >= 130);
});

test("no default binding is rejected by checkBinding or collides in a shared scope", () => {
  for (const def of SHORTCUTS) {
    if (!def.default.key) continue;
    const check = checkBinding(def.id, def.default);
    assert.equal(check.status, "ok", `${def.id} default is ${check.status}`);
  }
});

test("scopes overlap when they share a scope, or one is global and the other is not a menu", () => {
  assert.equal(scopesOverlap(["list"], ["thread"]), false);
  assert.equal(scopesOverlap(["list", "thread"], ["thread"]), true);
  assert.equal(scopesOverlap(["global"], ["composer"]), true);
  assert.equal(scopesOverlap(["global"], ["menu"]), false);
  assert.equal(scopesOverlap(["global"], ["go"]), false);
  assert.equal(scopesOverlap(["global"], ["global"]), true);
});

test("a chord can be reused in scopes that never run together", () => {
  // Bare "u" is unread in the list and Go to Unread inside the go menu.
  assert.equal(getBinding("goKeyUnread").key, "u");
  assert.equal(getBinding("markUnread").key, "u");
  assert.equal(findShortcutConflict("goKeyUnread", { key: "u" }), null);
});

test("conflict detection names the action that already holds the chord", () => {
  const archive = getBinding("archive");
  const hit = findShortcutConflict("togglePin", archive);
  assert.ok(hit);
  assert.equal(hit.id, "archive");
  assert.equal(findBindingConflict({ key: "" }, ["list"]), null);
  assert.deepEqual(checkBinding("togglePin", archive).status, "conflict");
});

test("assignBinding replaces: the new action gets the chord and the old holder is unbound", () => {
  const archive = { ...getBinding("archive") };
  const displaced = assignBinding("togglePin", archive);
  assert.equal(displaced?.id, "archive");
  assert.deepEqual(getBinding("togglePin"), archive);
  assert.equal(getBinding("archive").key, "");
});

test("swapBindings trades chords between the two actions", () => {
  const pin = { ...getBinding("togglePin") };
  const archive = { ...getBinding("archive") };
  const other = swapBindings("togglePin", archive);
  assert.equal(other?.id, "archive");
  assert.deepEqual(getBinding("togglePin"), archive);
  assert.deepEqual(getBinding("archive"), pin);
});

test("swap with no conflict just assigns", () => {
  assert.equal(swapBindings("togglePin", { key: "f9" }), null);
  assert.deepEqual(getBinding("togglePin"), { key: "f9" });
});

test("unbind leaves the action empty and counts as customized; reset restores it", () => {
  unbindShortcut("archive");
  assert.equal(getBinding("archive").key, "");
  assert.deepEqual(customizedShortcutIds(), ["archive"]);
  resetBinding("archive");
  assert.equal(getBinding("archive").key, "e");
  assert.deepEqual(customizedShortcutIds(), []);
});

test("resetting one action never leaves two actions on one chord", () => {
  const archiveDefault = { ...getBinding("archive") };
  assignBinding("archive", { key: "f9" });
  assignBinding("togglePin", archiveDefault);
  resetBinding("archive");
  assert.deepEqual(getBinding("archive"), archiveDefault);
  assert.equal(getBinding("togglePin").key, "");
});

test("reset all returns every action to its default", () => {
  assignBinding("togglePin", { key: "f9" });
  unbindShortcut("archive");
  resetBindings();
  for (const def of SHORTCUTS) assert.deepEqual(getBinding(def.id), def.default);
});

test("checkBinding refuses system chords, bare modifiers, bare Tab, and bare letters in the composer", () => {
  assert.equal(checkBinding("togglePin", { key: "c", meta: true }).status, "invalid");
  assert.equal(checkBinding("togglePin", { key: "shift" }).status, "invalid");
  assert.equal(checkBinding("togglePin", { key: "tab" }).status, "invalid");
  assert.equal(checkBinding("acceptSuggestion", { key: "tab" }).status, "ok");
  assert.equal(checkBinding("formatBold", { key: "b" }).status, "invalid");
  assert.equal(checkBinding("formatBold", { key: "b", meta: true }).status !== "invalid", true);
  assert.equal(checkBinding("togglePin", { key: "" }).status, "ok");
});

test("a chord that is already a label hotkey is refused for list actions", () => {
  saveLabelBindings({ Label_1: { key: "f8" } });
  assert.equal(checkBinding("togglePin", { key: "f8" }).status, "invalid");
  assert.equal(checkBinding("formatBold", { key: "f8", meta: true }).status, "ok");
});

test("single letters do not fire while typing; chords with a modifier do", () => {
  assert.equal(firesWhileTyping({ key: "e" }), false);
  assert.equal(firesWhileTyping({ key: "e", meta: true }), true);
  assert.equal(firesWhileTyping({ key: "escape" }), true);
  assert.equal(firesWhileTyping({ key: "f9" }), true);
});

test("a rebound action matches its new key and no longer matches the old one", () => {
  assignBinding("archive", { key: "x", alt: true });
  assert.equal(eventMatchesShortcut(key({ key: "x", altKey: true }), "archive"), true);
  assert.equal(eventMatchesShortcut(key({ key: "e" }), "archive"), false);
});

test("serialize stores only overrides, and apply puts them over the defaults", () => {
  assignBinding("togglePin", { key: "f9" });
  unbindShortcut("archive");
  const stored = serializeShortcuts(getBindings(), { Label_1: { key: "f7" } });
  assert.deepEqual(Object.keys(stored.bindings).sort(), ["archive", "togglePin"]);
  assert.deepEqual(stored.bindings.archive, { key: "" });
  assert.deepEqual(stored.labels, { Label_1: { key: "f7" } });
  const applied = applyStoredShortcuts(JSON.parse(JSON.stringify(stored)));
  assert.deepEqual(applied.togglePin, { key: "f9" });
  assert.equal(applied.archive.key, "");
  assert.deepEqual(applied.markUnread, getBinding("markUnread"));
});

test("apply ignores unknown ids and malformed entries", () => {
  const applied = applyStoredShortcuts({ bindings: { nope: { key: "z" }, togglePin: { key: 4 }, archive: "x", send: { key: "f2", shift: "yes" } } });
  assert.deepEqual(applied.togglePin, SHORTCUTS.find((d) => d.id === "togglePin")!.default);
  assert.deepEqual(applied.archive, SHORTCUTS.find((d) => d.id === "archive")!.default);
  assert.deepEqual(applied.send, { key: "f2" });
  assert.equal(applyStoredShortcuts(null).togglePin.key, getBinding("togglePin").key);
});

test("persistence round trip: a change is saved, and a fresh window loads it live", async () => {
  let disk: unknown = null;
  const saves: unknown[] = [];
  const bridge = {
    load: async () => disk as never,
    save: async (value: unknown) => {
      disk = JSON.parse(JSON.stringify(value));
      saves.push(disk);
    },
  };
  await connectShortcutPrefs(bridge);
  assignBinding("togglePin", { key: "f9", meta: true });
  saveLabelBindings({ Label_2: { key: "f6" } });
  assert.equal(saves.length, 2);
  assert.deepEqual((disk as { bindings: Record<string, unknown> }).bindings, { togglePin: { key: "f9", meta: true } });

  // A new window: defaults in memory, nothing cached, the file on disk.
  const onDisk = JSON.parse(JSON.stringify(disk));
  resetBindings();
  store.clear();
  const fresh = { load: async () => onDisk, save: async () => undefined };
  let applied: Record<string, unknown> | null = null;
  await connectShortcutPrefs(fresh, { get: () => ({}), apply: (labels) => (applied = labels) });
  assert.deepEqual(getBinding("togglePin"), { key: "f9", meta: true });
  assert.deepEqual(applied, { Label_2: { key: "f6" } });
  assert.deepEqual(getLabelBindings(), { Label_2: { key: "f6" } });
});

test("if prefs.json has nothing yet, bindings made before it existed are saved up", async () => {
  assignBinding("togglePin", { key: "f9" });
  const saved: unknown[] = [];
  await connectShortcutPrefs({ load: async () => null, save: async (v) => void saved.push(v) });
  assert.equal(saved.length, 1);
  assert.deepEqual((saved[0] as { bindings: unknown }).bindings, { togglePin: { key: "f9" } });
});

test("a failing prefs bridge never breaks rebinding", async () => {
  await connectShortcutPrefs({ load: async () => Promise.reject(new Error("offline")), save: async () => Promise.reject(new Error("offline")) });
  assert.doesNotThrow(() => assignBinding("togglePin", { key: "f9" }));
  assert.deepEqual(getBinding("togglePin"), { key: "f9" });
});

test("bindingsEqual treats missing modifiers as false", () => {
  assert.equal(bindingsEqual({ key: "a" }, { key: "a", meta: false }), true);
  assert.equal(bindingsEqual({ key: "a" }, { key: "a", meta: true }), false);
});

// keyRouter: the plain key names that menus, lists, and Settings listen for follow the keymap.
const none = { meta: false, ctrl: false, alt: false, shift: false, typing: false };
const plan = (surface: Parameters<typeof router.planKeyRoute>[0], input: Partial<typeof none> & { key: string }) =>
  router.planKeyRoute(surface, { ...none, ...input }, (binding) =>
    binding.key === input.key.toLowerCase() &&
    !!binding.meta === !!input.meta &&
    !!binding.ctrl === !!input.ctrl &&
    !!binding.alt === !!input.alt &&
    !!binding.shift === !!input.shift,
  );

test("router: default keymap changes nothing", () => {
  assert.deepEqual(plan("menu", { key: "ArrowDown" }), { kind: "pass" });
  assert.deepEqual(plan("menu", { key: "Escape" }), { kind: "pass" });
  assert.deepEqual(plan("menu", { key: "q" }), { kind: "pass" });
  assert.deepEqual(plan("menu", { key: "x" }), { kind: "remap", key: " " });
});

test("router: j and k act as the arrows in a menu and not while typing", () => {
  assert.deepEqual(plan("menu", { key: "j" }), { kind: "remap", key: "ArrowDown" });
  assert.deepEqual(plan("menu", { key: "k" }), { kind: "remap", key: "ArrowUp" });
  assert.deepEqual(plan("menu", { key: "j", typing: true }), { kind: "pass" });
});

test("router: rebinding Move down remaps the new key and stops the old arrow", () => {
  assignBinding("menuNext", { key: "n", ctrl: true });
  assert.deepEqual(plan("menu", { key: "n", ctrl: true }), { kind: "remap", key: "ArrowDown" });
  assert.deepEqual(plan("menu", { key: "ArrowDown" }), { kind: "suppress" });
  // j still moves down through its own alias binding.
  assert.deepEqual(plan("menu", { key: "j" }), { kind: "remap", key: "ArrowDown" });
});

test("router: unbinding Close menu stops Escape in menus", () => {
  unbindShortcut("menuClose");
  assert.deepEqual(plan("menu", { key: "Escape" }), { kind: "suppress" });
});

test("router: the go menu has no letter aliases, so j stays Go to Spam", () => {
  assert.deepEqual(plan("go", { key: "j" }), { kind: "pass" });
  assert.deepEqual(plan("go", { key: "x" }), { kind: "pass" });
  assert.deepEqual(plan("go", { key: "i" }), { kind: "pass" });
  assert.deepEqual(plan("go", { key: "d" }), { kind: "pass" });
});

test("router: every surface selector is covered by a route table", () => {
  for (const [surface] of router.ROUTER_SURFACE_SELECTORS) assert.ok(router.ROUTES[surface].length > 0, surface);
});
