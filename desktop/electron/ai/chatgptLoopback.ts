import http from "node:http";
import crypto from "node:crypto";
import { AiProviderError } from "./types.js";

const SIGN_IN_MS = 10 * 60 * 1000;

export type LoopbackPending = {
  redirectUri: string;
  url: URL;
  finish: (ok: boolean, message: string) => void;
};

export type LoopbackListener = {
  redirectUri: string;
  wait: (signal?: AbortSignal) => Promise<LoopbackPending>;
  close: () => Promise<void>;
};

function page(ok: boolean, message: string, nonce: string): string {
  const title = ok ? "You’re signed in" : "Sign-in didn’t finish";
  return `<!doctype html><html><head><meta charset="utf-8"><title>z8l</title>
<meta name="referrer" content="no-referrer">
<style>body{font:15px/1.45 system-ui,sans-serif;margin:48px auto;max-width:28rem;color:#111;padding:0 20px}p{color:#444}</style>
</head><body>
<h1>${title}</h1>
<p>${message}</p>
<script nonce="${nonce}">window.close()</script>
</body></html>`;
}

export function startLoopback(): Promise<LoopbackListener> {
  return new Promise((resolve, reject) => {
    const server = http.createServer();
    server.once("error", () => {
      reject(new AiProviderError("unknown", "Could not start the local sign-in callback.", "Try again."));
    });
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new AiProviderError("unknown", "Could not start the local sign-in callback.", "Try again."));
        return;
      }
      const redirectUri = `http://127.0.0.1:${address.port}/auth/callback`;
      let used = false;
      let waiter: ((value: LoopbackPending) => void) | null = null;
      let queued: LoopbackPending | null = null;

      const take = (value: LoopbackPending) => {
        if (waiter) waiter(value);
        else queued = value;
      };

      server.on("request", (request, response) => {
        const url = new URL(request.url ?? "/", redirectUri);
        if (request.method !== "GET" || url.pathname !== "/auth/callback") {
          response.writeHead(404).end();
          return;
        }
        if (used) {
          response.writeHead(410).end("Sign-in is no longer active.");
          return;
        }
        used = true;
        const finish = (ok: boolean, message: string) => {
          if (response.writableEnded) return;
          const nonce = crypto.randomBytes(16).toString("hex");
          response.writeHead(200, {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
            "referrer-policy": "no-referrer",
            "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'`,
            "x-content-type-options": "nosniff",
          });
          response.end(page(ok, message, nonce));
        };
        take({ redirectUri, url, finish });
      });

      resolve({
        redirectUri,
        wait(signal) {
          if (queued) {
            const value = queued;
            queued = null;
            return Promise.resolve(value);
          }
          return new Promise((res, rej) => {
            const timer = setTimeout(() => {
              rej(new AiProviderError("unknown", "ChatGPT sign-in timed out.", "Start again when you’re ready."));
            }, SIGN_IN_MS);
            timer.unref?.();
            const onAbort = () => {
              clearTimeout(timer);
              rej(new AiProviderError("unknown", "Sign-in cancelled.", "Start again when you’re ready."));
            };
            if (signal?.aborted) {
              onAbort();
              return;
            }
            signal?.addEventListener("abort", onAbort, { once: true });
            waiter = (value) => {
              clearTimeout(timer);
              signal?.removeEventListener("abort", onAbort);
              res(value);
            };
          });
        },
        close() {
          return new Promise((done) => {
            server.closeAllConnections?.();
            server.close(() => done());
          });
        },
      });
    });
  });
}
