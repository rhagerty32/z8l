import { useRef, useState } from "react";
import { closeRenameDialog } from "../renameDialog";
import { actions } from "../store";

export function ThreadRenameField({
  id,
  value,
  className = "name-rename",
  wellClassName,
}: {
  id: string;
  value: string;
  className?: string;
  wellClassName?: string;
}) {
  const [draft, setDraft] = useState(value);
  const skipBlur = useRef(false);

  const save = () => {
    actions().renameConversation(id, draft);
    closeRenameDialog();
  };

  const cancel = () => {
    skipBlur.current = true;
    closeRenameDialog();
  };

  const field = (
    <input
      className={className}
      value={draft}
      aria-label="Thread name"
      autoFocus
      onFocus={(event) => event.currentTarget.select()}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (skipBlur.current) return;
        save();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          skipBlur.current = true;
          save();
        }
        if (event.key === "Escape") {
          event.preventDefault();
          cancel();
        }
      }}
    />
  );

  if (!wellClassName) return field;
  return <span className={wellClassName}>{field}</span>;
}
