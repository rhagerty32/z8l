import { useEffect } from "react";
import { actions, getState } from "../store";
import { isSpaceThreadHistory, rememberSpaceThread, spaceBackResult, type SpaceBackResult } from "./spaceHistory.ts";
import { getSpacesState, spacesActions } from "./spacesStore";

/** Mouse back and the pop it causes land within one click. Ignore the second one. */
const GESTURE_MS = 400;

let fromHistory = false;
let lastGesture = 0;

function context() {
  return {
    spacesOpen: getState().spacesOpen,
    loopReturn: getSpacesState().loopReturn,
    historyState: typeof history === "undefined" ? null : history.state,
  };
}

function apply(result: SpaceBackResult, popped: boolean): void {
  if (result.kind === "ignore") return;
  if (result.kind === "history") {
    history.back();
    return;
  }
  if (popped) fromHistory = true;
  if (result.kind === "overview") spacesActions.backToLoops();
  else {
    actions().selectConversation(result.id);
    if (!getSpacesState().loopReturn) spacesActions.openLoop();
  }
}

/** On-screen back arrow, and the mouse back button when it does not walk history itself. */
export function backFromSpaceThread(): void {
  const now = Date.now();
  if (now - lastGesture < GESTURE_MS) return;
  const result = spaceBackResult({ gesture: "chrome", ...context() });
  if (result.kind === "ignore") return;
  lastGesture = now;
  apply(result, false);
}

/** Keep a history entry while a list thread is open, and follow the browser back button. */
export function useSpaceThreadHistory(loopReturn: boolean, selectedID: string | null): void {
  useEffect(() => {
    const onPop = () => {
      const result = spaceBackResult({ gesture: "pop", ...context() });
      if (result.kind === "ignore") return;
      lastGesture = Date.now();
      apply(result, true);
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
    };
  }, []);

  useEffect(() => {
    if (fromHistory) {
      fromHistory = false;
      return;
    }
    if (typeof history === "undefined") return;
    if (loopReturn && selectedID) rememberSpaceThread(selectedID);
    else if (!loopReturn && isSpaceThreadHistory(history.state)) history.back();
  }, [loopReturn, selectedID]);
}
