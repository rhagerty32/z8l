/**
 * Which kind of input moved last, on <html data-list-input="key|pointer">. The hover quick actions stay hidden on the
 * keyboard-focused row (j/k) only while the keyboard is the last thing used; a row that kept focus after a mouse click
 * still shows them. Installed once, from the first row that mounts.
 */
let installed = false;
/** Last click that removed a row. The next row lands here, and :hover does not update until the pointer moves. */
let hotPoint: { x: number; y: number } | null = null;

function clearQuickHot() {
  document.querySelectorAll(".conv-row.is-quick-hot").forEach((row) => row.classList.remove("is-quick-hot"));
}

function revealQuickRow() {
  if (!hotPoint) return;
  clearQuickHot();
  const hit = document.elementFromPoint(hotPoint.x, hotPoint.y);
  const row = hit instanceof Element ? hit.closest(".conv-row") : null;
  if (!(row instanceof HTMLElement)) return;
  if (row.classList.contains("is-split-source") || row.querySelector(".name-rename")) return;
  row.classList.add("is-quick-hot");
}

/** Keep the quick actions visible on the row that slid under a stationary pointer. */
export function holdQuickRow(x: number, y: number): void {
  hotPoint = { x, y };
  requestAnimationFrame(revealQuickRow);
}

function releaseQuickRow(x: number, y: number) {
  if (!hotPoint) return;
  if (Math.hypot(x - hotPoint.x, y - hotPoint.y) < 4) return;
  hotPoint = null;
  clearQuickHot();
}

export function installListInputMode(): void {
  if (installed || typeof document === "undefined") return;
  installed = true;
  const root = document.documentElement;
  const set = (mode: "key" | "pointer") => {
    if (root.dataset.listInput !== mode) root.dataset.listInput = mode;
  };
  window.addEventListener("keydown", (event) => {
    // A bare modifier is usually the start of a cmd-click, not keyboard navigation.
    if (event.key === "Meta" || event.key === "Shift" || event.key === "Control" || event.key === "Alt") return;
    set("key");
    hotPoint = null;
    clearQuickHot();
  }, true);
  window.addEventListener("pointermove", (event) => {
    set("pointer");
    releaseQuickRow(event.clientX, event.clientY);
  }, { capture: true, passive: true });
  window.addEventListener("pointerdown", () => set("pointer"), { capture: true, passive: true });
}
