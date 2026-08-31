# z8l scheduled mail worker

Queues Gmail draft sends by `draftId` and `sendAt`. Mail bodies and attachments stay on the Mac in a Gmail draft; KV only stores scheduling metadata and a refresh token.

## Setup

1. Create a KV namespace and note its id:

```bash
cd workers/scheduled-mail
npm install
npx wrangler kv namespace create SCHEDULED_MAIL
```

2. Put the namespace id in `wrangler.toml` (`[[kv_namespaces]].id`).

3. Set secrets (same Google OAuth client as `desktop/.env`):

```bash
npx wrangler secret put INGEST_KEY
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET   # if your Desktop client has one
```

4. Deploy:

```bash
npm run deploy
```

The worker exposes `POST /schedule` (ingest key required) and runs a `*/2 * * * *` UTC cron to send due drafts via `users/me/drafts/send`.

## Electron wiring

In `desktop/.env` (see `desktop/.env.example`):

- `SCHEDULE_WORKER_URL` — deployed worker origin, e.g. `https://z8l-scheduled-mail.<account>.workers.dev`
- `SCHEDULE_INGEST_KEY` — same value as worker `INGEST_KEY`

When both are set, the composer shows **Send later**. The main process creates a Gmail draft locally, then `POST`s `{ draftId, sendAt, refreshToken }` to `$SCHEDULE_WORKER_URL/schedule`.

## API

`POST /schedule`

- Auth: `Authorization: Bearer <INGEST_KEY>` or `X-Ingest-Key: <INGEST_KEY>`
- Body: `{ "draftId": "...", "sendAt": "2026-08-30T18:00:00.000Z", "refreshToken": "..." }`
- `sendAt` may also be unix milliseconds.
- Rejects message bodies (`raw`, `body`, `text`, etc.).

`DELETE /schedule/:id` — cancel a queued row (same auth).
