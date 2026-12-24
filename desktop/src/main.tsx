import { createRoot } from "react-dom/client";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./keyRouter";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { TooltipProvider } from "./components/ui/tooltip";
import { startGmailDraftSync } from "./gmailDraftSync";
import { boot } from "./store";
import { startInviteAccess } from "./invites/inviteAccess";
import { startShortcutBridge } from "./shortcutBridge";
import { startDisplayPortrait } from "./verticalSession";
import { startSettingsSyncClient } from "./settingsSyncApply";
import { preloadLazyViews } from "./components/lazyViews";
import "./theme";
import "./chrome";
import "./appPrefs";
import "./index.css";
import "./invites/invites.css";
import "./smartCards/smartcards.css";
import "./esign/esign.css";
import { initScrollFade } from "./scrollFade";
import { installUnclaimedOsFileDrop } from "./attachmentDrop";
import { installOsFileDragGuard } from "./localFileDrop";
import { installProfile } from "./profile";
import { installGridPinch } from "./gridPinch";
import { schedulePosthogInit } from "./lib/posthog";

initScrollFade();
installOsFileDragGuard();
installUnclaimedOsFileDrop();
installProfile();
installGridPinch();

void boot();
startGmailDraftSync();
startInviteAccess();
startShortcutBridge();
startDisplayPortrait();
startSettingsSyncClient();

createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <TooltipProvider>
      <App />
    </TooltipProvider>
  </ErrorBoundary>,
);

schedulePosthogInit();

// Settings, Slack, HubSpot and the viewers are separate chunks. Fetch them once the first
// screen has painted so their first open is instant without costing startup time.
window.addEventListener(
  "load",
  () => {
    const idle = window.requestIdleCallback ?? ((callback: () => void) => window.setTimeout(callback, 0));
    window.setTimeout(() => idle(preloadLazyViews), 1500);
  },
  { once: true },
);
