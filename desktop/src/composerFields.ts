/** Writing fields, in the order Tab visits them. Closed Cc and Bcc are absent until revealed. */
export const COMPOSER_FIELD_ORDER = ["to", "cc", "bcc", "subject", "body"] as const;

export type ComposerFieldName = (typeof COMPOSER_FIELD_ORDER)[number];

/** One roving stop for the format row, after the body. Arrows move inside it. */
export const COMPOSER_TOOLBAR_TAB = "[data-composer-tool], .composer-review-toggle, .composer-send";

export function nextComposerField(
  present: readonly string[],
  current: string,
  delta: 1 | -1,
): ComposerFieldName | null {
  const ordered = COMPOSER_FIELD_ORDER.filter((name) => present.includes(name));
  const index = ordered.indexOf(current as ComposerFieldName);
  if (index < 0) return null;
  return ordered[index + delta] ?? null;
}

/** New message owns Subject outside the reply card. Reply lives on the card itself. */
export function composerSurface(node: HTMLElement): HTMLElement | null {
  return node.closest<HTMLElement>(".compose-new") ?? node.closest<HTMLElement>(".composer-wrap");
}

function fieldElement(surface: ParentNode, name: ComposerFieldName): HTMLElement | null {
  const el = surface.querySelector<HTMLElement>(`[data-composer-field="${name}"]`);
  if (!el || el.closest("[hidden]")) return null;
  return el;
}

export function focusComposerField(from: HTMLElement, delta: 1 | -1): boolean {
  const surface = composerSurface(from);
  const current = from.getAttribute("data-composer-field");
  if (!surface || !current) return false;
  const present = COMPOSER_FIELD_ORDER.filter((name) => fieldElement(surface, name));
  const nextName = nextComposerField(present, current, delta);
  if (!nextName) return false;
  const next = fieldElement(surface, nextName);
  if (!next) return false;
  next.focus({ preventScroll: true });
  return true;
}

const TABBABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled]), [contenteditable="true"], [tabindex]';

function isTabbable(el: HTMLElement): boolean {
  if (el.closest("[hidden]")) return false;
  if (el.hasAttribute("disabled")) return false;
  if (el.tabIndex < 0) return false;
  const style = getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden") return false;
  return el.getClientRects().length > 0;
}

/** The next control after the composer, so Tab from the toolbar does not fall back into the body. */
export function focusAfterComposer(from: HTMLElement): boolean {
  const surface = composerSurface(from);
  if (!surface) return false;
  const next = [...document.querySelectorAll<HTMLElement>(TABBABLE)].find(
    (el) =>
      isTabbable(el) &&
      !surface.contains(el) &&
      (surface.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
  );
  if (!next) return false;
  next.focus({ preventScroll: true });
  return true;
}

/** Shift-Tab from the reply body. Expands a collapsed recipient row, then lands in To. */
export function focusComposerTo(from: HTMLElement): boolean {
  const surface = composerSurface(from);
  if (!surface) return false;
  const to = fieldElement(surface, "to");
  if (to) {
    to.focus({ preventScroll: true });
    return true;
  }
  const opener = surface.querySelector<HTMLElement>("[data-recipient-opener]");
  if (!opener) return false;
  opener.click();
  return true;
}

/** Reply / Reply all sits after the body, not between To and Subject. */
export function focusReplyMode(from: HTMLElement): boolean {
  const surface = composerSurface(from);
  const trigger = surface?.querySelector<HTMLElement>("[data-reply-opener]");
  if (!trigger || trigger.closest("[hidden]")) return false;
  trigger.focus({ preventScroll: true });
  return true;
}

/** Land on the first format control. The body stays ahead of the toolbar in the Tab path. */
export function focusComposerToolbar(from: HTMLElement): boolean {
  const surface = composerSurface(from);
  const toolbar = surface?.querySelector<HTMLElement>(".composer-toolbar");
  if (!toolbar) return false;
  const first = [...toolbar.querySelectorAll<HTMLElement>(COMPOSER_TOOLBAR_TAB)].find(
    (el) => !el.hasAttribute("disabled"),
  );
  if (!first) return false;
  for (const el of toolbar.querySelectorAll<HTMLElement>(COMPOSER_TOOLBAR_TAB)) {
    if (el.hasAttribute("disabled")) continue;
    el.tabIndex = el === first ? 0 : -1;
  }
  first.focus({ preventScroll: true });
  return true;
}
