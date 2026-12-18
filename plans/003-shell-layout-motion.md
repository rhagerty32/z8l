# 003 — Move the sidebar and inspector without reflowing the thread

Commit: `3e00b7f5`  
Status: TODO

Depends on plan 002 if both land together. 002 stops iframe measure during column motion. This plan removes the motion that changes the thread width every frame. Do 002 first, or land this plan only after 002 is in the tree.

## Why

Opening the sidebar animates `width`, `padding-left`, and `gap` for `0.32s`. Opening the inspector animates the registered custom property `--inspector-col` for the same time. `--inspector-col` is a grid track on `.mail-main` (`grid-template-columns: var(--list-width, 360px) minmax(0, 1fr) var(--inspector-col)`). Interpolating it changes the thread column width on every frame. The thread then reflows text and every HTML iframe.

Drag-resize already avoids this. `html.is-panel-resizing` sets `transition: none` on the shell, the gap, the mail grid, and the inspector. The hitch is the toggle animation, not the drag.

## Current state

`desktop/src/index.css`:

```css
.shell > [data-slot="sidebar-wrapper"] {
  transition:
    padding-left var(--motion-sidebar) var(--ease-sidebar),
    gap var(--motion-sidebar) var(--ease-sidebar);
}
.shell > [data-slot="sidebar-wrapper"] [data-slot="sidebar-gap"] {
  transition: width var(--motion-sidebar) var(--ease-sidebar);
}
.mail-main {
  transition: --inspector-col var(--motion-sidebar) var(--ease-sidebar);
}
.mail-main > .thread-pane,
.mail-main > .thread-workspace {
  transition: margin-right var(--motion-sidebar) var(--ease-sidebar);
}
```

`--motion-sidebar` is `0.32s` near the top of the same file. `@property --inspector-col` is registered as `<length>` so the grid track can interpolate.

The drag override:

```css
html.is-panel-resizing .shell > [data-slot="sidebar-wrapper"],
html.is-panel-resizing [data-slot="sidebar-gap"],
html.is-panel-resizing .mail-main,
html.is-panel-resizing .mail-main > .thread-pane,
html.is-panel-resizing .mail-main > .thread-workspace,
html.is-panel-resizing .inspector-pane,
html.is-panel-resizing .shell-chrome-find {
  transition: none !important;
}
```

Vertical layout already slides the inspector with `transform: translateX(100%)` (`.shell.is-vertical .inspector-pane`). Copy that idea. Do not copy the vertical-layout `width` transition on `.shell.is-vertical .composer-wrap`.

## Conventions

CSS tests follow `desktop/src/inlineImageCss.test.ts`: read `index.css`, strip comments, assert selector bodies with `bodiesFor`. Keep the shell's existing class names (`is-inspector-open`, `data-state="collapsed"`). Do not add a motion library.

## Files in scope

- `desktop/src/index.css` — the rules listed above, and the smallest extra rules needed so the panel still moves
- `desktop/src/inlineImageCss.test.ts` or a new `desktop/src/shellMotion.test.ts` in that style

## Out of scope

- `transform` on `[data-slot="sidebar-container"]` for the collapsed off-canvas peek. That rule is already a transform. Leave it.
- Split-view `will-change: width, height` (only while a split preview is on)
- Composer blur (plan 001)
- Iframe measure (plan 002)
- The drag handle logic in `PanelResizeHandle.tsx`

## Steps

1. Remove `transition: --inspector-col` from `.mail-main` and from the vertical-layout copy of that transition (search for `--inspector-col` in `index.css` and update every transition that lists it). The open and closed values stay. The change is instant.
2. Remove `transition: margin-right` from `.mail-main > .thread-pane` and `.mail-main > .thread-workspace`.
3. Remove `transition: width` from `[data-slot="sidebar-gap"]`. Remove `padding-left` and `gap` from the sidebar-wrapper transition. Keep a `transform` transition on `[data-slot="sidebar-container"]` if it is still the off-canvas slide.
4. If the inspector panel itself should still travel in from the edge, animate `transform` on `.inspector-pane` only, the way `.shell.is-vertical .inspector-pane` already does. The grid track snaps to the open width on the same frame the transform starts. The thread width must not change on the frames after that.
5. Add tests:
   - `.mail-main` body does not contain `transition` of `--inspector-col`
   - `[data-slot="sidebar-gap"]` body does not contain `transition: width` (match the selector the file uses after your edit)
   - `html.is-panel-resizing` still forces `transition: none` on `.mail-main`

## Done criteria

From `desktop/`:

```bash
node --experimental-strip-types --test src/shellMotion.test.ts src/inlineImageCss.test.ts
```

Expected: all tests pass, exit code 0. If the new asserts live in `inlineImageCss.test.ts`, run that file.

## Escape hatch

If snapping the grid makes the inspector overlap the thread for the whole 320ms, the transform is wrong. STOP and report the computed `transform` and the grid track. Do not put `width` or `--inspector-col` back on a transition to hide the overlap.

If a test in `inlineImageCss.test.ts` fails because a selector string changed, update the test to the new selector. Do not weaken an assert that forbids a layout transition.

## Maintenance

A new shell column uses `transform` or an instant track change. It does not transition `width`, `padding`, `gap`, `margin`, or a length custom property that feeds `grid-template-columns`.
