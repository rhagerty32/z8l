import { formatByteSize, type OsDragPreview } from "../localFileDrop";

/**
 * Shared artwork for the whole drop-overlay family (general can-drop, thread
 * row, Attach-vs-Drive split, and can't-drop): three tilted file cards —
 * document, image, video — with a green check badge when the drop lands and
 * a red no badge when it cannot. Card size rides on --drop-card (64px in the
 * window overlay, smaller in the thread pane) so every state matches.
 */
export function DropArtwork({ badge }: { badge: "ok" | "no" | "none" }) {
  return (
    <span className="drop-art" aria-hidden>
      <span className="drop-art-card is-doc">
        <svg viewBox="0 0 24 24">
          <path d="M7 3.5h6.2L17 7.3v13.2H7z" fill="#fff" opacity="0.95" />
          <path d="M13 3.8v3.7h3.7" fill="none" stroke="#5b8fd6" strokeWidth="1.4" strokeLinejoin="round" />
          <path d="M9.4 12h5.2M9.4 15.2h5.2" stroke="#5b8fd6" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      </span>
      <span className="drop-art-card is-image">
        <svg viewBox="0 0 24 24">
          <rect x="3.5" y="5.5" width="17" height="13" rx="2" fill="#fff" opacity="0.95" />
          <circle cx="9" cy="10" r="1.7" fill="#e8a33d" />
          <path d="M5 17.2 10 12.4l3.2 2.9 2.3-2 3.5 3.9z" fill="#3f9e6e" />
        </svg>
      </span>
      <span className="drop-art-card is-video">
        <svg viewBox="0 0 24 24">
          <rect x="3.5" y="6" width="17" height="12" rx="3" fill="#fff" opacity="0.95" />
          <path d="M10.4 9.4v5.2L15 12z" fill="#8b6fd8" />
        </svg>
      </span>
      {badge !== "none" ? (
        <span className={badge === "ok" ? "drop-art-badge is-ok" : "drop-art-badge is-no"}>
          {badge === "ok" ? (
            <svg viewBox="0 0 24 24">
              <path d="M6.5 12.8 10.2 16.5 17.8 7.8" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24">
              <circle cx="12" cy="12" r="7.2" fill="none" stroke="#fff" strokeWidth="2.8" />
              <path d="M7.2 16.8 16.8 7.2" stroke="#fff" strokeWidth="2.8" strokeLinecap="round" />
            </svg>
          )}
        </span>
      ) : null}
    </span>
  );
}

/** "1 file · 2.4 MB" pill shared by every drop state. */
export function DropFilePill({ preview }: { preview: OsDragPreview }) {
  if (preview.count <= 0) return null;
  const countLabel = preview.count === 1 ? "1 file" : `${preview.count} files`;
  const sizeLabel = preview.bytes > 0 ? ` · ${formatByteSize(preview.bytes)}` : "";
  return (
    <span className="attach-drop-pill">
      <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden>
        <path d="M4 2.5h5.2L12 5.2V13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" strokeWidth="1.2" />
        <path d="M9 2.8V5.4h2.6" fill="none" stroke="currentColor" strokeWidth="1.2" />
      </svg>
      {countLabel}
      {sizeLabel}
    </span>
  );
}
