# Memory + battery budgets (Dec 29, 2026 bench)

Measured on Ryan's M2 Max (64GB, on battery) with the dev profile
(`z8l-dev` / `z8l-desktop-dev`, ~2,061 stored conversations — prod is ~15k,
so prod main/renderer will sit higher). Real app launched from a production
build, driven over CDP; Ryan was actively using the machine, so treat CPU
numbers as ±noise, not lab values. RSS sums double-count shared Electron
framework pages; physical footprint (`footprint -p`) is the honest total.

## Baseline (before) → after idle-wakeup fixes

| Metric | Before | After | Budget |
| --- | ---: | ---: | ---: |
| Idle RSS sum, settled 80s | 933 MB | 938 MB | ≤ 1,000 MB (dev profile) |
| Idle physical footprint | ~561 MB | ~560 MB | ≤ 650 MB |
| Idle CPU, 60s window | 0.99 CPU-s (1.65% of 1 core) | 0.57 CPU-s (0.95%) | ≤ 0.60 CPU-s/min |
| Idle main-process CPU | 0.64 CPU-s/min | 0.29 CPU-s/min | ≤ 0.35 CPU-s/min |
| Soak RSS drift, 6 scroll+search cycles | 1,044 → 1,047 MB (flat) | — | ≤ +30 MB over 6 cycles |
| Chromium disk cache | ~1.2 GB, uncapped | capped 512 MB | ≤ 512 MB |

Per-process idle (RSS / footprint, before): main 313/148 MB, renderer
217/99, GPU 90/183, search utility 229/91, network 38/7, dictation helper
39/31, crashpad 5/2. Under scroll/search/compose loads RSS peaks ~1,080 MB;
GPU footprint grows to ~300 MB after scrolling (raster/IOSurface cache) —
the largest single footprint line and the next thing to attack if footprint
matters more than wakeups. Dictation prewarm at launch costs only the
39 MB helper; the 473 MB parakeet model is not resident until dictation
actually runs, and the helper unloads after 15 idle minutes.

## Wakeup audit (idle, inbox open, nothing happening)

Removed / demand-gated in this branch:

- `localSearchHost`: 500ms `COUNT(*)` poll forever → recount on mailbox
  change (existing debounce) + the existing 30s account tick.
- `pushHealth` monitor: broadcast to all renderers on every 2s health tick
  even when unchanged → emit only on material change (grace timer still
  fires the visibility flip). Renderer `PushHealthIndicator` 4s poll removed;
  initial read + broadcast cover it.
- `typingPresence`: 2s pulse + 1s sweep ran from launch → timers only run
  while a draft has text / a thread view is open / a typer or retry is live.
- Disk cache capped at 512 MB (`disk-cache-size` switch).

Still running at idle, by design (next candidates, in order):

- `scheduledNotifications`: 1s native delegate re-install + activation-file
  check. Click latency is the constraint; an fs.watch + slower re-install
  could cut this, needs care around delegate replacement.
- Sync fallback poll 30s focused / 120s background (push is primary),
  relay heartbeat 25s, search history poll 2min, account check 30s,
  APNs check 5min, settings pull 15min, telemetry minute tick + hourly flush.
- Renderer 30s clocks (list timestamps, shell chrome) — three timers that
  could share one minute-aligned tick.
- Mail watcher (quit-time process): 5s tick, 45s Gmail poll when UI closed.

## Regression guard

`electron/idleTimers.test.ts` fails CI on any bare sub-second `setInterval`
in `electron/` or `src/` (allowlist needs a justification comment).
`electron/pushHealth.test.ts` pins the no-rebroadcast behavior. Re-run the
bench after touching sync/search/dictation startup paths and compare against
the budgets above; a >10% idle-CPU or >50 MB footprint regression needs a
reason in the PR.

## Lightweight round (Dec 29, 2026, later)

Scope: embedding peak, renderer retention, search-utility residency, eager spawns.
GPU-process and further idle-CPU work were explicitly skipped this round.

| Target | Before | After |
| --- | ---: | ---: |
| Embedding burst peak RSS (512 synthetic 260-word chunks, batch 32 in, 2 threads, bge-small) | 943 MB, 23.9 chunks/s, 42.8 CPU-s | 336 MB, 24.8 chunks/s, 41.1 CPU-s |
| Query embedder residency before first search | ONNX session loaded at launch (~90 MB RSS; release returns nothing to the OS, measured) | Loaded on first semantic query (~120 ms, after the exact stage emits); vectors + indexer still start at launch |
| Dictation helper at launch | Spawned every launch, ~31 MB footprint for 15 idle minutes | Not spawned at launch; renderer prewarms on composer-visible and dictation hover/focus |
| Renderer thread-body cache | 64 threads, no byte bound | 64 threads and ≤24M retained chars (protected/newest exempt) |
| Message-body / peel caches | 600 / 400 entries, no byte bound | Same counts, ≤12M retained chars each |
| PDF page/thumb caches | 8 / 200 entries keyed by the source data URL itself | Same counts, ≤24M / ≤16M key chars |
| Video poster / waveform / sheet-grid caches | Unbounded Maps | 64 (≤8M chars) / 128 / 48 entries |

Embedding change: inference runs are length-sorted and capped at 1,536 padded
tokens (batch × longest sequence), because peak activation memory scales with
padded tokens, not batch count. Short texts still batch 32 per run. Recall on
the 100-query eval sample (vector-only, 100 docs): batch-32 MRR 0.833,
token-budget MRR 0.847, batch-1 reference 0.842; mean cosine vs batch-1
0.997. Dynamic-quantization scales already made vectors batch-composition
dependent before this change; the smaller runs sit closer to the batch-1
query embedding. Existing stored vectors stay valid — no re-embed needed.

Not done, as options: idle-unloading the query embedder (measured: footprint
unchanged after release, so it saves nothing); deferring the whole search
utility (the indexer must run for index freshness); the Chromium audio
service spawn on first media element (~37 MB, functional); byte-bounding the
24-entry attachment fetch cache (values are promises; would need a
resolve-time weigh-in).
