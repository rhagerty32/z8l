import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./keyRouter";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { TooltipProvider } from "./components/ui/tooltip";
import { boot } from "./store";
import { startShortcutBridge } from "./shortcutBridge";
import "./theme";
import "./chrome";
import "./appPrefs";
import "./index.css";
import { initScrollFade } from "./scrollFade";

initScrollFade();

void boot();
startShortcutBridge();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <TooltipProvider>
        <App />
      </TooltipProvider>
    </ErrorBoundary>
  </StrictMode>,
);
