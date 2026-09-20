export function stepPersonItem(length: number, current: number, key: string, shiftTab = false): number {
  if (length <= 0) return -1;
  const last = length - 1;
  if (key === "Home") return 0;
  if (key === "End") return last;
  const forward = key === "ArrowDown" || key === "ArrowRight" || (key === "Tab" && !shiftTab);
  if (forward) return current < 0 ? 0 : (current + 1) % length;
  return current < 0 ? last : (current - 1 + length) % length;
}
