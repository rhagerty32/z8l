import { getAppPrefs, setInspectorOpen } from "./appPrefs";
import { focusMailSurface } from "./surfaceFocus";

/** Move focus into the inspector, opening the pane first when it is hidden. */
export function requestInspectorFocus() {
  const hidden = !getAppPrefs().inspectorOpen;
  if (hidden) setInspectorOpen(true);
  const focus = () => focusMailSurface("inspector");
  if (!hidden) {
    focus();
    return;
  }
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(focus);
  });
}

/** Focus the inspector, then run a row command once the pane is on screen. */
export function dispatchInspectorCommand(key: string) {
  requestInspectorFocus();
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      window.dispatchEvent(new CustomEvent("z8l-inspector-command", { detail: key }));
    });
  });
}
