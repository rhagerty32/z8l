# z8l

A native macOS Gmail client that reads like a chat: threads as conversations, bubbles that hug the text, and mail that stays on your machine.

z8l talks to Gmail over OAuth, stores mail in a local Postgres database, and never sends your inbox through a third-party server.

## Requirements

| | |
|---|---|
| Mac | **Apple Silicon**, **macOS 26** or later |
| Xcode | **26** or later (macOS 26 SDK, Swift 6) |
| Homebrew | [brew.sh](https://brew.sh) |

Scripts and the app itself expect Homebrew at `/opt/homebrew`. Intel Macs and custom Postgres installs are not supported out of the box.

## Quick start

```bash
git clone https://github.com/YOUR_USER/z8l.git
cd z8l

brew install xcodegen postgresql@18

cp Config/Google.xcconfig.example Config/Google.xcconfig
# paste your iOS OAuth client ID (see below) — or skip this and use sample mail

./scripts/install.sh
```

That copies a Release build to **`/Applications/z8l.app`** and opens it. After that, launch it from Applications, Spotlight, or the Dock like any other Mac app — no terminal left open.

On first launch you can **Continue with Google** or **Use sample data** to poke at the UI without an account.

The app starts local Postgres 18 if needed and creates the `z8l` database. Data lives at `~/Library/Application Support/z8l/postgres`. It connects over the Unix socket as your macOS username; no password.

With **Desktop notifications** on (Settings), a LaunchAgent (`z8l-mailwatch`) keeps watching Gmail after you quit the app (including ⌘Q). It polls history about once a minute and does not boot Postgres. macOS may prompt once to allow a background item (System Settings → General → Login Items). Clicking a banner opens z8l.

## Install, update, and run from the repo

| Script | What it does |
|---|---|
| `./scripts/install.sh` | Release build → `/Applications/z8l.app`, then opens it |
| `./scripts/update.sh` | Rebuilds Release, replaces that copy. Relaunches only if z8l was already running |
| `./scripts/run.sh` | Debug build from the repo and `open`s it (detached). Does not install to Applications |
| `./scripts/ensure-postgres.sh` | Start/init Postgres without launching the app |

After you change code and want the Applications copy refreshed:

```bash
./scripts/update.sh
```

If `/Applications/z8l.app` is missing, `update.sh` runs `install.sh` instead.

`run.sh` is for a quick Debug launch while developing. It no longer `exec`s the binary, so the terminal is free as soon as the app opens.

## Google sign-in

Sample mailboxes work with no Google setup. Live Gmail needs an **iOS** OAuth client (not a Web client). PKCE + the reversed-client-ID URL scheme is how the Mac app gets the callback.

### 1. Google Cloud project

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a project (or pick one).
2. Enable **Gmail API** and **People API**.
3. Under **APIs & Services → OAuth consent screen**, configure the app. While it is in Testing, add your Gmail address as a test user.
4. Add these scopes:
   - `openid`, `email`, `profile`
   - `https://www.googleapis.com/auth/gmail.modify`
   - `https://www.googleapis.com/auth/contacts.readonly`
   - `https://www.googleapis.com/auth/contacts.other.readonly`

### 2. Create an iOS OAuth client

**APIs & Services → Credentials → Create credentials → OAuth client ID**

| Field | Value |
|---|---|
| Application type | **iOS** |
| Bundle ID | `app.z8l` |

Do not create a Web client for this. JavaScript origins and authorized redirect URIs are not used.

Copy:

- **Client ID** — `1234567890-abcdefg.apps.googleusercontent.com`
- **iOS URL scheme** (reversed client ID) — `com.googleusercontent.apps.1234567890-abcdefg`

### 3. Local config

```bash
cp Config/Google.xcconfig.example Config/Google.xcconfig
```

Edit `Config/Google.xcconfig`:

```
GOOGLE_CLIENT_ID = 1234567890-abcdefg.apps.googleusercontent.com
GOOGLE_REVERSED_CLIENT_ID = com.googleusercontent.apps.1234567890-abcdefg
```

That file is gitignored. Rebuild after changing it (`./scripts/update.sh` for the Applications copy, `./scripts/run.sh` for Debug, or **Product → Build** in Xcode).

### 4. Sign in

1. Launch z8l → **Continue with Google**
2. Finish the prompt in your browser
3. When macOS asks, **Open z8l**
4. Click **Allow** on the consent screen so Google returns a refresh token

Tokens are stored in the macOS Keychain. Mail is stored only in local Postgres.

## Open in Xcode

```bash
brew install xcodegen
xcodegen generate
open z8l.xcodeproj
```

`z8l.xcodeproj` is generated — do not commit it. After adding Swift files, run `xcodegen generate` (or `./scripts/update.sh` / `./scripts/run.sh`) so they join the target.

Select the **z8l** scheme, destination **My Mac**, then Run.

## Layout

```
Config/          Google OAuth xcconfig (example checked in, secrets not)
Sources/
  App/           SwiftUI app, state, preferences, menu commands
  Auth/          PKCE OAuth, Keychain tokens
  MailWatch/     Background mail watcher (Gmail history → banners)
  MailWatchAgent/ LaunchAgent entry point
  DB/            Postgres schema, local server bootstrap, access
  Features/      sidebar, inbox, thread, composer, settings
  Gmail/         Gmail + People API, sync, send, MIME
  Models/        conversations, messages, people
  Store/         in-memory store + sample fixtures
Resources/       Info.plist, dock icons, LaunchAgent plist
scripts/         install.sh, update.sh, run.sh, ensure-postgres.sh, build-release.sh
project.yml      XcodeGen project (source of truth)
```

## Troubleshooting

**`PostgreSQL 18 is not installed`**  
`brew install postgresql@18`

**`Could not connect to Postgres`**  
The app starts Postgres on launch. Check `~/Library/Application Support/z8l/postgres/server.log`, or run `./scripts/ensure-postgres.sh`. If another Postgres is already bound to port 5432, z8l will use that instance and just `createdb z8l`.

**macOS won’t open `/Applications/z8l.app`**  
The build is ad-hoc signed. Right-click the app → **Open** the first time, or run `./scripts/install.sh` again.

**Applications copy is stale after I edited code**  
`./scripts/update.sh` — `run.sh` only launches the Debug build in `build/`, not the Applications copy.

**No banners after quit**  
Turn on Desktop notifications in z8l Settings and allow the background item in System Settings → General → Login Items. Rebuild/reinstall so `z8l-mailwatch` is inside the app bundle. The watcher skips polling while the main app is already running.

**Sign-in says Google OAuth is not configured**  
`Config/Google.xcconfig` is missing, still has `YOUR_CLIENT_ID`, or you have not rebuilt since editing it.

**Browser signs in but the app never opens**  
The OAuth client must be type **iOS** with bundle ID `app.z8l`. A Web client will not call back into the app.

**`Google did not return a refresh token`**  
Sign in again and click **Allow** on the consent screen (`prompt=consent` is already requested).

**New `.swift` files do not compile in**  
Run `xcodegen generate`. Files are not added to the Xcode project by dropping them in Finder.

## Optional environment

| Variable | Default | Purpose |
|---|---|---|
| `Z8L_PGDATA` | `~/Library/Application Support/z8l/postgres` | Postgres data directory (app and scripts) |
| `Z8L_PGDATABASE` | `z8l` | Database name |
| `Z8L_PGUSER` | your macOS username | Role used by the app |
| `Z8L_PGSOCKET` | `/tmp/.s.PGSQL.5432` | Unix socket |
| `Z8L_PGPASSWORD` | empty | Password, if your server requires one |
