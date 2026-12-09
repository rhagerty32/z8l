import { formatByteSize, type OsDragPreview } from "../localFileDrop";

export function AttachDropOverlay({
  toName,
  preview,
  invalid,
  settling,
  leaving,
  title = "Drop to attach to your reply",
}: {
  toName?: string;
  preview: OsDragPreview;
  invalid: boolean;
  settling: boolean;
  leaving?: boolean;
  title?: string;
}) {
  const count = preview.count;
  const countLabel = count === 1 ? "1 file" : `${count} files`;
  const sizeLabel = preview.bytes > 0 ? ` · ${formatByteSize(preview.bytes)}` : "";
  const who = toName?.trim();
  return (
    <div className={["attach-drop", invalid ? "is-invalid" : "", settling ? "is-settling" : "", leaving ? "is-leaving" : ""].filter(Boolean).join(" ")}>
      <div className="attach-drop-zone">
        <span className="attach-drop-icon" aria-hidden>
          {invalid ? (
            <svg viewBox="0 0 24 24" width="22" height="22">
              <path d="M7 7l10 10M17 7L7 17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" width="22" height="22">
              <path d="M12 5v10M8 11l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M6 19h12" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          )}
        </span>
        <p className="attach-drop-title">{invalid ? "This can't be attached" : title}</p>
        {invalid ? (
          <p className="attach-drop-note">
            Folders and that kind of file stay out.
            <br />
            Nothing will be attached.
          </p>
        ) : (
          <p className="attach-drop-note">
            {who ? `They'll go in your draft to ${who}.` : "They'll go in your draft."}
            <br />
            Nothing sends until you do.
          </p>
        )}
        {!invalid && count > 0 ? (
          <span className="attach-drop-pill">
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
              <path d="M4 2.5h5.2L12 5.2V13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" strokeWidth="1.2" />
              <path d="M9 2.8V5.4h2.6" fill="none" stroke="currentColor" strokeWidth="1.2" />
            </svg>
            {countLabel}
            {sizeLabel}
          </span>
        ) : null}
      </div>
    </div>
  );
}
