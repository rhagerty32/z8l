/// <reference types="vite/client" />

import type { DesktopAPI } from "./desktopApi";

export {};

declare global {
  interface Window {
    z8l?: DesktopAPI;
  }
}
