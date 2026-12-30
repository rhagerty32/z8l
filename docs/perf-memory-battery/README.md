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
