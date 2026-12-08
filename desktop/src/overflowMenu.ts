/** Meatball / thread-more: leave the click to the trigger so a second press can close. */
export function isOverflowMenuTrigger(target: EventTarget | null): boolean {
  const el = target as { closest?: (selector: string) => unknown } | null;
  if (!el || typeof el.closest !== "function") return false;
  return Boolean(el.closest("[data-row-action='more'], [data-thread-action='more']"));
}
