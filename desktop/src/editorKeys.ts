import { desktopAPI } from "./desktopApi";
import { moveComposerLines } from "./composerLines";
import { eventMatchesShortcut } from "./shortcuts";

export type EditorKey = { key: "ArrowUp" | "ArrowDown"; repeat: boolean };

type Snap = { editor: HTMLElement; range: Range; at: number };

type Slot = {
  listening: boolean;
  ipc: boolean;
  onKey: (event: KeyboardEvent) => void;
  apply: (payload: EditorKey) => boolean;
  remember: () => void;
};

const slot: Slot = ((globalThis as { __z8lLineMove?: Slot }).__z8lLineMove ??= {
  listening: false,
  ipc: false,
  onKey: () => {},
  apply: () => false,
  remember: () => {},
});

let previous: Snap | null = null;
let stable: Snap | null = null;
let frozen: Snap | null = null;
let highlighted: Snap | null = null;
let altDown = false;
let altUpAt = 0;
let moving = false;
let restoring = false;
let handled = false;
let caretGen = 0;
let restoredAt = 0;
let altHold: ReturnType<typeof setTimeout> | undefined;
let clearHighlight: ReturnType<typeof setTimeout> | undefined;

function composerFrom(node: Node | null): HTMLElement | null {
  const el = node instanceof Element ? node : node?.parentElement ?? null;
  const editor = el?.closest(".composer-editor");
  return editor instanceof HTMLElement ? editor : null;
}

function composerEditor(): HTMLElement | null {
  const fromFocus = composerFrom(document.activeElement);
  if (fromFocus) return fromFocus;
  return composerFrom(document.getSelection()?.anchorNode ?? null);
}

function capture(): Snap | null {
  const selection = document.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  const editor = composerFrom(range.startContainer);
  if (!editor) return null;
  return { editor, range: range.cloneRange(), at: performance.now() };
}

function samePoint(a: Range, b: Range): boolean {
  return a.startContainer === b.startContainer && a.startOffset === b.startOffset && a.endContainer === b.endContainer && a.endOffset === b.endOffset;
}

function holdingAlt(): boolean {
  return altDown || performance.now() - altUpAt < 150;
}

function keepHighlight(snap: Snap) {
  if (clearHighlight !== undefined) clearTimeout(clearHighlight);
  clearHighlight = undefined;
  highlighted = snap;
  frozen = snap;
  stable = snap;
}

/** Keep the caret from before macOS jumps to another paragraph. A highlight stays until the caret sits still. */
function remember() {
  if (moving || restoring) return;
  const snap = capture();
  if (!snap) return;
  if (!snap.range.collapsed) {
    keepHighlight(snap);
    return;
  }
  if (altDown || performance.now() - restoredAt < 80) return;
  if (highlighted) {
    if (clearHighlight !== undefined) clearTimeout(clearHighlight);
    clearHighlight = setTimeout(() => {
      clearHighlight = undefined;
      const nowSnap = capture();
      if (nowSnap && !nowSnap.range.collapsed) {
        keepHighlight(nowSnap);
        return;
      }
      highlighted = null;
      if (nowSnap) {
        frozen = nowSnap;
        stable = nowSnap;
      }
    }, 120);
    return;
  }
  if (stable && snap.editor === stable.editor && samePoint(stable.range, snap.range)) {
    stable = snap;
    frozen = snap;
    return;
  }
  previous = stable;
  stable = snap;
  frozen = snap;
}

function place(snap: Snap | null) {
  if (!snap || !snap.range.startContainer.isConnected) return;
  const selection = document.getSelection();
  if (!selection) return;
  try {
    selection.removeAllRanges();
    selection.addRange(snap.range);
  } catch {
    /* The saved caret is no longer in the draft. */
  }
}

/**
 * A paragraph jump updates the caret in the same instant as the chord.
 * The caret that sat still is the line the user asked to move.
 */
function restoreCaret(editor: HTMLElement) {
  const live = capture();
  if (live && live.editor === editor && !live.range.collapsed) {
    keepHighlight(live);
    return;
  }
  if (highlighted && highlighted.editor === editor && highlighted.range.startContainer.isConnected) {
    place(highlighted);
    return;
  }
  const now = performance.now();
  const jumped =
    previous != null &&
    stable != null &&
    previous.editor === editor &&
    stable.editor === editor &&
    now - stable.at < 80 &&
    now - previous.at > 80 &&
    previous.range.startContainer.isConnected;
  const held = holdingAlt() && frozen?.editor === editor ? frozen : null;
  const snap = held ?? (jumped ? previous : stable?.editor === editor ? stable : null);
  place(snap);
}

function chordFor(key: EditorKey["key"], editor: HTMLElement): KeyboardEvent {
  return {
    key,
    code: key,
    altKey: true,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    repeat: false,
    isComposing: false,
    target: editor,
  } as unknown as KeyboardEvent;
}

function direction(event: KeyboardEvent): -1 | 1 | null {
  if (eventMatchesShortcut(event, "moveLineUp")) return -1;
  if (eventMatchesShortcut(event, "moveLineDown")) return 1;
  return null;
}

function moveEditor(editor: HTMLElement, offset: -1 | 1): boolean {
  if (moving || handled) return true;
  moving = true;
  try {
    restoreCaret(editor);
    const restore = moveComposerLines(editor, offset);
    if (!restore) return false;
    handled = true;
    queueMicrotask(() => {
      handled = false;
    });
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    const gen = ++caretGen;
    const put = () => {
      if (gen !== caretGen) return;
      const live = capture();
      if (live && !live.range.collapsed) {
        caretGen++;
        keepHighlight(live);
        return;
      }
      restoring = true;
      restore();
      restoring = false;
      restoredAt = performance.now();
      const saved = capture();
      if (saved && !saved.range.collapsed) keepHighlight(saved);
      else if (!highlighted && saved) frozen = saved;
    };
    put();
    queueMicrotask(put);
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(put);
    // The paragraph command lands after the move and throws the caret to the bottom.
    setTimeout(put, 40);
    return true;
  } finally {
    moving = false;
  }
}

/** Move the focused draft line. Option is already down, so the saved caret wins over a paragraph jump. */
export function moveFocusedComposerLine(offset: -1 | 1): boolean {
  ensureListening();
  const editor = composerEditor() ?? (frozen?.editor.isConnected ? frozen.editor : null);
  if (!editor) return false;
  return moveEditor(editor, offset);
}

/** Move the draft line for a chord macOS did not deliver to the page. */
export function applyEditorKey(payload: EditorKey): boolean {
  ensureListening();
  const editor =
    composerEditor() ??
    (frozen?.editor.isConnected ? frozen.editor : null) ??
    (stable?.editor.isConnected ? stable.editor : null);
  if (!editor) return false;
  const offset = direction(chordFor(payload.key, editor));
  if (offset == null) return false;
  return moveEditor(editor, offset);
}

function releaseAlt() {
  altDown = false;
  altUpAt = performance.now();
  if (altHold !== undefined) clearTimeout(altHold);
  altHold = undefined;
}

function onAlt(event: KeyboardEvent) {
  if (event.type === "keydown") {
    // A missed keyup used to leave Option stuck, so later presses moved an old line.
    const snap = capture();
    if (snap && !snap.range.collapsed) keepHighlight(snap);
    else if (!event.repeat) frozen = snap ?? frozen;
    altDown = true;
    if (altHold !== undefined) clearTimeout(altHold);
    altHold = setTimeout(releaseAlt, 1500);
    return;
  }
  releaseAlt();
}

function onKey(event: KeyboardEvent) {
  if (event.key === "Alt") {
    onAlt(event);
    return;
  }
  if (event.type !== "keydown" || !event.isTrusted) return;
  const offset = direction(event);
  if (offset == null) return;
  const editor = composerEditor();
  const target = event.target;
  if (!editor || !(target instanceof Node) || !editor.contains(target)) return;
  if (!moveEditor(editor, offset)) return;
  event.preventDefault();
  event.stopPropagation();
}

function ensureListening() {
  slot.onKey = onKey;
  slot.apply = applyEditorKey;
  slot.remember = remember;
  const api = typeof window === "undefined" ? null : desktopAPI();
  if (!slot.ipc && api?.onEditorKey) {
    api.onEditorKey((payload) => slot.apply(payload));
    slot.ipc = true;
  }
  if (slot.listening || typeof window === "undefined") return;
  slot.listening = true;
  window.addEventListener("keydown", (event) => slot.onKey(event), true);
  window.addEventListener("keyup", (event) => slot.onKey(event), true);
  document.addEventListener("selectionchange", () => slot.remember());
  remember();
}

ensureListening();

/** Catch the chord when the page does receive it, ahead of the paragraph jump. */
export function installEditorKeyHandler(): () => void {
  ensureListening();
  return () => {};
}
