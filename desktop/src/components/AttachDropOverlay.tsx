import { formatByteSize, type OsDragPreview } from "../localFileDrop";
import type { DropSide } from "../driveDrop";
import { DriveMark } from "./DriveMark";

export function AttachDropOverlay({
  toName,
  preview,
  invalid,
  settling,
  leaving,
  title = "Drop to attach to your reply",
  split = false,
  hot = "attach",
  overLimit = false,
}: {
  toName?: string;
  preview: OsDragPreview;
  invalid: boolean;
  settling: boolean;
  leaving?: boolean;
  title?: string;
  split?: boolean;
  hot?: DropSide;
  overLimit?: boolean;
}) {
  const count = preview.count;
  const countLabel = count === 1 ? "1 file" : `${count} files`;
  const sizeLabel = preview.bytes > 0 ? ` · ${formatByteSize(preview.bytes)}` : "";
  const who = toName?.trim();
  const pill = !invalid && count > 0 ? (
    <span className="attach-drop-pill">
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
        <path d="M4 2.5h5.2L12 5.2V13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" strokeWidth="1.2" />
        <path d="M9 2.8V5.4h2.6" fill="none" stroke="currentColor" strokeWidth="1.2" />
      </svg>
      {countLabel}
      {sizeLabel}
    </span>
  ) : null;
  if (split && !invalid) {
    const attachTitle = overLimit ? "Over 20 MB — upload to Drive" : "Attach to message";
    return (
      <div className={["attach-drop", "is-split", settling ? "is-settling" : "", leaving ? "is-leaving" : ""].filter(Boolean).join(" ")}>
        <div className={hot === "attach" ? "attach-drop-half is-attach is-hot" : "attach-drop-half is-attach"}>
          <span className="attach-drop-icon" aria-hidden>
            <svg viewBox="0 0 24 24" width="22" height="22">
              <path d="M12 5v10M8 11l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M6 19h12" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          </span>
          <p className="attach-drop-title">{attachTitle}</p>
          <p className="attach-drop-note">
            {who ? `They'll go in your draft to ${who}.` : "They'll go in your draft."}
            <br />
            Nothing sends until you do.
          </p>
          {pill}
        </div>
        <div className={hot === "drive" ? "attach-drop-half is-drive is-hot" : "attach-drop-half is-drive"}>
          <span className="attach-drop-icon" aria-hidden>
            <DriveMark size={28} />
          </span>
          <p className="attach-drop-title">Upload to Drive</p>
          <p className="attach-drop-note">
            A link goes in the draft.
            <br />
            Shared with the people on it.
          </p>
          {pill}
        </div>
      </div>
    );
  }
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
        {pill}
      </div>
    </div>
  );
}
