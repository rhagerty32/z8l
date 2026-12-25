import assert from "node:assert/strict";
import test from "node:test";

const store = new Map<string, string>();
try {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    },
  });
} catch {
  // Another suite already installed a localStorage mock.
}

const { claimLegacyStorage, localStateAccount, scopedStorageKey, setLocalStateAccount } =
  await import("./localStateAccount.ts");

test("local state keys scope to the signed-in account and legacy values claim once", () => {
  setLocalStateAccount(null);
  assert.equal(scopedStorageKey("z8l.snoozes"), "z8l.snoozes");
  store.set("z8l.snoozes", "legacy-a");
  setLocalStateAccount("A@Example.com");
  assert.equal(localStateAccount(), "a@example.com");
  assert.equal(scopedStorageKey("z8l.snoozes"), "z8l.snoozes:a@example.com");
  claimLegacyStorage("z8l.snoozes");
  assert.equal(store.get("z8l.snoozes:a@example.com"), "legacy-a");
  assert.equal(store.has("z8l.snoozes"), false);
  // The next account does not inherit the claimed legacy value.
  setLocalStateAccount("b@example.com");
  claimLegacyStorage("z8l.snoozes");
  assert.equal(store.has("z8l.snoozes:b@example.com"), false);
  setLocalStateAccount(null);
});
