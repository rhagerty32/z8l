import { focusFirstMailboxRow } from "./listFocus";
import { actions } from "./store";
import type { Nav } from "./types";

/** Open a mailbox and leave the keyboard on its first row. */
export function arriveAtNav(nav: Nav) {
  actions().selectNav(nav, { landOnFirst: true });
  focusFirstMailboxRow();
}
