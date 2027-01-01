import { useRef } from "react";
import { useAppSelector } from "../store";
import { preloadAttachmentPreview } from "./AttachmentViews";
import { preloadInlineImageViewer } from "./InlineImageZoom";
import { lazyView } from "./lazyView";
import { preloadSlackSend } from "./SlackHeaderButton";

/**
 * Surfaces that open on demand. Each lives in its own chunk, so startup parses none of them.
 * `preloadLazyViews` fetches them once the first screen is up, so the first open is instant too.
 */
const SettingsModalView = lazyView(() => import("./SettingsModal"), "SettingsModal");
export const ComposerHubSpotMenu = lazyView(() => import("./ComposerHubSpotMenu"), "ComposerHubSpotMenu");
export const DrivePickerModal = lazyView(() => import("./DrivePickerModal"), "DrivePickerModal");
export const RawHtmlViewer = lazyView(() => import("./RawHtmlViewer"), "RawHtmlViewer");
export const HtmlPreviewModal = lazyView(() => import("./RawHtmlViewer"), "HtmlPreviewModal");
export const SpacesView = lazyView(() => import("./spaces/SpacesView"), "SpacesView");
export const ContactPage = lazyView(() => import("./ContactPage"), "ContactPage");
export const HubSpotEmailsPage = lazyView(() => import("./HubSpotEmailsPage"), "HubSpotEmailsPage");
export const GoHighLevelPage = lazyView(() => import("./GoHighLevelPage"), "GoHighLevelPage");

/**
 * Settings host: renders nothing until first open (so the chunk stays out of
 * startup), then keeps the modal mounted hidden between opens. Reopening is
 * therefore a style flip, not a remount of the shell, sidebar and General.
 */
export function SettingsModal() {
  const open = useAppSelector((s) => s.settingsOpen);
  const everOpened = useRef(false);
  if (open) everOpened.current = true;
  if (!everOpened.current) return null;
  return <SettingsModalView open={open} />;
}

export function preloadLazyViews(): void {
  // Settings first and immediately: it is the surface most likely to be opened
  // next, and its chunk now carries only the shell + General. Once it lands,
  // its sections preload one per idle slice. Everything else waits for idle.
  void SettingsModalView.preload()
    .then(() => import("./settingsSections"))
    .then((module) => module.preloadSettingsSections())
    .catch(() => {});
  const idle =
    window.requestIdleCallback ?? ((callback: () => void) => window.setTimeout(callback, 50));
  // One chunk per idle slice, not the whole burst at once: preloading must
  // never compete with the first interactions after launch.
  const queue = [
    ComposerHubSpotMenu.preload,
    DrivePickerModal.preload,
    RawHtmlViewer.preload,
    HtmlPreviewModal.preload,
    SpacesView.preload,
    ContactPage.preload,
    HubSpotEmailsPage.preload,
    GoHighLevelPage.preload,
    preloadSlackSend,
    preloadAttachmentPreview,
    preloadInlineImageViewer,
  ];
  const next = () => {
    const preload = queue.shift();
    if (!preload) return;
    void preload()
      .catch(() => {})
      .finally(() => idle(next));
  };
  idle(next);
}
