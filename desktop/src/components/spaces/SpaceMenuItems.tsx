import { useMemo } from "react";
import { Layers, Plus } from "lucide-react";
import type { Conversation } from "../../types";
import { getState as getAppState, actions } from "../../store";
import { liveSpaces } from "../../spaces/spaceCloud";
import { matchSpace } from "../../spaces/spaceMatch";
import { selfAddresses, spacesActions, useSpaces } from "../../spaces/spacesStore";
import { MenuItem, MenuSubmenu } from "../ContextMenu";
import { SpaceThumbView } from "./spaceUi";

/** "Add to Space" rows for the thread context menu. */
export function SpaceMenuItems({ conversation, onClose }: { conversation: Conversation; onClose: () => void }) {
  const all = useSpaces((s) => s.spaces);
  const spaces = useMemo(() => liveSpaces(all), [all]);
  const inSpaces = useMemo(() => {
    const app = getAppState();
    const source = { conversations: [conversation], messages: app.messages, people: app.people, gmailLabels: app.gmailLabels, self: selfAddresses(), events: [] };
    const hit = new Set<string>();
    for (const s of spaces) if (matchSpace(s, source).threadIds.has(conversation.id)) hit.add(s.id);
    return hit;
  }, [spaces, conversation]);
  if (spaces.length === 0) return null;
  const run = (fn: () => void) => {
    fn();
    onClose();
  };
  return (
    <MenuSubmenu label="Add to Space" icon={<Layers size={14} strokeWidth={1.75} />}>
      <div className="menu-kicker">Add to Space</div>
      {spaces.map((s) => {
        const here = inSpaces.has(s.id);
        const manual = (s.manualThreads ?? []).includes(conversation.id);
        return (
          <MenuItem
            key={s.id}
            icon={<span className="sidebar-space-mark"><SpaceThumbView space={s} thumb={s.thumb} /></span>}
            hint={here && !manual ? "Matched" : undefined}
            checked={here}
            onClick={() => {
              if (here) return;
              run(() => spacesActions.setManualThreads(s.id, (ids) => [...ids, conversation.id]));
            }}
          >
            {s.name}
          </MenuItem>
        );
      })}
      <MenuItem
        icon={<Plus size={14} strokeWidth={1.75} />}
        onClick={() =>
          run(() => {
            const id = spacesActions.create();
            spacesActions.setManualThreads(id, () => [conversation.id]);
            actions().openSpaces();
          })
        }
      >
        New Space…
      </MenuItem>
    </MenuSubmenu>
  );
}
