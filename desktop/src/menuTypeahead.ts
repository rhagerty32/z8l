/** Jump to the next menu row whose label starts with the typed buffer. */

export function menuTypeaheadIndex(labels: readonly string[], current: number, buffer: string): number {
  const needle = buffer.trim().toLowerCase();
  if (!needle || labels.length === 0) return -1;
  const start = current < 0 ? 0 : current;
  for (let step = 1; step <= labels.length; step += 1) {
    const index = (start + step) % labels.length;
    if (labels[index].trim().toLowerCase().startsWith(needle)) return index;
  }
  return -1;
}
