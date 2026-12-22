import { useEffect, useState } from "react";
import { desktopAPI } from "../desktopApi";
import { pushHealthAction, type PushHealthView } from "../pushHealthUi";

const HIDDEN: PushHealthView = { state: "connected", visible: false };

export function PushHealthIndicator() {
  const [health, setHealth] = useState<PushHealthView>(HIDDEN);

  useEffect(() => {
    const api = desktopAPI();
    if (!api?.pushHealth) return;
    let canceled = false;
    const read = () =>
      void api.pushHealth?.().then((next) => {
        if (!canceled && next) setHealth(next);
      });
    read();
    const off = api.onPushHealth?.((next) => {
      if (!canceled) setHealth(next);
    });
    const timer = window.setInterval(read, 4_000);
    return () => {
      canceled = true;
      off?.();
      window.clearInterval(timer);
    };
  }, []);

  const action = pushHealthAction(health);
  if (!action) return null;
  return (
    <button
      type="button"
      className="push-health"
      title="Live updates paused. Reconnect and check mail."
      onClick={() => {
        void desktopAPI()?.reconnectPushHealth?.().then((next) => {
          if (next) setHealth(next);
        });
      }}
    >
      {action.label}
    </button>
  );
}
