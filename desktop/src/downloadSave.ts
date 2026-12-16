import { desktopAPI } from "./desktopApi";

type Waiter = { filename: string; resolve: (path: string | null) => void };

const waiters: Waiter[] = [];
let listening = false;

function namesMatch(wanted: string, got: string): boolean {
  return wanted === got || wanted.toLowerCase() === got.toLowerCase();
}

function ensureListen(): void {
  if (listening) return;
  const api = desktopAPI();
  if (!api?.onDownloadSaved) return;
  listening = true;
  api.onDownloadSaved((payload) => {
    const index = waiters.findIndex((waiter) => namesMatch(waiter.filename, payload.filename));
    const waiter = index >= 0 ? waiters.splice(index, 1)[0] : waiters.shift();
    waiter?.resolve(payload.path || null);
  });
}

/** Start the browser save, then the path the main process wrote. Null when the save fails. */
export function saveDownloadedFile(src: string, filename: string): Promise<string | null> {
  const name = filename.trim() || "download";
  ensureListen();
  const pending = new Promise<string | null>((resolve) => {
    const waiter: Waiter = { filename: name, resolve };
    waiters.push(waiter);
    window.setTimeout(() => {
      const index = waiters.indexOf(waiter);
      if (index < 0) return;
      waiters.splice(index, 1);
      resolve(null);
    }, 30_000);
  });
  const link = document.createElement("a");
  link.href = src;
  link.download = name;
  link.rel = "noreferrer";
  link.click();
  return pending;
}

export function revealDownloadedFile(filePath: string): Promise<boolean> {
  const api = desktopAPI();
  if (!api?.showInFolder) return Promise.resolve(false);
  return api.showInFolder(filePath);
}
