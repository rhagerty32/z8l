# z8l Gmail push relay (Vercel + Upstash Redis)

A tiny relay so z8l gets instant-ish mail for everyone without each user setting up Google Cloud.
Three Vercel functions, one Upstash Redis database, no dependencies, no mail content. The code is plain JavaScript
(ES modules): Vercel's Node runtime does not resolve `.ts` imports between files, so there is no build step.
Tests: `cd push-relay && npm test`.

```
Gmail --users.watch--> Pub/Sub topic --push (OIDC)--> POST /api/gmail-push     (one Redis SET)
z8l   --POST, Google token--> /api/gmail-register  -> { channel, token, expiresAt, watchTopic, pollSec }
z8l   --GET,  listen token--> /api/gmail-listen    (one Redis GET) -> { historyId | null, pollSec }
```

- **gmail-push**: Pub/Sub's push request. Verifies Google's OIDC token (RS256 against Google's certs; issuer,
  audience, service account email + `email_verified`, expiry), decodes `{emailAddress, historyId}`, stores
  `z8l:ping:<channel>` = historyId with a 7-day expiry. Always 204 for a valid but unusable message so Pub/Sub does
  not retry forever; 401/403 for bad auth; 503 if Redis refuses.
- **gmail-register**: the app proves who it is with its Google access token (checked with Google's `tokeninfo`; its
  `aud`/`azp` must be one of `GOOGLE_OAUTH_CLIENT_IDS`) or an ID token. The relay derives the channel id
  (first 128 bits of `HMAC-SHA256(RELAY_HMAC_SECRET, "z8l-gmail-push:v1:" + lowercase email)`, so the address is never
  stored) and returns a 1-hour HS256 listen token bound to it, plus the watch topic and the poll interval.
- **gmail-listen**: the channel is taken **only** from the verified listen token, never from the request, so an app
  can read its own channel and nothing else.
- Why short polling, not a held connection: see "Free-tier math". Upstash's REST API has no blocking reads, and a
  held Vercel function bills 2 GB of provisioned memory for its whole lifetime.

Current production: project `z8l-push-relay` on the separate z8l Vercel account, deployed from files (the account has
no GitHub login connection yet, so it is not auto-deploying from this branch). To make pushes deploy automatically,
connect GitHub under the account's Login Connections, then Project → Settings → Git → connect `rhagerty32/z8l`,
and set Root Directory to `push-relay`.

## Environment variables (Vercel project settings; none are ever in the app)

| Name | Value |
|---|---|
| `RELAY_HMAC_SECRET` | random, 32+ bytes (`openssl rand -hex 32`). Changing it re-keys every channel (apps re-register by themselves). |
| `RELAY_JWT_SECRET` | random, 32+ bytes. Changing it signs everyone out of listening for up to an hour. |
| `GOOGLE_OAUTH_CLIENT_IDS` | comma-separated OAuth client id(s) of the z8l app (the `GOOGLE_CLIENT_ID` in `desktop/.env`). |
| `PUBSUB_AUDIENCE` | exactly the push URL below, `https://<your-domain>/api/gmail-push`. Must equal `--push-auth-token-audience`. |
| `PUBSUB_SA_EMAIL` | `z8l-push-invoker@<gcp-project>.iam.gserviceaccount.com` (the push subscription's service account). |
| `GMAIL_WATCH_TOPIC` | `projects/<gcp-project>/topics/z8l-gmail` (what the app passes to `users.watch`). |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | injected by the Upstash integration (`UPSTASH_REDIS_REST_URL` / `_TOKEN` also work). |
| `RELAY_POLL_SECONDS` | optional, default 30, clamped 10..300. The app obeys it, so this is the free-tier dial. |
| `RELAY_DISABLED` | optional kill switch: `1` makes listen answer 503 and the apps fall back to plain polling. |

## Setup

1. **Vercel**: import this folder as a project (`Root Directory: push-relay`, Framework: Other, no build command).
   Production alias is `https://<project>.vercel.app`; that is the **push URL** base and the app's `Z8L_RELAY_URL`.
2. **Upstash**: Project → Storage → Create → Upstash (Redis), Free plan, region next to the functions
   (default `iad1` ⇒ `us-east-1`). Connect it to the project for all environments, then redeploy so the
   `KV_REST_API_*` variables are present. Turn on "eviction" (it is only pings).
3. **Env vars** from the table above, then redeploy.
4. **Google Cloud** (once; replace `PROJECT`, and use your real push URL). The topic must live in the same project as
   the OAuth client:

```bash
PROJECT=your-gcp-project
PUSH_URL=https://z8l-push-relay.vercel.app/api/gmail-push   # your real production URL

gcloud config set project "$PROJECT"
gcloud services enable gmail.googleapis.com pubsub.googleapis.com

gcloud pubsub topics create z8l-gmail
gcloud pubsub topics add-iam-policy-binding z8l-gmail \
  --member=serviceAccount:gmail-api-push@system.gserviceaccount.com --role=roles/pubsub.publisher

gcloud iam service-accounts create z8l-push-invoker --display-name="z8l push invoker"
PROJECT_NUMBER=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')
gcloud iam service-accounts add-iam-policy-binding \
  z8l-push-invoker@"$PROJECT".iam.gserviceaccount.com \
  --member=serviceAccount:service-"$PROJECT_NUMBER"@gcp-sa-pubsub.iam.gserviceaccount.com \
  --role=roles/iam.serviceAccountTokenCreator

gcloud pubsub subscriptions create z8l-gmail-relay --topic=z8l-gmail \
  --push-endpoint="$PUSH_URL" \
  --push-auth-service-account=z8l-push-invoker@"$PROJECT".iam.gserviceaccount.com \
  --push-auth-token-audience="$PUSH_URL" \
  --ack-deadline=10 --message-retention-duration=1h --expiration-period=never
```

   Then set `PUBSUB_AUDIENCE=$PUSH_URL`, `PUBSUB_SA_EMAIL=z8l-push-invoker@$PROJECT.iam.gserviceaccount.com`,
   `GMAIL_WATCH_TOPIC=projects/$PROJECT/topics/z8l-gmail`, `GOOGLE_OAUTH_CLIENT_IDS=<client id>` in Vercel and redeploy.
5. **App**: `desktop/.env` gets `Z8L_RELAY_URL=https://<your-domain>` (public, not a secret).

Vercel Deployment Protection must not cover production (Pub/Sub cannot send Vercel's bypass header). New projects
protect preview URLs only; leave Production on "public".

## Smoke tests

```bash
BASE=https://z8l-push-relay.vercel.app
curl -si -X POST $BASE/api/gmail-register -H 'authorization: Bearer nope' | head -1   # 401
curl -si -X POST $BASE/api/gmail-push | head -1                                         # 401
curl -si $BASE/api/gmail-listen | head -1                                               # 401
```

## Free-tier math (Vercel Hobby + Upstash Free)

Limits checked against the current pricing pages: Vercel Hobby includes 1M function invocations, 4 CPU-hours (Active
CPU) and 360 GB-hours provisioned memory a month, 100 GB transfer; Upstash Redis Free is 500K commands a month,
250 MB, 10 GB bandwidth, one free database per account.

One always-on app polling every 30 s makes 2,880 listens a day, 86,400 a month. Five apps is 432,000.

| 5 apps, 30 s polls, month | Estimate | Allowance | Used |
|---|---|---|---|
| Vercel invocations (listen 432,000 + register ~3,600 + pushes ~15,000) | ~450K | 1M | ~45% |
| Upstash commands (one GET per listen + one SET per push) | ~447K | 500K | ~89% |
| Vercel Active CPU (~10 ms a call) | ~1.3 h | 4 h | ~32% |
| Vercel provisioned memory (~60 ms × 2 GB × 450K) | ~15 GB-h | 360 GB-h | ~4% |

**Upstash commands are the binding limit, so 5 apps fits with about 10% headroom.** Dials: `RELAY_POLL_SECONDS=45`
gives about 290K commands (room for ~8 apps); 20 s would need ~650K and break the cap. A held-open design instead
costs 5 apps × 720 h = 3,600 connection-hours against 180 instance-hours of memory allowance, which is why it is not
used. When a limit is hit the relay answers 503, apps show Error in Settings and fall back to polling every minute,
so nothing breaks, it only gets slower.
