export type RawEditorKey = {
  type: string;
  key: string;
  alt: boolean;
  meta: boolean;
  control: boolean;
  shift: boolean;
  repeat?: boolean;
};

export type EditorKey = { key: "ArrowUp" | "ArrowDown"; repeat: boolean };

/**
 * macOS turns Option+Up and Option+Down into paragraph commands inside a text field.
 * The page never receives a keydown for that chord.
 */
export function swallowedEditorKey(input: RawEditorKey): EditorKey | null {
  if (input.type !== "keyDown") return null;
  if (!input.alt || input.meta || input.control || input.shift) return null;
  if (input.key !== "ArrowUp" && input.key !== "ArrowDown") return null;
  return { key: input.key, repeat: input.repeat === true };
}
