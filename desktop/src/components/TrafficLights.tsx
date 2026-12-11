import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  applyTrafficLights,
  getShowTrafficLights,
  subscribeTrafficLights,
} from "../chrome";
import { desktopAPI } from "../desktopApi";

type Action = "close" | "minimize" | "zoom";

const LIGHTS: { action: Action; label: string; bg: string; ring: string; icon: string }[] = [
  { action: "close", label: "Close", bg: "#ff5f57", ring: "#e24640", icon: "M4.2 4.2 L7.8 7.8 M7.8 4.2 L4.2 7.8" },
  { action: "minimize", label: "Minimize", bg: "#febc2e", ring: "#dfa123", icon: "M3.2 6 H8.8" },
  { action: "zoom", label: "Full Screen", bg: "#28c840", ring: "#12ae28", icon: "M4 7.4 V4.6 H6.8 M8 4.6 V7.4 H5.2" },
];

function windowAction(action: Action) {
  const api = desktopAPI();
  if (action === "close") void api?.windowClose?.();
  else if (action === "minimize") void api?.windowMinimize?.();
  else void api?.windowZoom?.();
}

function Lights({ compact, showIcons }: { compact?: boolean; showIcons: boolean }) {
  return (
    <div
      className={compact ? "traffic-lights is-compact" : "traffic-lights"}
      data-icons={showIcons ? "true" : "false"}
    >
      {LIGHTS.map((light) => (
        <button
          key={light.action}
          type="button"
          className={`traffic-light is-${light.action}`}
          aria-label={light.label}
          style={{ backgroundColor: light.bg, boxShadow: `inset 0 0 0 0.5px ${light.ring}` }}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            windowAction(light.action);
          }}
        >
          <svg className="traffic-light-icon" viewBox="0 0 12 12" aria-hidden>
            <path d={light.icon} />
          </svg>
        </button>
      ))}
    </div>
  );
}

export function TrafficLights({
  compact = false,
  dragLeft,
  force = false,
}: {
  compact?: boolean;
  dragLeft?: string;
  /** Draw the lights even when the app preference has them off. Does not change that preference. */
  force?: boolean;
}) {
  const preference = useSyncExternalStore(
    subscribeTrafficLights,
    getShowTrafficLights,
    getShowTrafficLights,
  );
  const enabled = preference || force;
  const [clusterHover, setClusterHover] = useState(false);
  const [overlayHover, setOverlayHover] = useState(false);
  const leaveTimer = useRef<number>(0);

  useEffect(() => {
    applyTrafficLights(enabled);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) {
      document.documentElement.style.removeProperty("--chrome-drag-left");
      return;
    }
    const width = dragLeft ?? (compact ? "3.5rem" : "13.5rem");
    document.documentElement.style.setProperty("--chrome-drag-left", width);
    return () => {
      document.documentElement.style.removeProperty("--chrome-drag-left");
    };
  }, [compact, dragLeft, enabled]);

  if (!enabled) return null;

  const overlayOpen = compact && (clusterHover || overlayHover);

  function enterCluster() {
    window.clearTimeout(leaveTimer.current);
    setClusterHover(true);
  }

  function leaveCluster() {
    leaveTimer.current = window.setTimeout(() => setClusterHover(false), 140);
  }

  function enterOverlay() {
    window.clearTimeout(leaveTimer.current);
    setOverlayHover(true);
  }

  function leaveOverlay() {
    leaveTimer.current = window.setTimeout(() => setOverlayHover(false), 140);
  }

  return (
    <div
      className={compact ? "traffic-lights-hit is-compact" : "traffic-lights-hit"}
      data-traffic-lights="true"
      onMouseEnter={compact ? enterCluster : () => setClusterHover(true)}
      onMouseLeave={compact ? leaveCluster : () => setClusterHover(false)}
    >
      <div className={overlayOpen ? "traffic-lights-anchor is-covered" : "traffic-lights-anchor"}>
        <Lights compact={compact} showIcons={!compact && clusterHover} />
      </div>
      {compact
        ? createPortal(
            <div
              className="traffic-lights-hotzone"
              onMouseEnter={enterCluster}
              onMouseLeave={leaveCluster}
            />,
            document.body,
          )
        : null}
      {overlayOpen
        ? createPortal(
            <div
              className="traffic-lights-overlay"
              onMouseEnter={enterOverlay}
              onMouseLeave={leaveOverlay}
            >
              <Lights showIcons />
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
