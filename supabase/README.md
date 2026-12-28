# z8l Gmail push relay (Supabase)

The default way z8l learns about new mail instantly. Users do nothing but **Sign in with Google**: no extra scopes, no consent screens, no settings.

```
Gmail --users.watch--> Pub/Sub topic (your GCP project)
        --push subscription (OIDC)--> Edge Function  gmail-push
        --REST broadcast (private)--> Realtime channel  gmail:<opaque id>
        <-- joined by the app with a one-hour JWT from Edge Function  gmail-register
app: history.list + batched gets with the user's OWN OAuth token, through the existing Gmail limiter
```

Nothing in this folder creates anything by itself. `supabase link`, `db push`, `functions deploy` and `secrets set` (below) are the only commands that touch a real project, and you run them.

## What is here

| Path | What it is |
| --- | --- |
| `functions/gmail-push` | Pub/Sub push endpoint. Verifies Google's OIDC token (signature against Google's certs, audience, service-account email, expiry), decodes `{emailAddress, historyId}`, broadcasts `changed` + `historyId` to that user's private channel. Also sends a silent iOS `gmail-sync` wake when APNs secrets are set. 204 acks, 401/403 on bad auth, 502 (Pub/Sub retries) if Realtime is down. |
| `functions/apns-register` | Mac: `{ token }` stores a banner device. iOS: `{ email, deviceToken, platform, bundleId, sandbox }` upserts `push_devices`. `unregister: true` or `DELETE` removes the iOS token. |
| `functions/notification-dismiss` | `{ email, threadId, unreadCount? }` broadcasts `notification-dismiss` on the same private `gmail:<id>` channel and sends a silent APNs push to that mailbox's iOS tokens. |
| `functions/gmail-register` | The app sends its Google token. The function verifies it with Google (tokeninfo for an access token, JWKS for an ID token), requires it was issued to one of **our** OAuth client ids and the email is verified, then returns `{channel, topic, jwt, expiresAt, watchTopic}`. |
| `functions/typing-join` | The app sends its Google token and the open thread's Message-IDs. Returns a one-hour JWT that can send and receive typing broadcasts on the opaque rooms for those ids. |
| `functions/muse-inbox` | z8l opens an inbox with the user's Google token, then POSTs jobs. Muse polls `GET /watch/<token>` for a count, then reads and acks jobs with the inbox key. Fast summary/reply jobs (opt-in) carry cached thread context and stream partial results back. |
| `functions/_shared` | The logic both functions use, plus the tests (`relay.test.ts`, `node:test`, Google and Supabase mocked). |
| `migrations/20261128000000_gmail_push_channels.sql` | The RLS policy on `realtime.messages` that decides who may join which channel. |
| `config.toml` | `verify_jwt = false` for both functions (neither takes a Supabase JWT; each verifies a Google token itself). |

## Security model

- **Channel id** = first 128 bits of `HMAC-SHA256(RELAY_HMAC_SECRET, lowercase email)`, hex. The topic is `gmail:<id>`. Without the secret an address cannot be turned into a channel name, and a channel name cannot be turned back into an address. Nothing is keyed by plain email.
- **Join rule.** `gmail-register` mints an HS256 JWT (`iss=z8l-relay`, `role=authenticated`, `chan=<id>`, 1 hour). The policy lets a JWT *receive broadcasts* on exactly the topic `gmail:` + its own `chan` claim. There is no insert policy on that topic, so a client can never broadcast a mail ping, and presence is not allowed.
- **Typing.** `typing-join` mints a different JWT whose `rooms` claim lists opaque ids (HMAC of an RFC Message-ID, not of an email, and not a Gmail thread id). A second pair of policies lets that JWT send and receive broadcasts on `type:<id>` only. Two people who both have the message join the same room from any network. The typing token has no `chan` claim, so it cannot hear mail pings.
- **Payloads** are `{"historyId":"123"}`. No address, no subject, no mail content.
- **Secrets** live only in Supabase function secrets: the HMAC secret, the JWT secret, the service key (injected by Supabase). The app ships three public values: the Supabase URL, the anon (publishable) key, and nothing else. The app learns the Pub/Sub topic name from `gmail-register`, so it needs no Google Cloud value.
- A token minted for another app (different OAuth client id) cannot register. A forged or expired Google OIDC token cannot broadcast.

## One-time setup

You need: a Google Cloud project (the **same project as the Desktop OAuth client**, because Gmail only publishes to topics in the client's project), a Supabase project, and the `gcloud` and `supabase` CLIs signed in. Replace the three values at the top.

### 1. Google Cloud

```bash
export PROJECT=your-gcp-project-id            # the project of the Desktop OAuth client
export REF=your-supabase-project-ref          # Supabase dashboard -> Project Settings -> General -> Reference ID
export PROJECT_NUMBER=$(gcloud projects describe $PROJECT --format='value(projectNumber)')
export PUSH_URL=https://$REF.supabase.co/functions/v1/gmail-push

gcloud services enable pubsub.googleapis.com gmail.googleapis.com --project $PROJECT

# The topic Gmail publishes to, and permission for Gmail to publish.
gcloud pubsub topics create z8l-gmail --project $PROJECT
gcloud pubsub topics add-iam-policy-binding z8l-gmail --project $PROJECT \
  --member=serviceAccount:gmail-api-push@system.gserviceaccount.com \
  --role=roles/pubsub.publisher

# The identity Pub/Sub signs its push requests as.
gcloud iam service-accounts create z8l-push-invoker --project $PROJECT \
  --display-name "z8l Pub/Sub push to Supabase"
gcloud iam service-accounts add-iam-policy-binding \
  z8l-push-invoker@$PROJECT.iam.gserviceaccount.com --project $PROJECT \
  --member=serviceAccount:service-$PROJECT_NUMBER@gcp-sa-pubsub.iam.gserviceaccount.com \
  --role=roles/iam.serviceAccountTokenCreator

# The push subscription. Create it after step 2 so the endpoint already exists.
gcloud pubsub subscriptions create z8l-gmail-push --project $PROJECT --topic z8l-gmail \
  --push-endpoint=$PUSH_URL \
  --push-auth-service-account=z8l-push-invoker@$PROJECT.iam.gserviceaccount.com \
  --push-auth-token-audience=$PUSH_URL \
  --ack-deadline=30 --min-retry-delay=10s --max-retry-delay=600s \
  --message-retention-duration=10m --expiration-period=never
```

You (the person running the last command) need `roles/iam.serviceAccountUser` on the service account (project owners have it). If an organization policy blocks the Gmail publisher grant, add an exception for `gmail-api-push@system.gserviceaccount.com`.

### 2. Supabase

First, in the Supabase dashboard, open **Project Settings → JWT Keys → Legacy JWT Secret** and copy the secret. You paste it below as `RELAY_JWT_SECRET`. Realtime verifies the relay's tokens with it, so do not revoke the legacy secret while the relay is in use.

```bash
supabase login
supabase link --project-ref $REF          # run from the repo root; the folder is ./supabase
supabase db push                          # applies the RLS migration

# Secrets. Values: see "Every value you provide" below. Nothing here goes in the app or in git.
supabase secrets set \
  GOOGLE_OAUTH_CLIENT_IDS="1234567890-abc.apps.googleusercontent.com" \
  GMAIL_WATCH_TOPIC="projects/$PROJECT/topics/z8l-gmail" \
  PUBSUB_AUDIENCE="$PUSH_URL" \
  PUBSUB_SA_EMAIL="z8l-push-invoker@$PROJECT.iam.gserviceaccount.com" \
  RELAY_HMAC_SECRET="$(openssl rand -hex 32)" \
  RELAY_JWT_SECRET="paste the legacy JWT secret here"

supabase functions deploy gmail-push --no-verify-jwt
supabase functions deploy gmail-register --no-verify-jwt
supabase functions deploy typing-join --no-verify-jwt
supabase functions deploy apns-register --no-verify-jwt
supabase functions deploy notification-dismiss --no-verify-jwt
```

Then:

1. In the dashboard, **Realtime → Settings → turn OFF "Allow public access"**. This is what makes channels private and enforces the policy. Realtime itself is on by default.
2. Create the Pub/Sub subscription (the last `gcloud` command in step 1) now that both functions are deployed.

### 3. The app

Put the two **public** values in `desktop/.env` (never committed) or the build environment:

```
Z8L_SUPABASE_URL=https://your-supabase-project-ref.supabase.co
Z8L_SUPABASE_ANON_KEY=<publishable (or legacy anon) key from Project Settings -> API Keys>
```

Without them the app simply polls every minute, as before.

### Check it

```bash
supabase functions logs gmail-push        # after the first mail arrives: no 401s
supabase secrets list                     # names only; values are never shown
```

In z8l, the Gmail push status in Settings → Accounts shows **On** once the channel has joined.

### Apple push banners

Remote banners use the same Gmail ping. A focused z8l window checks in and is skipped. Any other Mac gets one banner: the sender, then the subject. The relay reads only those two headers.

After `supabase db push`, set the key from Apple Developer → Keys → Apple Push Notifications service. `APNS_PRIVATE_KEY` is the `.p8` file contents. Team `Y334ZZ5CZ4`, bundle `app.z8l.desktop`.

```bash
supabase secrets set \
  APNS_KEY_ID="the key id" \
  APNS_TEAM_ID="Y334ZZ5CZ4" \
  APNS_BUNDLE_ID="app.z8l.desktop" \
  APNS_PRIVATE_KEY="$(cat AuthKey_XXXXXXXXXX.p8)"
```

### Cross-device mark-read (Mac and iPhone)

A read, archive, trash, or banner click on one device broadcasts `notification-dismiss` `{ type, threadId, unreadCount }` on the same private `gmail:<channel>` topic. The Mac closes `thread:<threadId>`. iPhone tokens live in `push_devices`. Silent APNs uses `APNS_KEY_P8` (PEM or base64 PEM), or `APNS_PRIVATE_KEY` if that is already set. iOS topic defaults to `email.z8l`. If APNs secrets are missing, the Realtime broadcast still succeeds and the function returns `apnsSkipped: true`.

```bash
supabase db push
supabase secrets set \
  APNS_KEY_ID="the key id" \
  APNS_TEAM_ID="Y334ZZ5CZ4" \
  APNS_KEY_P8="$(cat AuthKey_XXXXXXXXXX.p8)" \
  APNS_USE_SANDBOX="false"
supabase functions deploy apns-register --no-verify-jwt
supabase functions deploy notification-dismiss --no-verify-jwt
supabase functions deploy gmail-push --no-verify-jwt
```

## Every value you provide, and where it goes

| Value | Where you get it | Where it goes | Public? |
| --- | --- | --- | --- |
| GCP project id | Cloud Console, top bar (project of the Desktop OAuth client) | `PROJECT` in the gcloud commands; inside `GMAIL_WATCH_TOPIC` | no |
| Supabase project ref | Dashboard → Project Settings → General → Reference ID | `REF` (`supabase link`, the push URL) | no |
| Supabase URL `https://<ref>.supabase.co` | same | `desktop/.env` → `Z8L_SUPABASE_URL` | yes |
| Supabase publishable / anon key | Dashboard → Project Settings → API Keys | `desktop/.env` → `Z8L_SUPABASE_ANON_KEY` | yes |
| Desktop OAuth client id | `GOOGLE_CLIENT_ID` already in `desktop/.env` | function secret `GOOGLE_OAUTH_CLIENT_IDS` (comma separated if more than one) | yes |
| Legacy JWT secret | Dashboard → Project Settings → JWT Keys → Legacy JWT Secret | function secret `RELAY_JWT_SECRET` | **secret** |
| HMAC secret | you generate it: `openssl rand -hex 32` | function secret `RELAY_HMAC_SECRET` | **secret** |
| Pub/Sub topic `projects/<project>/topics/z8l-gmail` | from the step above | function secret `GMAIL_WATCH_TOPIC` | no |
| Push service account email `z8l-push-invoker@<project>.iam.gserviceaccount.com` | from the step above | function secret `PUBSUB_SA_EMAIL` | no |
| Push audience (the gmail-push URL) | `https://<ref>.supabase.co/functions/v1/gmail-push` | function secret `PUBSUB_AUDIENCE` and the `--push-auth-token-audience` flag (they must match exactly) | no |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | injected into every Edge Function by Supabase | nothing to do | **secret** (never copy it anywhere) |

## Scheduled send

The Mac saves a Gmail draft, then `POST`s the draft id, send time, and refresh token to `scheduled-mail`, with the person’s Google access token. The function checks that token the same way `gmail-register` does and stores the row under that account. A `pg_cron` job calls the function every two minutes with `SCHEDULE_INGEST_KEY`. That key never goes in the app. Held reviews are skipped. Message bodies are not stored.

```bash
supabase db push
supabase functions deploy scheduled-mail --no-verify-jwt

supabase secrets set \
  SCHEDULE_INGEST_KEY="$(openssl rand -hex 32)" \
  GOOGLE_CLIENT_ID="the same Desktop OAuth client id" \
  GOOGLE_CLIENT_SECRET="only if that client has a secret" \
  REVIEW_LINK_SECRET="$(openssl rand -hex 32)"
```

Then, in the SQL editor, store the three vault secrets the cron reads. `schedule_ingest_key` is the same string as `SCHEDULE_INGEST_KEY`. `schedule_apikey` is the anon key, only so the function gateway accepts the cron call.

```sql
select vault.create_secret(
  'https://YOUR_PROJECT_REF.supabase.co/functions/v1/scheduled-mail',
  'schedule_function_url'
);
select vault.create_secret('the same SCHEDULE_INGEST_KEY', 'schedule_ingest_key');
select vault.create_secret('the anon key', 'schedule_apikey');
```

The app finds `scheduled-mail` from `Z8L_SUPABASE_URL`. It does not need `SCHEDULE_INGEST_KEY`.

Slack connect posts the loopback code to `slack-oauth`. The function holds the Slack secret and returns the user token.

```bash
supabase secrets set \
  SLACK_CLIENT_ID="the Slack app client id" \
  SLACK_CLIENT_SECRET="the Slack app client secret"

supabase functions deploy slack-oauth --no-verify-jwt

Linear connect posts the loopback code to `linear-oauth`. The function holds the Linear secret and returns the user token.

```bash
supabase secrets set \
  LINEAR_CLIENT_ID="the Linear app client id" \
  LINEAR_CLIENT_SECRET="the Linear app client secret"

supabase functions deploy linear-oauth --no-verify-jwt
```
supabase functions deploy scheduled-mail --no-verify-jwt
```

Muse needs the job inbox. The app opens it with the signed-in Google token. Muse polls the watch URL. By default mail bodies stay on the Mac; the inbox stores only a Gmail thread id and a prompt.

**Fast summaries & replies (opt-in, off by default).** When the user turns on Settings → Plugins → Muse → "Muse summaries & replies", z8l precomputes a summary on thread open and enables composer drafts. Those jobs (`kind: "muse-summary"` / `"composer-draft"`) include a bounded `context` payload — subject, participants, latest messages truncated, existing summary — so Muse answers from the payload instead of reading Gmail first. Context is stripped from plain jobs and capped server-side. A pending `muse-summary` job for a thread is reused instead of duplicated.

Helper protocol for fast jobs (also in the in-app setup message): return only the reply/summary text, short and concise by default, target ~5s. Stream cumulative chunks with `POST /result` `{ "id": "<job id>", "partial_text": "<cumulative text so far>", "status": "streaming" }` (same inbox key) — a partial does **not** ack the job; z8l polls `GET /result/<id>` every 500ms and inserts partials progressively at the caret / into the summary peek. Finish with `POST /result` `{ "id": "<job id>", "text": "<final text>" }`, which acks. Never send mail or save a Gmail draft for these jobs. The helper's watch poll is the latency floor: poll the watch URL every ~5s (not 30s) or the 5s target is unreachable no matter how fast z8l polls results.

```bash
supabase db push
supabase functions deploy muse-inbox --no-verify-jwt
```

`muse-inbox` reuses `GOOGLE_OAUTH_CLIENT_IDS`. `SUPABASE_URL` and the service key are injected.


A daily GitHub Action (`.github/workflows/supabase-keepalive.yml`) runs three reads of `_keepalive` so the free project is not paused for inactivity. That ping does not send mail. Repository secrets for that workflow are `SUPABASE_URL` and `SUPABASE_ANON_KEY`.

## Spaces sync (your account)

Spaces config is stored in Supabase and tied to the Google account you sign in to z8l with. There is no separate sign-up: signing in with Google is the account.

**How the account works.** The app sends its existing Google access token to the `spaces-session` Edge Function. The function checks the token with Google: it must be issued to our OAuth client id and carry a verified email and Google's stable account id (`sub`). It then finds or creates a confirmed Supabase Auth user for that Google account, links them in `z8l_google_accounts` (keyed by `sub`, so a renamed Gmail address keeps its Spaces), and returns a one-hour PostgREST JWT (`role: authenticated`, `sub: <auth user id>`). This uses the same PKCE loopback login z8l already has. No Supabase Google provider and no new redirect URLs are needed, and nobody signs in twice.

**What syncs.** Each Space's name, description, thumbnail choice, rules (domains, emails, exclusions, keyword and label rules), muted people, pins, the Space note, the offline-attachments toggle, timestamps and delete tombstones. Also a small `space_settings` row (for example, whether the Calendar banner was dismissed). The newer edit wins per Space, and the server enforces that inside `z8l_spaces_upsert`.

**What never leaves the Mac.** Mail (headers, bodies, attachments), the 7-day body rule, Calendar events, topic indexes, and each Mac's backfill progress. The app keeps a local `spaces.sqlite` cache, so Spaces work offline and sync when the network is back.

**Security.** RLS is on for every table, and every policy is `user_id = (select auth.uid())`. `anon` has no grants. `z8l_google_accounts` and the account functions are service-role only. The service key stays in the Edge Function, and the app ships only the public URL and anon key.

Deploy (not done yet: the PR only ships the code):

```bash
supabase link --project-ref $REF
supabase db push                                         # adds 20261209230000_spaces.sql
supabase functions deploy spaces-session --no-verify-jwt
# Reuses GOOGLE_OAUTH_CLIENT_IDS and RELAY_JWT_SECRET (legacy JWT secret). SUPABASE_URL and
# SUPABASE_SERVICE_ROLE_KEY are injected by Supabase. Keep the legacy JWT secret enabled: PostgREST
# verifies the Spaces token with it.
```

If the function is not deployed, or `Z8L_SUPABASE_URL` / `Z8L_SUPABASE_ANON_KEY` are missing, Spaces work locally only and the note says "Only on this Mac".

## Settings sync and plugin config

Non-secret settings and plugin options sync through `user_settings` and `user_plugin_configs`. RLS is `user_id = (select auth.uid())`, using the same Spaces JWT as Spaces sync. Plugin API keys and tokens never go in those tables.

Plugin secrets sync through `user_plugin_secrets`. The Mac encrypts each plugin secret with ChaCha20-Poly1305 before upload. The server stores only ciphertext, a nonce, and a key fingerprint. The master key stays on the user's devices. There is no Vault table and no Edge Function for secrets.

Ryan approves the migrations before they run. This PR ships the code only.

```bash
supabase db push                                         # adds 20261222120000_settings_and_plugin_sync.sql
                                                         # and 20261222130000_plugin_secrets_e2ee.sql
```

## Free tier

- **Supabase Free:** 500,000 Edge Function invocations / month, 2 million Realtime messages / month, 200 concurrent Realtime connections, 100 messages / second. Each mailbox change is one Pub/Sub push (one invocation) and one broadcast (one message, plus one delivery per connected app). Each app holds one connection, registers about once an hour (one invocation). A busy mailbox of 200 changes a day is about 6,000 invocations and 6,000 messages a month, so the 200-connection cap is the real ceiling: about 200 signed-in apps online at once.
- **Free projects pause after a week of inactivity.** A paused project drops pushes and the app falls back to polling; open the project in the dashboard to resume it. Any active use keeps it awake.
- **Pub/Sub:** the first 10 GiB a month is free; this uses kilobytes.
- **Gmail:** `users.watch` and `history.list` cost a few quota units each and go through the app's limiter (70 units/s), so push adds well under 1% to peak use.

## Limits and honest caveats

- Public launch needs Google's **restricted-scope verification** and an annual **CASA** security assessment (see the top-level README). While the OAuth app is in **Testing**, only **100 test users** can sign in, and Google expires their refresh tokens after 7 days, so they sign in again weekly.
- The policy and the functions are tested with mocks and a model of the join rule. The RLS policy has not been exercised against a live Supabase Realtime server from this repo, so do a first-run check: sign in with two accounts and confirm each only ever receives its own pings.
- `gmail-register` is open to the internet by design (it authenticates by Google token). Add an Edge Function rate limit or Cloudflare in front if it is ever abused. Registering costs one invocation.
