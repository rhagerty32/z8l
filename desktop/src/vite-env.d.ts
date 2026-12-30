/// <reference types="vite/client" />

import type { DesktopAPI } from "./desktopApi";

export {};

interface ImportMetaEnv {
  readonly Z8L_UI_PREVIEW?: boolean | string;
  readonly Z8L_SEND_LOG?: boolean | string;
  readonly VITE_Z8L_VERSION?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare global {
  interface Window {
    z8l?: DesktopAPI;
  }
}
