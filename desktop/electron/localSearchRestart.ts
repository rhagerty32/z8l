/**
 * Exit handling for the local-search utility process, kept pure so the
 * model-switch race is testable without Electron.
 *
 * A Labs model switch stops the running indexer and spawns its replacement
 * only once that specific process exits — two indexers must never hold the
 * index at once. An older process can still be exiting at that moment
 * (e.g. stopped for an account change, replaced immediately); its exit
 * must not be mistaken for the switch target's, or the replacement spawns
 * while the switch target is still alive and the two overlap.
 */
export type SearchExitAction =
  /** Not the current process and not the switch target: ignore entirely. */
  | "ignore"
  /** The switch target exited and no replacement is running: spawn it now. */
  | "spawn-replacement"
  /** The switch target exited but a replacement already runs: leave it alone. */
  | "already-replaced"
  /** The current process exited on its own: normal crash/backoff handling. */
  | "current-exited";

export function searchExitAction<P>(input: {
  exited: P;
  current: P | null;
  /** The specific process a model switch is waiting on, if any. */
  restartAfterExitFor: P | null;
}): SearchExitAction {
  const { exited, current, restartAfterExitFor } = input;
  if (restartAfterExitFor !== null && exited === restartAfterExitFor) {
    return current !== null && current !== exited ? "already-replaced" : "spawn-replacement";
  }
  if (exited === current) return "current-exited";
  return "ignore";
}
