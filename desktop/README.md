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
| **Gmail**, signed in | Sync worker: full pull, then Gmail history every ~2s (and on window focus). Opening a thread hydrates full MIME. |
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
