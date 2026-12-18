# 001 — Stop blurring the thread under the composer

Commit: `3e00b7f5`  
Status: TODO

## Why

The reply composer sits on top of the thread. Its card uses `backdrop-filter: blur(16px)`. Every scroll frame samples the mail behind that card, including sandboxed HTML iframes, and blurs it. That is the hitch while a thread scrolls. The idle glass look can stay. The blur must be off while the thread moves and while a column width is changing.

## Current state

`desktop/src/index.css` (the comment is in the file):

```css
.thread-pane .composer-card {
  background: color-mix(in srgb, var(--bg-elev) 80%, transparent);
  -webkit-backdrop-filter: blur(16px) saturate(1.08);
  backdrop-filter: blur(16px) saturate(1.08);
}
```

Light theme uses `blur(12px)` on the same card (`:root[data-theme="light"]` and the `prefers-color-scheme: light` block).

The card is inside `.thread-pane > .composer-dock`, which is `position: absolute` at the bottom of the pane (`desktop/src/index.css` around the `.thread-pane > .composer-dock` rule). The messages scroll in `.thread-scroll`, a sibling under the dock, not a parent of it.

`desktop/src/components/Thread.tsx` already marks the scroller while it moves:

```ts
function noteThreadScrolling(el: HTMLElement) {
  if (!threadScrolling) {
    threadScrolling = true;
    el.classList.add("is-scrolling");
  }
  // removes the class after THREAD_SCROLL_IDLE_MS (140)
}
```

That class is on `.thread-scroll`, not on `.thread-pane`. A CSS rule `.thread-scroll.is-scrolling` cannot see the composer.

`.composer-editor` is also in the scroll-fade mask group in `desktop/src/index.css` (the rule that sets `mask-image` from `--scroll-fade-top`). The editor sits inside the blurred card. A mask inside a backdrop-filter is a second full-frame sample. `desktop/src/scrollFade.ts` drives those variables.

## Conventions

Match `desktop/src/inlineImageCss.test.ts`. It reads `index.css`, strips comments, and asserts selector bodies. Do not add a browser test. Do not change the composer markup in `desktop/src/components/Composer.tsx` unless a class on an existing element is the only way to reach the card. Prefer a class the thread already owns.

## Files in scope

- `desktop/src/components/Thread.tsx` — `noteThreadScrolling` only
- `desktop/src/index.css` — composer card blur, and the mask list if `.composer-editor` is on it
- `desktop/src/inlineImageCss.test.ts` — or a new `desktop/src/composerGlass.test.ts` in the same style

## Out of scope

- The solid color, radius, and border of the card
- Settings, command palette, and any other blur
- `scrollFade.ts` behavior for the sidebar and settings (plan 003 does not own that either; leave it unless you must drop `.composer-editor` from the mask list)

## Steps

1. In `noteThreadScrolling`, also add and remove `is-scrolling` on the closest `.thread-pane`. Remove it in the same timer that removes it from the scroller. If the pane is missing, keep the current scroller behavior.
2. Add CSS so `.thread-pane.is-scrolling .composer-card` and `html.is-panel-resizing .thread-pane .composer-card` set `-webkit-backdrop-filter` and `backdrop-filter` to `none`, and set the background to `var(--bg-elev)`. Cover the light-theme rules too. The idle rule stays as it is.
3. Remove `.composer-editor` from the scroll-fade mask selector list. The editor must not use `mask-image`. Do not remove the mask from `.sidebar-nav` or `.settings-body`.
4. Add tests that assert:
   - the idle `.thread-pane .composer-card` rule still contains `backdrop-filter: blur(16px)`
   - `.thread-pane.is-scrolling .composer-card` contains `backdrop-filter: none`
   - `html.is-panel-resizing .thread-pane .composer-card` contains `backdrop-filter: none`
   - `.composer-editor` is not a selector on the `mask-image` rule

## Done criteria

From `desktop/`:

```bash
node --experimental-strip-types --test src/inlineImageCss.test.ts src/composerGlass.test.ts
```

If you extend `inlineImageCss.test.ts` instead of a new file, run that file only. Expected: all tests pass, exit code 0.

## Escape hatch

If `is-scrolling` on the pane also hides message hover (`.thread-scroll.is-scrolling .bubble-row::before`), STOP. The hover rule must stay scoped to `.thread-scroll`. Do not copy the class onto an ancestor that those selectors match by accident. Check the selectors before you finish.

## Maintenance

Any new glass layer over `.thread-scroll` must use the same `is-scrolling` and `is-panel-resizing` off switch. A new mask on a node inside `.composer-card` brings the hitch back.
