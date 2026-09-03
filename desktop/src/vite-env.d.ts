/// <reference types="vite/client" />

import type { DesktopAPI } from "./desktopApi";

export {};

interface ImportMetaEnv {
  readonly Z8L_UI_PREVIEW?: boolean | string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare global {
  interface Window {
    z8l?: DesktopAPI;
  }
}
