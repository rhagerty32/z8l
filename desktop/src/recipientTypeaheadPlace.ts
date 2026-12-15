/** Where the people list sits relative to a To, Cc, or Bcc field. */
export type RecipientTypeaheadPlace = {
  left: number;
  top: number;
  maxHeight: number;
  above: boolean;
};

const EDGE = 8;
const GAP = 6;
const MAX_HEIGHT = 320;
const MENU_WIDTH = 340;
/** Open upward only when that side can show the header and a few people. */
const ABOVE_MIN = 160;

export function placeRecipientTypeahead(
  field: { left: number; top: number; bottom: number },
  viewport: { width: number; height: number },
): RecipientTypeaheadPlace {
  const aboveSpace = Math.max(0, field.top - EDGE - GAP);
  const belowSpace = Math.max(0, viewport.height - field.bottom - EDGE - GAP);
  const above = aboveSpace >= ABOVE_MIN || aboveSpace >= belowSpace;
  const room = above ? aboveSpace : belowSpace;
  const width = Math.min(MENU_WIDTH, Math.max(0, viewport.width - EDGE * 2));
  let left = field.left;
  if (left + width > viewport.width - EDGE) left = viewport.width - EDGE - width;
  left = Math.max(EDGE, left);
  return {
    left,
    top: above ? field.top - GAP : field.bottom + GAP,
    maxHeight: Math.min(MAX_HEIGHT, room),
    above,
  };
}
