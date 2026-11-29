# z8l desktop

A basic port of the native Mac client: threads as chats, bubbles that hug the text, sample mail or a live Gmail inbox.

## Run

You already have **Node 20+**. Nothing else to install besides npm packages:

```bash
cd desktop
npm install
npm run dev
```

That compiles the Electron main process, starts Vite, and opens a real **Electron** window. UI changes hot-reload in place. Edits under `electron/` rebuild and relaunch the window automatically. The app boots into the mailbox (no splash). Sample mail is on by default; switch to Gmail in **Settings → Accounts**.

`npm start` builds the UI and opens Electron against the production files (no Vite).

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

`Z8L_UI_PREVIEW=1` loads seeded sample threads (fixtures in `src/fixtures.ts`). Google sign-in, OAuth, and Gmail sync are disabled. Sends stay local in the UI.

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
- Unread thread tone: Jev classifies each unread message (Settings → Plugins). The key is read from the Settings secret store, then `TYPESAFE_API_KEY`, then `JEV_API_KEY`. Prioritized order lifts confident unread messages inside their own slots; Chronological restores the original timeline. No key means chronological order and no chips.

## Google OAuth (live Gmail)

The Swift app uses an **iOS** OAuth client (`Config/Google.xcconfig`). Electron needs a **Desktop** client — they are not interchangeable.

1. In [Google Cloud Console](https://console.cloud.google.com/) enable **Gmail API** and **People API**.
2. Configure the OAuth consent screen. While it is in Testing, add your Gmail address as a test user.
3. Add the same scopes as the Mac app:
   - `openid`, `email`, `profile`
   - `https://www.googleapis.com/auth/gmail.modify`
   - `https://www.googleapis.com/auth/contacts.readonly`
   - `https://www.googleapis.com/auth/contacts.other.readonly`

   Sign-in asks for exactly these, for every user. The Pub/Sub scope (`https://www.googleapis.com/auth/pubsub`) is never part of sign-in; see Gmail push below.

   These are the narrowest scopes that cover every feature. `gmail.modify` is the smallest Gmail scope that can archive, label, trash, draft, and send; the two contacts scopes feed name and photo lookup; `profile` is the account name and picture.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**
   - Application type: **Desktop app** (not iOS, not Web)
5. Copy `desktop/.env.example` to `desktop/.env` and paste the client ID:

```
GOOGLE_CLIENT_ID=1234567890-abcdef.apps.googleusercontent.com
```

Do not commit `.env`. Desktop clients allow loopback redirects (`http://127.0.0.1:<port>/oauth2redirect`) automatically; you do not register a Web redirect URI.

Some older Desktop clients also show a client secret. PKCE does not require it; set `GOOGLE_CLIENT_SECRET` only if token exchange fails without it.

Then **Settings → Accounts → Gmail → Connect Google**. Sign-in opens your system browser and returns to z8l over a local loopback port.

Tokens are encrypted with Electron `safeStorage` (macOS Keychain) under `~/Library/Application Support/z8l-desktop/`. Mail is cached as JSON in that same folder. The native app’s Postgres at `~/Library/Application Support/z8l/` is left alone.

## Gmail push (optional, advanced)

Without this the app checks Gmail's `history.list` once a minute, and that is the normal, fully supported mode: nothing is shown as missing or broken. Push is for someone who wants new mail in a second or two and has their own Google Cloud project. With it, Gmail tells the app the moment something changes and the minute-by-minute check drops to every 2 minutes as a backstop.

**Sign-in stays plain "Sign in with Google" for everyone.** The Pub/Sub permission is never requested at sign-in. It is requested once, by an incremental consent for that one user, when they click **Enable push** in Settings → Accounts → *Gmail push (advanced)*. A user who never opens that section never sees it, and nobody needs IAM on anyone else's project.

**How it works.** A desktop app has no public URL for Gmail to call, so push goes through a Cloud Pub/Sub **pull** subscription that the app reads with the user's own Google sign-in:

```
Gmail --users.watch--> Pub/Sub topic --> pull subscription <-- z8l (long-poll, your OAuth token)
```

A notification only says "mailbox changed, newest historyId is N". z8l answers with one `history.list` (2 quota units) from the historyId it already holds, and skips even that when N is not newer than what it has. `users.watch` is renewed every 24 hours (and at startup when the saved watch is older than a day, expired, for another topic, or has under 2 days left). Notifications can be late or lost, so the slow poll stays on. A stale or invalid historyId (404) triggers one full resync, at most once per 10 minutes, doubling up to 2 hours; a change set bigger than a full sync (more than 120 threads) is handled the same way.

### The Settings section

Settings → Accounts → **Gmail push (advanced)** (shown once Google is connected):

- **Topic** and **Subscription**: paste `projects/X/topics/Y` and `projects/X/subscriptions/Z`. The format is checked as you type (both must be in the same project; swapped fields get a hint).
- **Enable push** runs, in order: check the names → incremental Google consent for the Pub/Sub scope (only if not already granted, and only for the signed-in account) → a short test pull from the subscription with that token → `users.watch` on the topic → save and start. Any step that fails stops there, push stays off, and the section says why in plain words (consent canceled, wrong Google account, subscription not found, missing Subscriber role, Pub/Sub API off, topic missing the Gmail publisher grant, offline). Mail keeps updating every minute in every case.
- **Status**: *On*, *Off*, *Starting*, *Needs permission*, or *Error*. Errors appear only in this section, never as a toast or banner; the rest of Accounts just says "Live updates: checking every minute."
- **Disable push** stops the pull loop, calls `users.stop`, forgets the saved watch, and goes back to the 60 s check. The names stay in the form so Enable is one click later.
- **How to set this up** (a disclosure in the section) shows the commands below with your project filled in, and a Copy button.

The names are stored in `prefs.json` next to the other settings (`~/Library/Application Support/z8l-desktop/`, mode 0600). They are not secrets, but every log line that could contain them is redacted (`projects/…/topics/…`). `GMAIL_PUSH_TOPIC` and `GMAIL_PUSH_SUBSCRIPTION` in `desktop/.env` are optional defaults that only prefill the empty form. They never turn push on by themselves.

### One-time Google Cloud setup

Everything lives in the **same Google Cloud project as your Desktop OAuth client**. Gmail only publishes to topics in that project.

1. Pick the project id of the OAuth client (Cloud Console, top bar). Below it is `YOUR_PROJECT`.
2. Enable the APIs: `gcloud services enable pubsub.googleapis.com gmail.googleapis.com --project YOUR_PROJECT`
3. Create the topic:
   `gcloud pubsub topics create z8l-gmail --project YOUR_PROJECT`
4. Let Gmail publish to it:
   ```
   gcloud pubsub topics add-iam-policy-binding z8l-gmail --project YOUR_PROJECT \
     --member=serviceAccount:gmail-api-push@system.gserviceaccount.com \
     --role=roles/pubsub.publisher
   ```
   (Console: Pub/Sub → Topics → z8l-gmail → Permissions → Add principal `gmail-api-push@system.gserviceaccount.com`, role **Pub/Sub Publisher**. If an organization policy blocks it, add an exception for that service account.)
5. Create the pull subscription:
   ```
   gcloud pubsub subscriptions create z8l-gmail-desktop --project YOUR_PROJECT --topic z8l-gmail \
     --ack-deadline 30 --message-retention-duration 10m --expiration-period never
   ```
   `never` matters: by default an idle subscription is deleted after 31 days. The signed-in account needs `roles/pubsub.subscriber` on it; project owners already have it.
6. Optional: OAuth consent screen → Scopes → add `https://www.googleapis.com/auth/pubsub` so Google's consent page lists it cleanly.
7. In z8l: Settings → Accounts → Gmail push (advanced), paste `projects/YOUR_PROJECT/topics/z8l-gmail` and `projects/YOUR_PROJECT/subscriptions/z8l-gmail-desktop`, click **Enable push**, approve the Google prompt. No disconnect, no resync, no restart.

To stop: click **Disable push**, or run `gcloud pubsub topics delete z8l-gmail`. The watch expires on its own within 7 days; nothing keeps billing (Pub/Sub's free tier is 10 GiB a month and this uses a few KB a day).

### Default push for everyone (Vercel + Upstash relay, built)

Most people never open the section above. When the build has the relay's one public value (`Z8L_RELAY_URL`, its https address), signing in with Google is all it takes:

```
Gmail --users.watch--> Pub/Sub topic --push (OIDC)--> Vercel /api/gmail-push --> Upstash Redis (one SET)
z8l --about every 30 s, one GET--> Vercel /api/gmail-listen --> Redis (one GET) --> newest historyId
```

- The app calls `/api/gmail-register` with its Google token and gets a one-hour listen token plus an opaque channel id (an HMAC of the address with a server secret). The channel is read only from that signed token, so a client can listen to its own channel and nothing else.
- The app calls `users.watch` on the relay's topic (renewed daily, as above). Gmail publishes, Pub/Sub pushes to `/api/gmail-push`, which verifies Google's OIDC token and stores the newest historyId under the channel. No mail content is ever in a ping.
- The app asks `/api/gmail-listen` every `pollSec` seconds (30 by default; the relay sets it, so the free-tier budget is tuned on the server). A new historyId makes the app run the same `history.list` and batched gets with the user's own OAuth through the Gmail limiter. The slow poll and the full resync on an expired historyId (404) are unchanged, and after any gap the app does one catch-up check.
- Why polling and not a held connection: Vercel Hobby bills a fixed 2 GB of memory for as long as a request is open, so about 5 always-on apps would burn the 360 GB-hour monthly allowance in days. A short poll costs about 60 ms. Mail arrives within about 30 s of Gmail's notification instead of instantly.
- No extra Google scope: `users.watch` works with `gmail.modify`, which sign-in already asks for. The Pub/Sub scope stays only for the advanced section.
- Settings → Accounts → Gmail push shows **On**, **Off** or **Error** for whichever push is running. If the relay is down or its free limit is hit it says Error and the app simply polls every minute.
- If someone enables **Gmail push (advanced)**, their own topic takes over; **Disable push** hands back to the relay.

Setup (Vercel project, Upstash Redis, GCP topic and push subscription, environment variables) and the free-tier numbers are in [`../push-relay/README.md`](../push-relay/README.md). The secrets exist only as Vercel environment variables; the app never sees them.

### Public launch: verification and CASA

`gmail.modify` is a **restricted** Gmail scope. Before z8l can be offered to the public (more than test users) the OAuth app must pass Google's **restricted-scope verification** and an annual third-party **CASA** (Cloud Application Security Assessment). Until then the OAuth consent screen stays in **Testing**, which allows up to **100 test users**; each must be added by email, and Google expires their refresh tokens after 7 days, so they sign in again weekly. The relay does not change any of this: it adds no scopes.

## Gmail quota

Gmail's per-user budget is **6,000 quota units per minute** (100 a second on average) and 1,200,000 per project per minute. A thread read costs more than it used to: `threads.get` is 40 units for `metadata` and 120 for `full`, `messages.get` is 20 / 60, and a plain `threads.list` is 10.

Every Gmail call goes through one limiter per user (`electron/gmailQuota.ts`, wired in `electron/gmailApi.ts`):

- **Token bucket:** 70 units a second sustained (4,200 a minute, 70% of the limit), burst 140. The worst possible minute is 4,340 units (72%). One full thread read (120) and one send (100) fit inside the burst.
- **Costs:** each call is charged its documented unit cost, by method and `format`. A batch would cost the sum of its parts; we use bounded concurrency (4 in flight) instead of HTTP batches because at 40 units a thread an HTTP batch only saves round trips, not quota.
- **Priority:** sends first, then things you just did (archive, open a thread, attachment), then background sync and refreshes. A send during a 500-thread archive starts within a second or two.
- **Backoff:** on 429, 403 `rateLimitExceeded` / `userRateLimitExceeded` / `quotaExceeded`, and 5xx, retry with 1 s, 2 s, 4 s, 8 s plus up to 1 s of jitter (cap 32 s), honoring `Retry-After` and the "Retry after <time>" text Gmail puts in 403s. A rate-limit answer also pauses every queued call and restarts the bucket empty. Waits over 30 s go to the sync worker's existing quota pause instead of sleeping inline. Permission 403s and 401s are not retried.
- **Bulk label changes are batched:** archive, un-archive, mark read / unread, and spam / not spam on several threads go through `users.messages.batchModify`: up to 1,000 message ids for a flat 50 units, where one `threads.modify` per thread is 10 each. The renderer still sends one write per thread; the main process holds them for up to 40 ms of quiet (250 ms at most), groups them by label change, and sends whole threads per call without passing 1,000 ids. 500 threads of three messages each is two calls, 100 units, instead of 5,000. A thread whose message ids are not all in the cache (never synced, just sent from here) falls back to `threads.modify`. If a call fails, every thread in it is rolled back and one toast, "Couldn't archive N threads", offers Retry for all of them. Changes to the same thread keep their order. Moving to Trash stays one call per thread (see the PR for why).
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
4. Copy **Client ID** and **Client Secret** into `desktop/.env` (same file as `GOOGLE_CLIENT_ID`; do not commit `.env`):

```
SLACK_CLIENT_ID=YOUR_SLACK_CLIENT_ID
SLACK_CLIENT_SECRET=YOUR_SLACK_CLIENT_SECRET
```

Then **Settings → Plugins → Slack → Connect**. Sign-in opens your browser and returns over the local loopback URL. The user token is stored encrypted in `~/Library/Application Support/z8l-desktop/slack-token.bin`.

Sending uses Slack Web API `chat.postMessage` for the email summary and `files.getUploadURLExternal` / `files.completeUploadExternal` when attachments are included.

## Dummy vs real mail

| | |
|---|---|
| **Sample mailbox** (default) | Local fixtures. No Google required. |
| **Gmail**, signed in | Sync worker: full pull, then Gmail history: pushed by Gmail when the user enabled push in Settings, plus a slow check every 60 s (120 s with push). Opening a thread hydrates full MIME. |
| **Gmail**, not signed in | Empty mailbox. Connect Google from Settings → Accounts — no splash screen. |

## What’s in this build

- Three-pane layout: sidebar, conversation list, chat thread
- Unread / Primary / Social / Promotions / Updates / Forums
- Reply in the thread (⌘↵ / Ctrl+Enter to send; Enter and Shift+Enter insert a newline)
- New message, archive, pin, mark unread, delete
- Search, `j`/`k` to move, `c` / `⌘N` to compose, `⌘K` to search, `e` to archive, `r` to focus reply
- Settings: Accounts, Theme, Keyboard shortcuts, Signature
- Visual/HTML signature editor; signatures append on send
- Double-click a sender name to lock a local display name (Gmail sync won’t overwrite it)
- Suggested replies via Apple Intelligence (same on-device model as the Mac app)

Sending new mail over Gmail SMTP/API is still local-only in this pass (replies stay in the UI until a later send pipeline).

## Apple Intelligence drafts

Suggested-reply bubbles and the sparkle button in the composer use a small Swift helper (`desktop/helpers/ReplyDraftCLI.swift`). `npm run dev` compiles it when Xcode/`swiftc` is present. If Apple Intelligence isn’t available, the button stays disabled and shows the same help text as the native app.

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
