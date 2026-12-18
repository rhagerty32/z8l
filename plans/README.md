# Frame-time plans

Written against `3e00b7f5`. Default selection: the three frame paths from the performance audit. The user did not pick findings. Later findings stay in the audit and are not planned yet.

| Plan | Finding | Depends on | Status |
| --- | --- | --- | --- |
| [001-composer-glass.md](001-composer-glass.md) | Blur over the scrolling thread | none | TODO |
| [002-html-frame-measure.md](002-html-frame-measure.md) | Iframe height forced to 1px while the column moves | none | TODO |
| [003-shell-layout-motion.md](003-shell-layout-motion.md) | Sidebar and inspector animate layout | do 002 first if both land in one branch | TODO |

001 and 002 can land alone. 003 changes column width over time. 002 must ignore width changes during that motion, or 003 makes the hitch worse.

## Considered and rejected

- Virtualize the thread list. `ConversationList` already windows rows in `listLayout.ts`.
- Slow the Gmail poll. The fallback poll is already a safety net. It does not run on the frame clock.
- Remove the sync-bar transform animation. It uses `transform` and `opacity`. It is cheap.
