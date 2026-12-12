import type { BrowserWindow } from "electron";
import { sendToWebContents } from "./ipcSend.js";
import { swallowedEditorKey } from "./swallowedEditorKey.js";

/** Hand Option+Up and Option+Down to the page. The keymap there decides the action. */
export function attachEditorKeyBridge(win: BrowserWindow): void {
  if (process.platform !== "darwin") return;
  win.webContents.on("before-input-event", (event, input) => {
    const swallowed = swallowedEditorKey({
      type: input.type,
      key: input.key,
      alt: input.alt,
      meta: input.meta,
      control: input.control,
      shift: input.shift,
      repeat: input.isAutoRepeat,
    });
    if (!swallowed) return;
    event.preventDefault();
    sendToWebContents(win.webContents, "z8l:editor-key", swallowed);
  });
}
