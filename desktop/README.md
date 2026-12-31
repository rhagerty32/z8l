# z8l desktop

z8l is a Gmail client for your Mac that turns every thread into one calm conversation and keeps your mail on your machine.

## Run

You already have **Node 20+**. Nothing else to install besides npm packages:

```bash
cd desktop
npm install
npm run dev
```

That compiles the Electron main process, starts Vite, and opens a real **Electron** window. UI changes hot-reload in place. Edits under `electron/` rebuild and relaunch the window automatically. The app boots into the mailbox (no splash). Sample mail is on by default; switch to Gmail in **Settings → Accounts**.

`npm start` builds the UI and opens Electron against the production files (no Vite).

Release builds are published from a `v*` tag. See **Cut a release** in the repo README. The tag build bakes the Google client ID, Supabase URL, anon key, and Slack client ID into the app. Slack’s secret and the schedule ingest key stay in Supabase. On a release build, **Settings → General → Updates → Check for updates** downloads the latest GitHub Release and relaunches.

## UI preview (nightly polish)

For login-free UI work — inbox, thread, compose, settings, and empty states — without Google OAuth or Gmail traffic:

```bash
cd desktop
npm install
Z8L_UI_PREVIEW=1 npm run dev
```

Or use the shortcut:

```bash
npm run preview:ui
```

`Z8L_UI_PREVIEW=1` keeps Google sign-in, OAuth, and Gmail sync off. The mailbox stays empty. Sends stay local in the UI.

`npm run web` with the same env flag serves the renderer in a browser tab at http://localhost:5173 (no Electron shell).

### Checks and bundle size

```bash
npm run typecheck   # renderer and Electron main
npm test            # every *.test.ts in src/ and electron/
npm run build
npm run size        # fails if the build outgrows bundle-budget.json
```

CI runs the same four steps on pull requests and pushes to `main` (`.github/workflows/ci.yml`).

The preview switch is a build-time flag. A normal build folds `Z8L_UI_PREVIEW` to `false` and drops the preview seeds from `src/uiPreview.ts`. Build with `Z8L_UI_PREVIEW=1` (or use `npm run preview:ui` / `npm run web`) to keep them. Settings, the Slack send popover, the HubSpot menu, and the attachment and raw HTML viewers are separate chunks (see `src/components/lazyViews.tsx`). Add new heavy, on-demand surfaces the same way with `lazyView()`.

### Tonight's polish (bot/nightly-ui)

- Shared empty / loading / error surfaces with a quiet mark, title, and real actions
- Settings callouts and empty wells instead of leftover one-liners
- List titles, preview banner, and chrome pulse read as product chrome, not stamps
- Focus rings and form inputs share one clay accent treatment
- Slack Send and command-palette empties match the same hierarchy
- Nav section labels, account dock, and clay selected marks
- Thread list timestamps, hover fade, and header counts
- Composer clay send + focus ring; settings and command palette type/chrome aligned to the same scale
- Thread reading pane: quieter bubbles/timestamps, tokenized attachment chips, and date kickers
- Person cards and inspector people/files rows (hover, type, flattened file tiles)
- Remind-later dialog and chrome find bar density/hierarchy
- General preferences: Slack-grade switches, quieter empties, denser lists/add-rows
- Labels list grouping and a finished delete confirm
- Appearance: Slack-grade switches, color-mode preview cards, segmented density, denser thread studio
- Keyboard shortcuts, Signature, and Slash commands: Slack-grade switches/segments, grouped lists, listening pill, clay primary Add
- Composer: new-message sheet (fields + body, no empty void), kicker labels, avatar chips, compact typeahead, clay Send, pending attach strip, quieter prompts
- Action chrome: context menus with icons/keycaps/clay checks, later pickers with sectioned presets, waiting Done chip, thread overflow
- Vacant workspace: mailbox / reading-pane / inspector empties as clay wells with kickers, stronger titles, and ⌘ keycaps on compose
- Open thread: conversation kicker + clay header actions, well-style bubbles/timestamps, find bar kicker/count, populated inspector wells
- Conversation list and pin grid: unread/read hierarchy, clay selected wash, denser pin tiles
- Attachment preview overlay: quieter filename hierarchy, clay chips, Esc keycap, well-style loading/error body
- Person profile popover: profile kicker, details/files wells, finished empty, mute as inspector chip
- Composer chrome: clay formatting well, size and color menus, send bar with Mac keycaps, and attachment/markdown prompts

## Google OAuth (live Gmail)

Create a **Desktop** OAuth client in Google Cloud Console. Do not use iOS or Web client types.

1. In [Google Cloud Console](https://console.cloud.google.com/) enable **Gmail API** and **People API**.
2. Configure the OAuth consent screen. While it is in Testing, add your Gmail address as a test user.
3. Add the same scopes as the Mac app:
   - `openid`, `email`, `profile`
   - `https://www.googleapis.com/auth/gmail.modify`
   - `https://www.googleapis.com/auth/gmail.settings.basic`
   - `https://www.googleapis.com/auth/contacts.readonly`
   - `https://www.googleapis.com/auth/contacts.other.readonly`

   Sign-in asks for exactly these, for every user. Gmail push uses the same `gmail.modify` scope; it does not ask for Pub/Sub.

   `gmail.settings.basic` lets z8l read and write Gmail filters and list verified forwarding addresses. Accounts that signed in before this scope was added can reconnect from **Settings → Filters & forwarding**.

   These are the narrowest scopes that cover every feature. `gmail.modify` is the smallest Gmail scope that can archive, label, trash, draft, and send; `gmail.settings.basic` covers filters and forwarding; the two contacts scopes feed name and photo lookup; `profile` is the account name and picture.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**
   - Application type: **Desktop app** (not iOS, not Web)
5. Copy `desktop/.env.example` to `desktop/.env` and paste the client ID:

```
GOOGLE_CLIENT_ID=1234567890-abcdef.apps.googleusercontent.com
```

Do not commit `.env`. Desktop clients allow loopback redirects (`http://127.0.0.1:<port>/oauth2redirect`) automatically; you do not register a Web redirect URI.

Some older Desktop clients also show a client secret. PKCE does not require it; set `GOOGLE_CLIENT_SECRET` only if token exchange fails without it.

Then **Settings → Accounts → Gmail → Connect Google**. Sign-in opens your system browser and returns to z8l over a local loopback port.

Tokens and plugin keys are encrypted with Electron `safeStorage` (macOS Keychain) under `~/Library/Application Support/z8l-desktop/`. That folder stays in place across restarts and updates. Plugin settings that are not secrets stay in the prefs mirror so an update cannot wipe them. Mail is a SQLite file, `mail.sqlite`, in that same folder: one row per person, thread, and message, so a change rewrites those rows. An older `mail.json` is imported once and removed on the following launch. Legacy Postgres data at `~/Library/Application Support/z8l/` is left alone.

## Gmail push

When the build has the relay's two public values (`Z8L_SUPABASE_URL`, `Z8L_SUPABASE_ANON_KEY`), signing in with Google is enough. New mail shows up in a second or two. Without those values the app checks Gmail's `history.list` once a minute, and that is a fully supported mode.

```
Gmail --users.watch--> Pub/Sub topic --push--> Supabase Edge Function --> private Realtime channel <-- z8l
```

A notification only says "mailbox changed, newest historyId is N". z8l answers with one `history.list` (2 quota units) from the historyId it already holds, and skips even that when N is not newer than what it has. `users.watch` is renewed every 24 hours (and at startup when the saved watch is older than a day, expired, for another topic, or has under 2 days left). Notifications can be late or lost, so the slow poll stays on and drops to every 2 minutes while push is connected. A stale or invalid historyId (404) triggers one full resync, at most once per 10 minutes, doubling up to 2 hours; a change set bigger than a full sync (more than 120 threads) is handled the same way.

- The app calls `gmail-register` with its Google token and gets a one-hour JWT plus an opaque channel id (an HMAC of the address with a server secret). It joins `gmail:<id>` as a **private** Realtime channel; the RLS policy lets that JWT receive only its own channel.
- Typing bubbles use that same socket. Opening a thread calls `typing-join` with the thread's Message-IDs and joins `type:<opaque id>` rooms. While a reply has text, the app broadcasts "typing" there. Anyone with the message sees it, on any network. No extra env vars. Gmail thread ids are not used: they differ per mailbox.
- Live typing (Settings › Labs, off by default, per Mac) streams the reply itself in any thread, but only between visible participants (From/To/Cc) who turned it on: in a 10-person thread where 3 people opted in, typing streams to the other two and everyone else receives nothing. Bcc is never a participant, never announced, and never streamed to or from; someone who was only Bcc'd cannot join at all. Group threads get one discovery room (a SHA-256 of the thread's first Message-ID plus the sorted visible participant set, minted through the same `typing-join`) carrying ready announcements only — adding a recipient to the thread changes the set, so the room changes and ready must be re-announced, and a newly added composer recipient who is not yet a participant is never streamed to. Draft text rides pairwise rooms (a SHA-256 of both addresses and the first Message-ID), one copy per ready recipient in the draft's visible To/Cc audience, so a reply-only draft never reaches opted-in non-addressees; no text is sent to anyone who has not announced ready. At most 4 pair rooms are joined at once (discovery + pairs + Message-ID rooms stay within the relay's 8-room cap), and threads over 100 visible participants stay dots-only. Rich text is allowlist-sanitized, capped, throttled, and clears on send, blur, hide, pause, or thread switch; it is never persisted or logged. The composer button (right side, by people/calendar/send) shows waiting / ready / streaming / paused with ready counts, and clicking it pauses that thread. The relay JWT binds rooms, not identity — `typing-join` verifies the Google token before minting a room grant, but the `email` inside a broadcast payload is self-asserted by an authenticated client that knows the room id. So the binding is the unguessable rooms plus the client rendering only single-addressee text from a visible participant on that sender's pair room (main also strips text from any multi-addressee payload). Residual risk: someone who knows the first Message-ID and the addresses (a former participant, or a forwarded copy) and has a z8l account could derive a pair room, listen, or spoof a participant; a former participant is cut off from the discovery room once the participant set changes, but pair rooms for pairs they know remain derivable. Server-binding the payload email to the verified token (an email claim in the typing JWT plus an RLS check on the broadcast payload) is the hardening step if that risk ever matters. To test locally: in a dev build, Settings › Labs › Live typing › Simulate typists fakes two labeled (simulated) typists in the open thread on this Mac only. For a real second instance, enable Live typing on another copy signed into a different participant (another Mac, another macOS user, or the installed app beside the dev build, which use separate data folders) and open the same thread in both.
- Gmail publishes, Pub/Sub pushes to `gmail-push`, which verifies Google's OIDC token and broadcasts `changed` plus the historyId. No mail content is ever in a ping.
- The app then runs `history.list` and batched gets with the user's own OAuth through the Gmail limiter. After any reconnect the app does one catch-up check.
- No extra Google scope: `users.watch` works with `gmail.modify`, which sign-in already asks for.
- Accounts says "Live updates: Gmail push is on" while the relay is connected, and "checking every minute" otherwise.

Setup (GCP topic and push subscription, Supabase project, secrets, deploy) is in [`../supabase/README.md`](../supabase/README.md). The service key, JWT secret and HMAC secret exist only as Supabase function secrets; the app never sees them.

### Public launch: verification and CASA

`gmail.modify` is a **restricted** Gmail scope. Before z8l can be offered to the public (more than test users) the OAuth app must pass Google's **restricted-scope verification** and an annual third-party **CASA** (Cloud Application Security Assessment). Until then the OAuth consent screen stays in **Testing**, which allows up to **100 test users**; each must be added by email, and Google expires their refresh tokens after 7 days, so they sign in again weekly. The relay does not change any of this: it adds no scopes.

## Gmail quota

Gmail's per-user budget is **6,000 quota units per minute** (100 a second on average) and 1,200,000 per project per minute. A thread read costs more than it used to: `threads.get` is 40 units for `metadata` and 120 for `full`, `messages.get` is 20 / 60, and a plain `threads.list` is 10.

Every Gmail call goes through one limiter per user (`electron/gmailQuota.ts`, wired in `electron/gmailApi.ts`):

- **Token bucket:** 70 units a second sustained (4,200 a minute, 70% of the limit), burst 140. The worst possible minute is 4,340 units (72%). One full thread read (120) and one send (100) fit inside the burst.
- **Costs:** each call is charged its documented unit cost, by method and `format`. A batch would cost the sum of its parts; we use bounded concurrency (4 in flight) instead of HTTP batches because at 40 units a thread an HTTP batch only saves round trips, not quota.
- **Priority:** sends first, then things you just did (archive, open a thread, attachment), then background sync and refreshes. A send during a 500-thread archive starts within a second or two.
- **Backoff:** on 429, 403 `rateLimitExceeded` / `userRateLimitExceeded` / `quotaExceeded`, and 5xx, retry with 1 s, 2 s, 4 s, 8 s plus up to 1 s of jitter (cap 32 s), honoring `Retry-After` and the "Retry after <time>" text Gmail puts in 403s. A rate-limit answer also pauses every queued call and restarts the bucket empty. Waits over 30 s go to the sync worker's existing quota pause instead of sleeping inline. Permission 403s and 401s are not retried.
- **Bulk label changes are batched:** mark read / unread on several threads go through `users.messages.batchModify`: up to 1,000 message ids for a flat 50 units, where one `threads.modify` per thread is 10 each. The renderer still sends one write per thread; the main process holds them for up to 40 ms of quiet (250 ms at most), groups them by label change, and sends whole threads per call without passing 1,000 ids. If a call fails, every thread in it is rolled back and one toast offers Retry for all of them. Moving to Trash stays one call per thread (see the PR for why).
- **Archive and Restore are a durable outbox, not a batch:** the change shows at once and is also written to `label-outbox.json` before anything is sent. It goes out as `threads.modify` (10 units a thread, so a 500-thread archive is 5,000 units, a few seconds at Gmail's per-user rate; a message-level `batchModify` of cached ids would miss any message that arrived since the last sync and leave the thread in the inbox). It retries with backoff (1 s up to 60 s; offline waits up to 20 s between tries and never gives up, a 401 refreshes the token and goes again at once), survives a restart, and only becomes an error with Retry when Gmail refuses for good (400/403) or keeps failing for a week. Every cache write is passed back through the outbox first, so a sync, peek, page or hydrate that read the thread before the write landed cannot put INBOX back while the archive is pending or for 90 seconds after it is confirmed; a new inbound message does put the thread back. Code: `electron/labelOutbox.ts`.
- **Own writes are not re-read:** a batch of label changes comes back through `history.list` as hundreds of entries. Entries that match what we just wrote are skipped, so a 500-thread archive does not make the next poll re-read 500 threads (40 units each) or fall over the replay cap into a full resync.
- **Smaller responses:** `fields` masks on thread, history, list, and profile reads.
- **Bounded history:** `history.list` replay is capped at 8 pages and 120 threads, then falls back to one full sync, itself limited to once per 10 minutes and doubling up to 2 hours.

`npm run test:gmail` runs the limiter, backoff, push, unsubscribe, and scenario tests against a mocked Gmail on a virtual clock (`electron/quotaScenarios.test.ts`; `Z8L_QUOTA_REPORT=1` prints the table).

## Copy links

Two links, from the thread menu (`.` or the ⋯ button), the message menu (right-click or ↵ on a message), the link button in the thread header, and the command bar ("Copy thread link", "Copy message link"):

| Link | Format | Who it opens for |
|---|---|---|
| Thread | `https://mail.google.com/mail/u/0/#all/<gmail thread id>` | Only a browser signed in to this Gmail account. Others get "conversation not found". The menus say so. |
| Message | `https://mail.google.com/mail/u/0/#search/rfc822msgid:<Message-ID>` (the id is URL-encoded, angle brackets dropped) | Anyone who is on the thread: Gmail searches their own mailbox for that Message-ID. |

**⇧⌘C** (Ctrl+Shift+C off the Mac) copies the thread link of the focused row or the open thread. The composer already used that chord for **Show Cc**, so inside the composer Show Cc wins and everywhere else this does; the two are registered as contextual peers, so Settings → Shortcuts does not flag them. A toast says "Copied thread link" or "Copied message link". Forks have no Gmail thread of their own, so they have no thread link.

The Message-ID is already in the metadata sync (the `Message-ID` header was always requested), so copying a message link normally costs **0 Gmail units**. A message with no stored id (a message just sent from here, an old cache) is fetched once with `messages.get?format=metadata&metadataHeaders=Message-ID&fields=id,payload/headers`: **20 units** at interactive priority through the same limiter, then cached. A thread link is built from the cached thread id: 0 units.

## One-click unsubscribe

Open a mailing-list message and a strip under the thread header offers **Unsubscribe**; the command bar has "Unsubscribe from <sender>". In order:

1. **One-click (RFC 8058):** the message has `List-Unsubscribe-Post: List-Unsubscribe=One-Click` and an https URL in `List-Unsubscribe`. The main process POSTs `List-Unsubscribe=One-Click` with no cookies or credentials and does not follow redirects (only a 307/308 to the same https host). Hosts that are IP addresses, `localhost`, or private names are refused.
2. **Email:** a `mailto:` target. A native dialog shows the recipient, subject, and body; on Send, z8l sends it from your account.
3. **Browser:** the https link from the header, then a link in the message body whose text or URL says unsubscribe / opt out / manage preferences.

A toast reports success or the reason it failed. Unsubscribing is remembered per sender on this machine so the strip reads "Unsubscribed". Messages cached before this version have no list headers until the thread is re-synced; the body-link fallback covers them.

## Slack (send email to Slack)

Inspired by Slack for Gmail: connect once in **Settings → Plugins**, then use the Slack button in the thread header to share the current email.

1. Create a Slack app at [api.slack.com/apps](https://api.slack.com/apps).
2. **OAuth & Permissions** → **User Token Scopes**: `chat:write`, `channels:read`, `groups:read`, `im:read`, `mpim:read`, `users:read`, `files:write`.
3. **Redirect URLs** → add exactly `http://127.0.0.1:53821/slack/oauth` (fixed loopback port — register this URL on your Slack app).
4. Put the **Client ID** in `desktop/.env` for local dev. A release build gets it from the `SLACK_CLIENT_ID` Actions secret. The **Client Secret** stays a Supabase function secret (`slack-oauth`). A local `.env` secret still exchanges the code on this machine, so dev works before that function is deployed.

```
SLACK_CLIENT_ID=YOUR_SLACK_CLIENT_ID
```

Then **Settings → Plugins → Slack → Connect**. Sign-in opens the browser and returns over the loopback URL. The user token is stored encrypted in `~/Library/Application Support/z8l-desktop/slack-token.bin`. Sign in with Google first. The Supabase function checks that Google token before it talks to Slack.

Sending uses Slack Web API `chat.postMessage` for the email summary and `files.getUploadURLExternal` / `files.completeUploadExternal` when attachments are included.

## Signed in and signed out

| | |
|---|---|
| **Not signed in** | Empty mailbox and the signed-out screen (a minimal placeholder until the designed screen lands). Connect Google from there or from Settings → Accounts. |
| **Signed in with Gmail** | Always that account's real mail. Sync worker: full pull (with a "Syncing…" state), then Gmail history: pushed by Gmail when the relay is configured, plus a slow check every 60 s (120 s with push). Opening a thread hydrates full MIME. |

There is no demo or dummy mode. The old `dataMode` pref is ignored and removed from `prefs.json` the next time prefs are saved.

## What’s in this build

- Three-pane layout: sidebar, conversation list, chat thread
- Unread / Primary / Social / Promotions / Updates / Forums
- Reply in the thread (⌘↵ / Ctrl+Enter to send; Enter and Shift+Enter insert a newline)
- New message, archive, pin, mark unread, delete
- Search, `j`/`k` to move, `c` / `⌘N` to compose, `⌘K` to search, `e` to archive, `r` to focus reply
- Settings: Accounts, Theme, Keyboard shortcuts, Signature
- Visual/HTML signature editor; signatures append on send
- Double-click a sender name to lock a local display name (Gmail sync won’t overwrite it)
- Suggested replies via Apple Intelligence (on-device Foundation Models)

New mail, replies and forwards send through the Gmail API.

## Apple Intelligence drafts

Suggested-reply bubbles and the sparkle button in the composer use a small Swift helper (`desktop/helpers/ReplyDraftCLI.swift`). `npm run dev` compiles it when Xcode/`swiftc` is present. If Apple Intelligence isn’t available, the button stays disabled with inline help.

```
npm run build:reply-draft
```

## Keys

| | |
|---|---|
| `j` / `k` | Next / previous thread |
| `c` or `⌘N` | New message |
| `⌘K` | Focus search |
| `e` | Archive |
| `r` | Focus reply |
| `⌘B` | Bold in the composer |
| `⌘[` | Toggle sidebar |
| `Enter` | Send |
