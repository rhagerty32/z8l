import { SMART_CARD_GALLERY } from "./gallerySpec.ts";
import { smartCardFromGallery } from "./mapSpecTexts.ts";
import { SmartCard } from "./SmartCard.tsx";

export function SmartCardsGallery() {
  return (
    <main className="sc-gallery">
      <h1>Smart email cards — 58 variants</h1>
      <div className="sc-gallery-grid">
        {SMART_CARD_GALLERY.map((entry) => (
          <GalleryCell key={entry.id} entry={entry} />
        ))}
      </div>
    </main>
  );
}

function GalleryCell({ entry }: { entry: (typeof SMART_CARD_GALLERY)[number] }) {
  const card = smartCardFromGallery(entry);
  const dark = entry.theme === "dark";
  return (
    <div className={["sc-gallery-cell", dark ? "is-dark" : ""].filter(Boolean).join(" ")}>
      <p className="sc-gallery-label">
        {entry.kind} · {entry.state} · {entry.theme}
      </p>
      <SmartCard card={card} />
    </div>
  );
}
