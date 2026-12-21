import { createContext } from "react";

/**
 * Docked attachment preview: inside a thread pane the preview is a modal
 * over the entire app, like the plugin modals — full-window scrim, centered
 * card — with the composer dock raised above the scrim so a reply can be
 * drafted while the attachment stays open. Thread provides the stage element
 * to portal into and hears when a preview opens, for the composer settle
 * animation. Surfaces without a provider (search, Spaces, compose-new) keep
 * the window modal viewer.
 */
export type PreviewDock = {
  /** The thread stage element the preview layer portals into. */
  container: HTMLElement | null;
  /** Report a preview opening/closing in this pane. */
  setOpen: (open: boolean) => void;
};

export const PreviewDockContext = createContext<PreviewDock | null>(null);

/**
 * Whether the preview's global key handler (Esc, find, pager arrows) owns a
 * keydown. Modal: always, as before. Docked: only while focus is inside the
 * preview — focus switching is click-only, and keys aimed at the composer (or
 * anywhere else) behave exactly as they do with no preview open.
 */
export function previewOwnsKey(docked: boolean, insidePreview: boolean): boolean {
  return !docked || insidePreview;
}

/** The modal traps Tab inside the viewer. Docked, Tab keeps its natural order. */
export function previewTrapsTab(docked: boolean): boolean {
  return !docked;
}

/**
 * Whether closing hands focus back to the opener. Modal: always. Docked: only
 * when focus is in the preview (or nowhere) — if the user clicked into the
 * composer to draft, closing the preview must not steal focus back.
 */
export function shouldRestorePreviewFocus(
  docked: boolean,
  focusInsidePreview: boolean,
  focusIsBody: boolean,
): boolean {
  return !docked || focusInsidePreview || focusIsBody;
}

/**
 * Clicking the docked preview focuses it (so Esc/arrows/zoom keys work), unless
 * the click landed on something interactive or selectable, which keeps its own
 * behavior.
 */
export function previewMouseDownFocuses(interactive: boolean): boolean {
  return !interactive;
}
