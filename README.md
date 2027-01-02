<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/cover-dark.png">
  <img alt="z8l: the app icon and wordmark beside a Gmail thread shown as one conversation with inline attachment previews, and the reply composer underneath" src="docs/readme/cover-light.png" width="100%">
</picture>

# z8l

**Mail that reads like a conversation.** A Gmail client for your Mac where every thread is one calm conversation and every action is a keystroke.

![macOS](https://img.shields.io/badge/macOS-desktop-1F2124)
![Electron 42](https://img.shields.io/badge/Electron-42-3D7A59)
![Gmail API](https://img.shields.io/badge/Gmail-API-3D7A59)
[![Release](https://img.shields.io/github/v/release/rhagerty32/z8l?color=3D7A59&label=release)](https://github.com/rhagerty32/z8l/releases)
[![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-3D7A59)](LICENSE)

[Features](#features) · [Install](#install) · [Connect Gmail](#connect-gmail) · [Shortcuts](#shortcuts) · [Integrations](#integrations) · [Build](#build-and-checks) · [Contributing](#contributing) · [License](#license)

</div>

---

<table>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/card-conversation-dark.png">
  <img alt="A thread shown as one conversation: messages from Maya Chen and Priya Shah with a spreadsheet and a photo attached" src="docs/readme/card-conversation-light.png" width="100%">
</picture>

### One conversation

Quoted history folds away, so a long reply-all chain reads like a chat. Pick Spine, Envelope or Digest layouts, and your teammates’ replies line up on the right.
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/card-palette-dark.png">
  <img alt="The command bar open over the inbox, listing Reply, Reply all, Forward, Archive and more" src="docs/readme/card-palette-light.png" width="100%">
</picture>

### ⌘K for everything

The command bar searches mail and 189 commands at once. All 157 shortcuts can be rebound in **Settings → Shortcuts**, which flags conflicts as you type.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/card-review-dark.png">
  <img alt="The composer with the floating Review Window popover open above its footer: group Founders, a one-hour delay, and a note that it sends around 6:34 PM MT unless someone holds it" src="docs/readme/card-review-light.png" width="100%">
</picture>

### Review Window & Scheduled Send

Open the floating Review Window popover from the composer footer, or press ⇧⌘↵, so a teammate can read your email before it goes out. They can hold it or send it early, and quiet hours keep it from going out at 2 AM. Press ⌥⌘↵ to schedule a send. Needs the included Worker.
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/card-plugins-dark.png">
  <img alt="Plugin settings listing Grok Bot, Muse, HubSpot, Slack, Linear, TickTick and GoHighLevel, beside a thread’s Plugins menu with the same integrations" src="docs/readme/card-plugins-light.png" width="100%">
</picture>

### Plugins

Send a thread to Slack with a note and attachments, create a pre-filled Linear issue, make a TickTick task, or pass it to a Grok Bot webhook or a Muse inbox.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/card-external-dark.png">
  <img alt="The External inbox showing a tracked HubSpot deal for Harbor & Co. and a tracked GoHighLevel contact, Sam Lee, with their email conversation" src="docs/readme/card-external-light.png" width="100%">
</picture>

### HubSpot, GoHighLevel & External

Keep HubSpot and GoHighLevel records and email history together in External. Track outgoing HubSpot mail from the composer (⌥⌘U) with a hidden BCC, and attach the contact, company and deal before you send.
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/card-sort-dark.png">
  <img alt="The sidebar with All Mail, Inbox, To do, Gmail categories and other mailboxes, next to the inbox list" src="docs/readme/card-sort-light.png" width="100%">
</picture>

### Your sidebar

By default, the sidebar shows All Mail, Inbox, To do, the Gmail categories (Updates, Social, Promotions and Forums), then Drafts, Archive, Spam, Trash, Snoozed and Scheduled. Below them are External (when you enable CRM history), Spaces and Labels. Show or hide items in **Settings → Sidebar**, including a separate Sent folder, and drag items in the sidebar to reorder them.
</td>
</tr>
</table>

## Features

1. **Conversation-first threads**: Every email thread strips quoted history and signatures into a clean chat-style conversation, with Spine, Envelope or Digest layouts, a thread-start header, large inline attachment previews, and a built-in media viewer.
2. **Command bar (⌘K) and rebindable shortcuts**: One command bar searches mail and 189 commands at once. All 157 keyboard shortcuts can be rebound in Settings, which detects conflicts as you type.
3. **Local semantic and keyword search**: z8l indexes your mail on your Mac and combines full-text keyword matching with local vector embeddings. Search corrects typos and extracts answers locally.
4. **Spaces**: Group related threads, people, files, and rules into project workspaces with a shared timeline and optional cloud-synced sharing.
5. **Smart cards**: Twelve types of automated email, from GitHub, Linear, Figma, Google Drive, flights, hotels, orders, receipts, bills, travel, newsletters, and notes, render as structured summary cards instead of walls of HTML.
6. **On-device Apple Intelligence**: Generate thread summaries, draft replies, and dictate directly into the composer on your Mac, without sending mail to third-party AI servers.
7. **Review Window and scheduled send**: Press ⇧⌘↵ to open the floating Review Window popover so a teammate can inspect, hold, or release an outgoing email during a configurable delay, with quiet hours.
8. **CRM and External inbox**: Track outgoing mail with hidden BCC, attach contacts, companies, and deals from the composer, and browse CRM history, records, and external threads for HubSpot and GoHighLevel.
9. **Calendar invites**: Meeting invitations render as native cards with provider marks, formatted times, and RSVP controls inside the conversation.
10. **Send to your other apps**: Push any thread to Slack (with a note and attachments), a pre-filled Linear issue, a TickTick task, a Grok Bot webhook, or a Muse inbox.
11. **Encrypted sync**: Pair devices, including your iPhone, by QR code over your local network and sync app state through an encrypted operation log with snapshot recovery.
12. **Sign-in codes and inbox triage**: Copy verification codes from incoming mail in one click, with optional auto-archive. Manage mail with Waiting, To Do, snooze, one-click unsubscribe, and undo/redo (⌘Z / ⇧⌘Z).

### Also in the box

| | |
| --- | --- |
| **Waiting** | Threads where you’re owed a reply, in their own list (⇧⌘1) |
| **Remind me later** | Snooze a thread back to the top at a time you pick |
| **Undo** | ⌘Z and ⇧⌘Z step back and forward through what you did to your mail |
| **Unsubscribe** | One click, using the sender’s RFC 8058 header when there is one |
| **Forks and split view** | Branch a side conversation off a thread and read two at once |
| **Copy links** | ⇧⌘C copies a link to the focused thread or message |
| **Compose** | Slash commands, snippets, signatures, rich text and spellcheck |
| **Grok Bot** | Send a thread to your own bot webhook |
| **Muse** | Drop a thread in an inbox. Muse picks it up from a watch URL |
| **TickTick** | Make a TickTick task from a thread |
| **Typing** | “Is typing” in a thread, over the same relay as instant mail |
| **Looks** | Light, dark or system, 8 sidebar themes, accent colors, a Dock unread badge |
| **Updates** | **Settings → General → Updates → Check for updates**, on release builds. |

## Install

### macOS

1. Download the Apple Silicon `.dmg` from [Releases](https://github.com/rhagerty32/z8l/releases).
2. Open it and drag **z8l** to Applications.
3. Copy your `desktop/.env` to `~/Library/Application Support/z8l-desktop/.env` before you connect Gmail. The `.dmg` does not include those values. A source checkout still reads `desktop/.env` directly.

To run from source instead:

1. Install Node (CI uses Node 24).
2. Clone the repo and start the desktop app:

```bash
git clone https://github.com/rhagerty32/z8l.git
cd z8l/desktop
npm install
npm run dev
```

That opens a real Electron window with hot reload. The mailbox stays empty until you connect Gmail. `npm run preview:ui` keeps Google sign-in off, and `npm start` runs a production build.

## Connect Gmail

z8l talks to Gmail with your own Google Cloud OAuth client. Nothing goes through a z8l server.

1. In Google Cloud, enable the **Gmail API** and **People API**.
2. Create an OAuth client of type **Desktop app** (not iOS or Web). Add yourself as a test user while the consent screen is in Testing.
3. Copy `desktop/.env.example` to `desktop/.env` and set `GOOGLE_CLIENT_ID`.
4. In z8l, open **Settings → Accounts → Gmail → Connect Google**. Sign-in opens your browser and comes back over a local loopback port.

Tokens are stored encrypted in the macOS Keychain, and your mail is cached in `~/Library/Application Support/z8l-desktop/`. z8l checks for new mail every 60 seconds. Gmail push is optional; the setup is in [desktop/README.md](desktop/README.md).

## Shortcuts

Press **?** in the app for the full sheet.

| Action | Keys |
| --- | --- |
| Command bar | ⌘K |
| Search | / |
| Next / previous thread | J / K |
| Open | ↵ |
| Archive · Pin · Mute | E · S · M |
| Reply · Reply all · Forward | ⌘R · A · F |
| Send | ⌘↵ |
| Send with review | ⇧⌘↵ |
| Schedule send | ⌥⌘↵ |
| Hold or release a review send | H |
| Log to HubSpot | ⌥⌘U |
| Undo · Redo | ⌘Z · ⇧⌘Z |
| Go to (then I, F, P…) | G |
| Inbox · Social · Updates | ⌘2 · ⇧⌘3 · ⌘5 |
| New message | ⌘N |
| Settings | ⌘, |

## Integrations

All of these are optional and off until you set them up.

| Integration | What you need |
| --- | --- |
| **Slack** | A Slack app with user-token scopes and the redirect `http://127.0.0.1:53821/slack/oauth`. Put `SLACK_CLIENT_ID` and `SLACK_CLIENT_SECRET` in `desktop/.env`, then **Settings → Plugins → Slack → Connect** |
| **Linear** | A Linear OAuth app with the redirect `http://127.0.0.1:53821/linear/oauth`. Put `LINEAR_CLIENT_ID` in `desktop/.env` and deploy the `linear-oauth` Edge Function (see [supabase/README.md](supabase/README.md)), then connect Linear in **Settings → Plugins** |
| **HubSpot** | Your HubSpot BCC address, plus a private app token (contacts, companies and deals read, emails write) in **Settings → Plugins** |
| **GoHighLevel** | A Private Integration Token from your GoHighLevel sub-account and its Location ID in **Settings → Plugins → GoHighLevel** |
| **Review Window and Send later** | Deploy the Supabase Edge Function `scheduled-mail` and its `pg_cron` job (see `supabase/README.md`). The app finds it from `Z8L_SUPABASE_URL` |
| **Grok Bot** | A routine webhook URL and its key in **Settings → Plugins** (z8l sends the key as `Authorization: Bearer`). The page has the setup message to copy and a **Send test** button |
| **Muse** | Deploy the `muse-inbox` Edge Function (see `supabase/README.md`). In **Settings → Plugins → Muse**, create the inbox, then paste the setup message into Muse |
| **TickTick** | In TickTick web, open **Settings → Account → API Token**. Paste the token in **Settings → Plugins → TickTick** |

## Build and checks

Run these from `desktop/`. CI runs the same four on every pull request.

| Command | What it does |
| --- | --- |
| `npm run typecheck` | TypeScript for the renderer and the Electron main process |
| `npm test` | Unit tests |
| `npm run build` | Production build |
| `npm run size` | Fails if the bundle grows past `bundle-budget.json` |

The app lives in `desktop/` (Electron, React and Vite). Supabase Edge Functions and migrations live in `supabase/`. On-device Swift helpers used at build time live in `desktop/helpers/`; app icons ship from `Resources/AppIcons/`.

## Contributing

Issues and pull requests are welcome.

### How changes land

Open a pull request against `main`. CI has to pass (typecheck, tests, build and bundle size), and only [@rhagerty32](https://github.com/rhagerty32) merges to `main`. Releases are cut from tags by the maintainer.

### Cut a release

Nothing is published until a `v*` tag is pushed. The tag has to match `version` in `desktop/package.json`.

```bash
# after the version bump is on main
git tag v0.1.0
git push origin v0.1.0
```

That workflow builds an Apple Silicon `.dmg`, plus the `.zip` the in-app updater downloads, and publishes them to [GitHub Releases](https://github.com/rhagerty32/z8l/releases). The updater reads `latest-mac.yml` from the latest release.

A downloaded build has no `desktop/.env`. The workflow bakes the Google client ID and secret, the Supabase URL, the anon key, the Slack client ID, and the Picker API key into the app. The Slack secret and the schedule ingest key stay in Supabase. The build stops if a required value is missing. The Picker key is optional. Without it, a downloaded copy can still create the z8l folder.

Apple signing uses the same secret names as Tap. The team is Spot Parking, `Y334ZZ5CZ4`. With a Developer ID Application certificate set, the build is signed and notarized, so a downloaded copy opens without the Gatekeeper verification pause. Without that certificate, the release is still published and macOS treats the app as unsigned. The Apple Distribution certificate on this team is for the Mac App Store and will not notarize a GitHub download.

| Secret | What it is |
| --- | --- |
| `GOOGLE_CLIENT_ID` | Desktop OAuth client ID. Required |
| `GOOGLE_CLIENT_SECRET` | Desktop OAuth client secret. Required. Google rejects this client's token exchange without it |
| `SUPABASE_URL` | Public Supabase project URL. Required |
| `SUPABASE_ANON_KEY` | Public anon key. Required |
| `SLACK_CLIENT_ID` | Slack app client ID. Required |
| `GOOGLE_PICKER_API_KEY` | Google Picker API key. Optional. **Choose another folder** needs it |
| `APPLE_CERTIFICATE` | Base64 `.p12` of the Developer ID Application certificate |
| `APPLE_CERTIFICATE_PASSWORD` | Password for that `.p12` |
| `APPLE_SIGNING_IDENTITY` | `Spot Parking Inc. (Y334ZZ5CZ4)`. The `Developer ID Application:` prefix is removed if it is included |
| `APPLE_ID` | Apple ID used for notarization |
| `APPLE_PASSWORD` | App-specific password |
| `APPLE_TEAM_ID` | `Y334ZZ5CZ4`. The workflow uses this when the secret is empty |
| `APPLE_PROVISIONING_PROFILE` | Optional. Base64 Developer ID `.provisionprofile` for `app.z8l.desktop` with Push Notifications. When it is set, the build embeds it and the push entitlement |

The app trusts the `sha512` in `latest-mac.yml`. Only this workflow can publish that file.

## License

z8l is licensed under GPL-3.0. See [LICENSE](LICENSE). 

**Trademark:** The z8l name and logo are not covered by the license; forks must use a different name and logo.
