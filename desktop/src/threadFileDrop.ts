/** A file drop on a row opens that thread, unless the caller asked to stay put. */
export function threadOpenedByFileDrop(input: {
  stay: boolean;
  selectedID: string | null;
  composing: boolean;
  threadID: string;
}): boolean {
  if (input.stay) return false;
  return input.selectedID !== input.threadID || input.composing;
}
