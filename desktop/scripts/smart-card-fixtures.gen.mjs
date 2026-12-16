import { writeFileSync, readFileSync } from "node:fs";

const spec = JSON.parse(readFileSync("/tmp/spec/spec.json", "utf8"));

function slug(card) {
  if (card.name.startsWith("01")) return "drive";
  if (card.name.startsWith("03")) return "github";
  if (card.name.startsWith("04")) return "linear";
  if (card.name.startsWith("05")) return "figma";
  if (card.name.startsWith("06")) return "newsletter";
  if (card.name.startsWith("07")) return "order";
  if (card.name.startsWith("08")) return "flight";
  if (card.name.startsWith("09")) return "hotel";
  if (card.name.startsWith("10")) return "receipt";
  if (card.name.startsWith("11")) return "bill";
  if (card.name.startsWith("12")) return "travel";
  return card.name;
}

function stateKey(s) {
  return s.replace(/\s*·\s*/g, "-").replace(/\s+/g, "-").toLowerCase();
}

const entries = [];
for (const card of spec.cards) {
  const kind = slug(card);
  for (const v of card.variants) {
    const state = stateKey(v.state);
    const theme = v.theme;
    const id = `${kind}:${state}:${theme}`;
    entries.push({
      id,
      kind,
      state: v.state,
      theme,
      texts: v.texts ?? [],
      icons: v.icons ?? [],
      w: v.w,
      h: v.h,
    });
  }
}

const out = `/** Auto-generated from design spec/spec.json. Do not edit by hand. */\nexport type SmartCardGalleryEntry = {\n  id: string;\n  kind: string;\n  state: string;\n  theme: "light" | "dark";\n  texts: string[];\n  icons: string[];\n  w: number;\n  h: number;\n};\n\nexport const SMART_CARD_GALLERY: SmartCardGalleryEntry[] = ${JSON.stringify(entries, null, 2)};\n\nexport const SMART_CARD_KINDS = ${JSON.stringify([...new Set(entries.map((e) => e.kind))])} as const;\n`;
writeFileSync(new URL("../src/smartCards/gallerySpec.ts", import.meta.url), out);
console.log("wrote", entries.length, "variants");