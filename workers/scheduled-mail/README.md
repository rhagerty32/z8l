# z8l scheduled mail

The live scheduler is the Supabase Edge Function `scheduled-mail`. This folder keeps the rules and their tests. The Cloudflare Worker is no longer the path the app calls.

Queues Gmail draft sends by `draftId` and `sendAt`. Mail bodies and attachments stay on the Mac in a Gmail draft. Supabase stores scheduling metadata and a refresh token.

## Setup

Deploy and secrets for the live path are in `supabase/README.md` under Scheduled send. The steps below are the old Cloudflare Worker. The app does not call it.

## Cloudflare Worker (unused)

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
npx wrangler secret put REVIEW_LINK_SECRET     # signs reviewer Send early / Hold links
```

`REVIEW_LINK_SECRET` is only required for the preview buttons. Without it, reviewers can still reply `hold` or `send`.

4. Deploy:

```bash
cd workers/scheduled-mail
npm install
npm test
npm run deploy
```

The worker exposes `POST /schedule`, `GET /schedule/:id`, `PATCH /schedule/:id`, and `DELETE /schedule/:id` (ingest key required). Reviewer links are `GET /r/:token` (confirm page; does not vote) and `POST /r/:token` (records the vote). A `*/2 * * * *` UTC cron sends due drafts via `users/me/drafts/send`, skips `state: "on_hold"`, and reads preview threads for `hold` / `send` replies. KV still stores ids and flags only, never message content. Existing Send later rows omit the new fields and keep working.

The public origin (`SCHEDULE_WORKER_URL` in `desktop/.env`) is what action links use. Set that to the deployed `*.workers.dev` URL before sending a review.

## Electron wiring

In `desktop/.env` (see `desktop/.env.example`):

- `SCHEDULE_WORKER_URL` — deployed worker origin, e.g. `https://z8l-scheduled-mail.<account>.workers.dev`
- `SCHEDULE_INGEST_KEY` — same value as worker `INGEST_KEY`

When both are set, the composer shows **Send later**. The main process creates a Gmail draft locally, then `POST`s `{ draftId, sendAt, refreshToken }` to `$SCHEDULE_WORKER_URL/schedule`.

## API

`POST /schedule`

- Auth: `Authorization: Bearer <INGEST_KEY>` or `X-Ingest-Key: <INGEST_KEY>`
- Body: `{ "draftId": "...", "sendAt": "2026-08-30T18:00:00.000Z", "refreshToken": "..." }`
- Optional `idempotencyKey` (one client key per draft and version). A second POST with the same key returns the existing row (`replay: true`) and does not create another schedule. The key is an id, stored only as a KV index, not message content.
- `sendAt` may also be unix milliseconds.
- Rejects message bodies (`raw`, `body`, `text`, etc.).

`DELETE /schedule/:id` — cancel a queued row (same auth).

`GET /schedule/:id` — the row without `refreshToken`.

`PATCH /schedule/:id` — `sendAt`, `state` (`scheduled` or `on_hold`), `previewThreadIds`, `reviewerEmails`, `version` (clears votes), `resetVotes`, `releaseNow`, `quietHours`. Optional `label` is used only to mint new action links and is not stored. An empty `reviewerEmails` list on a review row turns it into `kind: "send_later"` at the same `sendAt`.

Review rows may include `kind: "review"`, `reviewerEmails`, `senderEmail`, `version`, `untilApproved`, and `quietHours`. `untilApproved` omits `sendAt`. A short `label` may be sent so the confirm page can name the email; it is not written to KV.

`GET /r/:token` shows a confirm page and does not vote. `POST /r/:token` records Send early or Hold. Tokens are HMAC-signed with `REVIEW_LINK_SECRET`, single use, and tied to one reviewer and one version.
