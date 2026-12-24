import { preloadAttachmentPreview } from "./AttachmentViews";
import { preloadInlineImageViewer } from "./InlineImageZoom";
import { lazyView } from "./lazyView";
import { preloadSlackSend } from "./SlackHeaderButton";

/**
 * Surfaces that open on demand. Each lives in its own chunk, so startup parses none of them.
 * `preloadLazyViews` fetches them once the first screen is up, so the first open is instant too.
 */
export const SettingsModal = lazyView(() => import("./SettingsModal"), "SettingsModal");
export const ComposerHubSpotMenu = lazyView(() => import("./ComposerHubSpotMenu"), "ComposerHubSpotMenu");
export const RawHtmlViewer = lazyView(() => import("./RawHtmlViewer"), "RawHtmlViewer");
export const HtmlPreviewModal = lazyView(() => import("./RawHtmlViewer"), "HtmlPreviewModal");
export const ParserFlagModal = lazyView(() => import("./ParserFlagModal"), "ParserFlagModal");
export const SpacesView = lazyView(() => import("./spaces/SpacesView"), "SpacesView");
export const ContactPage = lazyView(() => import("./ContactPage"), "ContactPage");

export function preloadLazyViews(): void {
  for (const preload of [
    SettingsModal.preload,
    ComposerHubSpotMenu.preload,
    RawHtmlViewer.preload,
    HtmlPreviewModal.preload,
    ParserFlagModal.preload,
    SpacesView.preload,
    ContactPage.preload,
    preloadSlackSend,
    preloadAttachmentPreview,
    preloadInlineImageViewer,
  ]) {
    void preload().catch(() => {});
  }
}
