/**
 * Timestamped send-pipeline log for the renderer, gated on Z8L_SEND_LOG=1
 * at build/dev-server start (baked in by vite.config.ts, like
 * Z8L_UI_PREVIEW). Same line shape as the main process (electron/sendOutbox.ts)
 * so renderer, IPC, outbox, and UI-settle stages interleave in one capture:
 *   [z8l-send] t=2026-12-29T22:00:00.000Z stage=renderer.enqueue.durable id=m1
 */
// import.meta.env is undefined under node --test; vite replaces the
// literal below at build/dev time, so keep the exact expression.
const SEND_LOG = (() => {
  try {
    return import.meta.env.Z8L_SEND_LOG === true;
  } catch {
    return false;
  }
})();

export function sendLog(
  stage: string,
  fields: Record<string, string | number | boolean | undefined> = {},
): void {
  if (!SEND_LOG) return;
  const parts = [`[z8l-send] t=${new Date().toISOString()} stage=${stage}`];
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) parts.push(`${key}=${value}`);
  }
  console.info(parts.join(" "));
}
