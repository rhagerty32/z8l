/**
 * Which kind of input moved last, on <html data-list-input="key|pointer">. The hover quick actions stay hidden on the
 * keyboard-focused row (j/k) only while the keyboard is the last thing used; a row that kept focus after a mouse click
 * still shows them. Installed once, from the first row that mounts.
 */
let installed = false;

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
  }, true);
  window.addEventListener("pointermove", () => set("pointer"), { capture: true, passive: true });
  window.addEventListener("pointerdown", () => set("pointer"), { capture: true, passive: true });
}
