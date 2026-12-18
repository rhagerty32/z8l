# 002 — Measure HTML mail once, not on every column pixel

Commit: `3e00b7f5`  
Status: TODO

## Why

An in-thread HTML message is a sandboxed iframe. To read its height, the viewer sets the iframe to `1px`, reads `scrollHeight`, then sets the real height. That is a forced layout of the mail document. A `ResizeObserver` on the iframe runs that measure whenever the frame's width changes.

The sidebar and the inspector animate column width for 320ms (`--inspector-col` and the sidebar gap). Each animation frame changes the thread width, so each frame collapses every visible HTML frame to 1px and lays it out again. Opening a thread that mounts new frames does the same once per frame. Scrolling a long thread mounts six more rows at a time (`THREAD_OPEN_ROWS` in `desktop/src/threadWindow.ts`). Each new HTML row pays the 1px measure. That is the hitch when a newsletter is on screen and the window, the sidebar, or the inspector moves.

## Current state

`desktop/src/components/RawHtmlViewer.tsx`, inside the inline branch of `measure`:

```ts
if (inline) {
  const previous = frame.style.height;
  frame.style.height = "1px";
  const contentHeight = Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0);
  const next = inlineFrameHeight(contentHeight);
  frame.style.height = `${next}px`;
  if (previous !== `${next}px`) setHeight((prev) => (prev === next ? prev : next));
  return;
}
```

The width observer in the same effect:

```ts
const onWidth = () => {
  const width = frame.clientWidth;
  if (width === 0 || Math.abs(width - lastWidth) < 2) return;
  lastWidth = width;
  measure();
};
const ro = new ResizeObserver(onWidth);
ro.observe(frame);
```

`inlineFrameHeight` in `desktop/src/htmlFrameSize.ts` clamps the content height between `INLINE_MIN` (180) and `INLINE_MAX` (20000) and adds 2px. Tests live in `desktop/src/htmlFrameSize.test.ts`.

`html.is-panel-resizing` already exists. `desktop/src/components/PanelResizeHandle.tsx` adds it on the document element while a drag is active, and `desktop/src/index.css` turns shell transitions off for that class. Toggle open and close of the sidebar and inspector do not add this class. They animate width.

The 1px trick exists because Chrome reports `scrollHeight` as at least the iframe's current height, so a too-tall frame never shrinks. Do not delete that trick for a real content change. Skip it while the only change is the column width.

## Conventions

Keep the comment style in `RawHtmlViewer.tsx`: say why a browser quirk exists. Use `node:test` and `node:assert/strict`, as `desktop/src/htmlFrameSize.test.ts` does. Do not add a DOM harness. Put the decision in a pure function so the test does not need an iframe.

## Files in scope

- `desktop/src/htmlFrameSize.ts`
- `desktop/src/htmlFrameSize.test.ts`
- `desktop/src/components/RawHtmlViewer.tsx` — the inline `measure` and `onWidth` only

## Out of scope

- `variant === "fill"` and `variant === "sheet"`
- Quote-toggle animation in `threadExpandMotion.ts`
- How many thread rows mount (`threadWindow.ts`)
- CSS column transitions (that is plan 003)

## Steps

1. Add a pure helper in `htmlFrameSize.ts`:

   `shouldReflowHtmlFrame(input: { widthChanged: boolean; contentChanged: boolean; columnResizing: boolean }): boolean`

   Return false when `columnResizing` is true. Return false when neither width nor content changed. Return true when content changed. Return true when width changed and `columnResizing` is false.

2. Test the four cases in `htmlFrameSize.test.ts`.
3. In `RawHtmlViewer.tsx`, `columnResizing` is `document.documentElement.classList.contains("is-panel-resizing")`. Also treat a width change as resizing when the closest `.mail-main` or `.shell` has a width transition in progress. The reliable signal is enough: if you cannot read transition state without a layout, use only `is-panel-resizing` plus a new class the shell adds during the 320ms open and close. If that class does not exist yet, add `is-column-animating` on `document.documentElement` from the sidebar toggle and the inspector toggle, and remove it when the transition ends (`transitionend` on the element that animates, with a 400ms timeout fallback). Search for the functions that toggle the sidebar and the inspector before you add a second listener. `desktop/src/appPrefs.ts` exports `toggleSidebar` and `toggleInspector`. The class belongs next to the code that already toggles those prefs, or in the component that renders the shell (`desktop/src/App.tsx` / `desktop/src/components/Sidebar.tsx`). One class, one place.
4. `onWidth` returns immediately when `shouldReflowHtmlFrame` is false for a width-only change during column motion. It still records `lastWidth` so the next idle change can compare.
5. `measure` for inline content still uses the 1px trick when `shouldReflowHtmlFrame` is true for a content change. It must not set `height: 1px` when the helper returns false.

## Done criteria

From `desktop/`:

```bash
node --experimental-strip-types --test src/htmlFrameSize.test.ts
```

Expected: all tests pass, exit code 0. The new cases are in the output.

## Escape hatch

If skipping the 1px measure leaves a newsletter stuck at the wrong height after the sidebar finishes moving, measure once when `is-column-animating` and `is-panel-resizing` are both gone. Do not measure on the frames in between. If you cannot find a single toggle path and the class would be set from three places with different timing, STOP and report the call sites. Do not invent a timer that measures every 50ms.

## Maintenance

A new panel that changes `.thread-pane` width must set `is-column-animating` or `is-panel-resizing` for the whole move, including the CSS transition. A measure that sets `height: 1px` on a width tick brings the hitch back.
