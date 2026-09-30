const SCROLLER_SELECTOR = [
  ".list-scroll",
  ".thread-scroll",
  ".sidebar-nav",
  ".settings-body",
  ".settings-sidebar-nav",
  ".inspector-scroll",
  "[data-slot='sidebar-content']",
  ".thread-settings-preview-thread",
  ".raw-sheet-body",
  ".sig-palette",
  ".sig-canvas",
  ".sig-inspector",
  ".attach-preview-body",
  ".command-palette-list",
  ".keyboard-help-list",
  ".composer-editor",
  ".composer-toolbar-groups",
  ".composer-toolbar-buttons",
].join(",");

const HORIZONTAL_SELECTOR = ".composer-toolbar-groups, .composer-toolbar-buttons";

const EDGE = 1;

function setVar(el: HTMLElement, name: string, on: boolean) {
  const next = on ? "var(--scroll-fade-size)" : "0px";
  if (el.style.getPropertyValue(name) !== next) el.style.setProperty(name, next);
}

function updateScroller(el: HTMLElement) {
  if (el.matches(HORIZONTAL_SELECTOR)) {
    const xOverflow = el.scrollWidth - el.clientWidth > EDGE;
    setVar(el, "--scroll-fade-left", xOverflow && el.scrollLeft > EDGE);
    setVar(el, "--scroll-fade-right", xOverflow && el.scrollLeft + el.clientWidth < el.scrollWidth - EDGE);
    return;
  }
  const yOverflow = el.scrollHeight - el.clientHeight > EDGE;
  setVar(el, "--scroll-fade-top", yOverflow && el.scrollTop > EDGE);
  setVar(el, "--scroll-fade-bottom", yOverflow && el.scrollTop + el.clientHeight < el.scrollHeight - EDGE);
}

export function initScrollFade() {
  const observed = new WeakSet<HTMLElement>();
  const resizeObserver = new ResizeObserver((entries) => {
    for (const entry of entries) {
      if (entry.target instanceof HTMLElement) updateScroller(entry.target);
    }
  });
  const bind = (el: HTMLElement) => {
    if (observed.has(el)) {
      updateScroller(el);
      return;
    }
    observed.add(el);
    resizeObserver.observe(el);
    updateScroller(el);
  };
  let raf = 0;
  const refreshAll = () => {
    document.querySelectorAll<HTMLElement>(SCROLLER_SELECTOR).forEach(bind);
  };
  const schedule = () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      refreshAll();
    });
  };

  document.addEventListener(
    "scroll",
    (event) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.matches(SCROLLER_SELECTOR)) updateScroller(target);
    },
    { capture: true, passive: true },
  );
  window.addEventListener("resize", schedule);
  new MutationObserver(schedule).observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  refreshAll();
}
