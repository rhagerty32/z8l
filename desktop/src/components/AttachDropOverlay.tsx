import { useSyncExternalStore } from "react";
import { osFileDragState, subscribeOsFileDrag, type OsDragPreview } from "../localFileDrop";
import type { DropSide } from "../driveDrop";
import { DriveMark } from "./DriveMark";
import { DropArtwork, DropFilePill } from "./DropArtwork";

/**
 * Thread-pane drop feedback, same washed family as the window overlay:
 * split Attach-vs-Drive halves (the hot half lifts and saturates, the other
 * dims; crossing the seam swaps with the same 160ms ease), a single washed
 * zone for compose, and the can't-attach state for folders/programs.
 */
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
  // If the drag moved off the pane and a dragleave was missed, the window
  // overlay owns feedback again; settling/leaving keep their exit frames.
  const drag = useSyncExternalStore(subscribeOsFileDrag, osFileDragState, osFileDragState);
  const who = toName?.trim();
  if (drag.active && !drag.overThread && !settling && !leaving) return null;
  const pill = invalid ? null : <DropFilePill preview={preview} />;
  if (split && !invalid) {
    const attachTitle = overLimit ? "Over 20 MB — upload to Drive" : "Attach to message";
    return (
      <div
        className={["attach-drop", "is-split", settling ? "is-settling" : "", leaving ? "is-leaving" : ""]
          .filter(Boolean)
          .join(" ")}
        aria-hidden
      >
        <div className={hot === "attach" ? "attach-drop-half is-attach is-hot" : "attach-drop-half is-attach"}>
          <DropArtwork badge="ok" />
          <p className="attach-drop-title">{attachTitle}</p>
          <p className="attach-drop-note">
            {who ? `They'll go in your draft to ${who}.` : "They'll go in your draft."}
            <br />
            Nothing sends until you do.
          </p>
          {pill}
        </div>
        <div className={hot === "drive" ? "attach-drop-half is-drive is-hot" : "attach-drop-half is-drive"}>
          <span className="drop-drive-art" aria-hidden>
            <DriveMark size={56} />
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
    <div
      className={["attach-drop", invalid ? "is-invalid" : "", settling ? "is-settling" : "", leaving ? "is-leaving" : ""]
        .filter(Boolean)
        .join(" ")}
      aria-hidden
    >
      <div className="attach-drop-zone">
        <DropArtwork badge={invalid ? "no" : "ok"} />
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
