# Jev in z8l

Unread messages in an open thread can be classified with [Jev](https://www.jevtypesafeai.com/docs) (TypeSafe System One) for tone, priority, and whether a reply is needed.

## What you see

Opening a thread snapshots which messages are unread (Gmail’s per-message `UNREAD` label, kept on `Message.unread`). Those messages are classified. Read messages stay on their original timeline indexes. Confident unread messages trade places inside the slots they already occupy, highest rank first. A chronological toggle puts them back.

Each confident classification draws a tone chip on the message header. Priority “today” or “needs reply now” also gets a quiet left accent. Low confidence hides the chip and leaves that message where it was.

The Prioritized / Chronological choice is stored in `z8l.threadUnreadOrder`. Turning Jev off is `z8l.jevEnabled` (Settings → Plugins).

## Key handling

The Electron **main** process owns the API key and every HTTP call. The renderer only sends message text and receives insights. The key is never hardcoded and never committed.

Lookup order:

1. In-app Settings secret store (Settings → Plugins → Jev). Saved with Electron `safeStorage` at `jev-token.bin` under the app data directory.
2. `process.env.TYPESAFE_API_KEY`
3. `process.env.JEV_API_KEY`

`desktop/.env` is gitignored. On startup, names that are not already in the environment are loaded from that file, so a local `TYPESAFE_API_KEY=` line becomes `process.env.TYPESAFE_API_KEY`. It is not a fourth source. A saved Settings key still wins over both env vars, and `TYPESAFE_API_KEY` wins over `JEV_API_KEY`.

No key: classification is skipped, the thread stays chronological, and the header offers a Jev key hint. Mail still opens.

## Request

One `POST https://api.typesafe.ai/v1/systemone` per message, model pinned to `jev-1.13.0`.

State is plain text only: `From`, `Subject`, and a body excerpt. HTML is stripped, quoted lines and signatures are dropped, and the excerpt is capped at 4,000 characters.

Questions:

| id | type | meaning |
| --- | --- | --- |
| `tone` | choice | calm, neutral, frustrated, urgent, angry, positive |
| `priority` | score | can wait → this week → today → needs reply now |
| `needs_reply` | noul | should the user reply (0–1) |

At most three calls run at once. HTTP 429 waits on `Retry-After` or an exponential backoff. If the network fails, cached insights still return and the thread does not block.

Skipped: messages you sent, empty excerpts, and cache hits.

## Rank and cache

Sort rank stays in z8l:

`rank = 0.55 * normalize(priority) + 0.30 * needs_reply + 0.15 * toneWeight`

`normalize` maps the score onto 0–1 across the four priority levels. Tone weights are angry 1, urgent 0.85, frustrated 0.7, neutral 0.4, calm 0.25, positive 0.2.

Insights are cached in `jev-insights.json` next to the mail store, keyed by message id. A hit requires the same body hash. Editing the excerpt misses and classifies again. Choice or score confidence below 0.45 is stored but not shown and not used for reordering.

IPC:

- `z8l:jev-status` / `z8l:jev-set-key`
- `z8l:jev-cached` — cache only
- `z8l:jev-classify` — cache, then network for misses

## Verify

```bash
cd desktop
npm run test:jev
npm run test:electron
```

UI, without a key (chronological, Jev key hint, no chips):

```bash
cd desktop
Z8L_UI_PREVIEW=1 npm run web
# or: npm run preview:ui
# open http://localhost:5173/?jev=off
```

Open the Q4 offsite thread. The header shows **Add API key** because that thread has unread messages and no key is configured. Settings → Plugins is where the key and the enable switch live.

UI preview with sample chips (no Electron key):

```bash
cd desktop
Z8L_UI_PREVIEW=1 npm run web
# default ?jev=on — tone chips + Prioritized / Chronological
# ?jev=pending — soft classifying chips
# ?jev=off — unconfigured key hint
```

With a key, the same thread classifies o6, o8, and o9. **Prioritized** reorders those unread slots when confidence is high. **Chronological** restores send order. Quit and reopen: cached insights return without another call until the body changes.
