/** Stamp a small DEV mark onto a Dock icon bitmap. macOS bitmaps are BGRA. */

const GLYPHS: Record<string, string[]> = {
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
};

function setPixel(bitmap: Buffer, width: number, x: number, y: number, b: number, g: number, r: number, a: number): void {
  if (x < 0 || y < 0 || x >= width) return;
  const i = (y * width + x) * 4;
  if (i < 0 || i + 3 >= bitmap.length) return;
  bitmap[i] = b;
  bitmap[i + 1] = g;
  bitmap[i + 2] = r;
  bitmap[i + 3] = a;
}

function fillRoundRect(
  bitmap: Buffer,
  width: number,
  height: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  radius: number,
  color: [number, number, number, number],
): void {
  const r2 = radius * radius;
  for (let y = y0; y < y0 + h && y < height; y += 1) {
    for (let x = x0; x < x0 + w && x < width; x += 1) {
      const dx = x < x0 + radius ? x0 + radius - x : x >= x0 + w - radius ? x - (x0 + w - radius - 1) : 0;
      const dy = y < y0 + radius ? y0 + radius - y : y >= y0 + h - radius ? y - (y0 + h - radius - 1) : 0;
      if (dx && dy && dx * dx + dy * dy > r2) continue;
      setPixel(bitmap, width, x, y, color[0], color[1], color[2], color[3]);
    }
  }
}

function drawGlyph(
  bitmap: Buffer,
  width: number,
  glyph: string[],
  x0: number,
  y0: number,
  scale: number,
): void {
  for (let row = 0; row < glyph.length; row += 1) {
    for (let col = 0; col < glyph[row].length; col += 1) {
      if (glyph[row][col] !== "1") continue;
      for (let dy = 0; dy < scale; dy += 1) {
        for (let dx = 0; dx < scale; dx += 1) {
          setPixel(bitmap, width, x0 + col * scale + dx, y0 + row * scale + dy, 255, 255, 255, 255);
        }
      }
    }
  }
}

export function stampDevBadge(bitmap: Buffer, width: number, height: number): Buffer {
  const out = Buffer.from(bitmap);
  const badgeW = Math.max(28, Math.round(width * 0.46));
  const badgeH = Math.max(14, Math.round(height * 0.22));
  const inset = Math.max(4, Math.round(width * 0.06));
  const x0 = width - badgeW - inset;
  const y0 = height - badgeH - inset;
  fillRoundRect(out, width, height, x0, y0, badgeW, badgeH, Math.round(badgeH / 2), [36, 92, 214, 255]);

  const scale = Math.max(1, Math.round(badgeH / 12));
  const textW = (5 + 1) * 3 * scale - scale;
  const textH = 7 * scale;
  let x = x0 + Math.round((badgeW - textW) / 2);
  const y = y0 + Math.round((badgeH - textH) / 2);
  for (const letter of ["D", "E", "V"]) {
    drawGlyph(out, width, GLYPHS[letter], x, y, scale);
    x += 6 * scale;
  }
  return out;
}
