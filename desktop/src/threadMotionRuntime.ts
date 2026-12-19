/**
 * Everything thread motion needs at run time, in one lazy chunk so startup parses none of it.
 * Load it through threadMotionLoader.ts.
 */
export { decideThreadMotion, dropExiting, newMessagePillLabel, reconcilePresence, THREAD_MOTION_MS } from "./threadMotion";
export { animateRowEnter, animateRowLeave } from "./threadMotionDom";
export { holdAnchor, pickViewportAnchor } from "./threadMotionAnchor";
export { animateQuoteFrame, flushExpandMotion, installExpandMotion, recordExpandToggle, uninstallExpandMotion } from "./threadExpandMotion";
