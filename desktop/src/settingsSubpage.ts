import { useCallback } from "react";
import { actions, decodeSettingsSubpage, useAppSelector, type SettingsSection } from "./store";

/**
 * A Settings section's drill-in page, backed by the store instead of local
 * state so view history can record it: mouse back from a plugin detail (or a
 * Labs experiment, a Compose editor, …) returns to that section's list, and
 * forward reopens the detail. The on-screen back button writes the same
 * value, so both paths stay in step.
 */
export function useSettingsSubpage<T extends string>(
  section: SettingsSection,
): [T | null, (next: T | null) => void] {
  const page = useAppSelector((s) => decodeSettingsSubpage(s.settingsSubpage, section) as T | null);
  const setPage = useCallback(
    (next: T | null) => actions().setSettingsSubpage(section, next),
    [section],
  );
  return [page, setPage];
}
