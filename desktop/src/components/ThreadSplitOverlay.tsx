import { Icon } from "../icons";
import { overlayLabel, zoneKey } from "../threadLayout";
import { useSplitDrag } from "../threadSplitDrag";

export function ThreadSplitOverlay() {
  const drag = useSplitDrag();
  const zone = drag.active ? drag.zone : null;
  const key = zoneKey(zone);
  if (!zone || zone.type === "eject" || zone.type === "swap") {
    return <div className="thread-split-overlay" data-zone="none" aria-hidden />;
  }
  return (
    <div className="thread-split-overlay" data-zone={key} aria-hidden>
      <Icon name="columns" size={18} />
      <span>{overlayLabel(zone)}</span>
    </div>
  );
}
