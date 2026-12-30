import assert from "node:assert/strict";
import test from "node:test";
import { searchExitAction } from "./localSearchRestart.js";

test("a model switch restarts only when the process being replaced exits", () => {
  const stale = { pid: 1 }; // stopped for an account change, still exiting
  const target = { pid: 2 }; // running indexer the switch is replacing
  // The stale process exits first: it must not trigger the replacement
  // while the target is still alive (that overlap is the bug).
  assert.equal(
    searchExitAction({ exited: stale, current: null, restartAfterExitFor: target }),
    "ignore",
  );
  // The target itself exits: now the replacement may take the index.
  assert.equal(
    searchExitAction({ exited: target, current: null, restartAfterExitFor: target }),
    "spawn-replacement",
  );
});

test("an exit never spawns a second indexer beside a running replacement", () => {
  const target = { pid: 2 };
  const replacement = { pid: 3 };
  assert.equal(
    searchExitAction({ exited: target, current: replacement, restartAfterExitFor: target }),
    "already-replaced",
  );
});

test("ordinary exits keep crash handling; stale exits are ignored", () => {
  const current = { pid: 4 };
  const stale = { pid: 5 };
  assert.equal(
    searchExitAction({ exited: current, current, restartAfterExitFor: null }),
    "current-exited",
  );
  assert.equal(
    searchExitAction({ exited: stale, current, restartAfterExitFor: null }),
    "ignore",
  );
  assert.equal(
    searchExitAction({ exited: stale, current: null, restartAfterExitFor: null }),
    "ignore",
  );
});
