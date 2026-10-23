/** Keyboard movement inside the mailbox sidebar. */

export type SidebarStop = {
  id: string;
  kind: "header" | "item" | "account";
  groupId: string | null;
  label: string;
};

export type SidebarGroupModel = {
  id: string;
  label: string;
  collapsed: boolean;
  items: { id: string; label: string }[];
};

export type SidebarCommand =
  | { type: "move"; id: string }
  | { type: "open" }
  | { type: "collapse" }
  | { type: "expand" }
  | { type: "back" }
  | { type: "noop" };

export function sidebarStops(groups: readonly SidebarGroupModel[]): SidebarStop[] {
  const stops: SidebarStop[] = [];
  for (const group of groups) {
    stops.push({
      id: `header:${group.id}`,
      kind: "header",
      groupId: group.id,
      label: group.label,
    });
    if (group.collapsed) continue;
    for (const item of group.items) {
      stops.push({ id: item.id, kind: "item", groupId: group.id, label: item.label });
    }
  }
  stops.push({ id: "account", kind: "account", groupId: null, label: "Accounts" });
  return stops;
}

type KeyInput = {
  key: string;
  shift?: boolean;
  meta?: boolean;
  alt?: boolean;
  ctrl?: boolean;
};

function moveTo(stops: readonly SidebarStop[], index: number): SidebarCommand {
  if (!stops.length) return { type: "noop" };
  const next = (index + stops.length) % stops.length;
  return { type: "move", id: stops[next].id };
}

/** Keys the sidebar owns while a mailbox row is focused. */
export function sidebarKeyAction(
  stops: readonly SidebarStop[],
  currentId: string | null,
  input: KeyInput,
  buffer = "",
  /** Bare keys owned by a chord outside the sidebar, such as the Go to leader. */
  reservedKeys: readonly string[] = [],
): { handled: boolean; command: SidebarCommand; buffer: string } {
  const key = input.key;
  if (input.meta || input.alt || input.ctrl) return { handled: false, command: { type: "noop" }, buffer: "" };
  const index = currentId == null ? -1 : stops.findIndex((stop) => stop.id === currentId);
  const current = index >= 0 ? stops[index] : null;
  const clear = (command: SidebarCommand, handled = true) => ({ handled, command, buffer: "" });

  if (input.shift && (key === "j" || key === "J" || key === "k" || key === "K" || key === "ArrowDown" || key === "ArrowUp")) {
    return clear({ type: "noop" });
  }

  if (key === "ArrowDown" || key === "j" || key === "J") {
    return clear(moveTo(stops, index < 0 ? 0 : index + 1));
  }
  if (key === "ArrowUp" || key === "k" || key === "K") {
    return clear(moveTo(stops, index < 0 ? stops.length - 1 : index - 1));
  }
  if (key === "Home") return clear(stops[0] ? { type: "move", id: stops[0].id } : { type: "noop" });
  if (key === "End") return clear(stops.length ? { type: "move", id: stops[stops.length - 1].id } : { type: "noop" });
  if (key === "Enter" || key === " ") return clear(current ? { type: "open" } : { type: "noop" });
  if (key === "Escape") return clear({ type: "back" });
  if (key === "ArrowLeft") return clear(current?.groupId ? { type: "collapse" } : { type: "noop" });
  if (key === "ArrowRight") return clear(current?.groupId ? { type: "expand" } : { type: "noop" });

  if (input.shift || key.length !== 1 || !/[a-z0-9]/i.test(key)) {
    return { handled: false, command: { type: "noop" }, buffer: "" };
  }

  const letter = key.toLowerCase();
  if (!buffer && reservedKeys.some((item) => item.toLowerCase() === letter)) {
    return { handled: false, command: { type: "noop" }, buffer: "" };
  }

  const nextBuffer = `${buffer}${letter}`.slice(-16);
  const hit = matchTypeahead(stops, index, nextBuffer) ?? (nextBuffer.length > 1 ? matchTypeahead(stops, index, letter) : null);
  if (!hit) return { handled: true, command: { type: "noop" }, buffer: letter };
  return { handled: true, command: { type: "move", id: hit.id }, buffer: nextBuffer.length > 1 && !matchTypeahead(stops, index, nextBuffer) ? letter : nextBuffer };
}

function matchTypeahead(stops: readonly SidebarStop[], index: number, buffer: string): SidebarStop | null {
  const needle = buffer.trim().toLowerCase();
  if (!needle) return null;
  const candidates = stops.filter((stop) => stop.kind !== "header");
  if (!candidates.length) return null;
  const current = index >= 0 ? stops[index] : null;
  const start = current ? candidates.findIndex((stop) => stop.id === current.id) : -1;
  for (let step = 1; step <= candidates.length; step += 1) {
    const candidate = candidates[(Math.max(start, 0) + step) % candidates.length];
    if (candidate.label.toLowerCase().startsWith(needle)) return candidate;
  }
  return null;
}
