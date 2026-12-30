import { useLayoutEffect, useRef, useState, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import type { Rect } from "../inlineImages";
import {
  morphCardRect,
  morphVideoRect,
  pinCardRect,
  pinVideoRect,
  rectOfVideo,
  unpinCardRect,
  unpinVideoRect,
  waitForOverlayLayout,
} from "../videoHandoffDom";
import { VideoTilePlayer } from "./VideoPlayer";

export type VideoHandoffController = {
  bindHost: (host: HTMLElement | null) => void;
  bindCard: (card: HTMLElement | null) => void;
  lift: () => Promise<void>;
  land: () => Promise<void>;
};

function makeStage(): HTMLDivElement {
  const el = document.createElement("div");
  el.className = "video-tile-stage";
  el.dataset.videoStage = "";
  return el;
}

/**
 * One video player for the tile and the preview. The stage node moves between
 * those hosts, so the same <video> keeps playing through the morph.
 */
export function VideoTileHandoff({
  src,
  filename,
  expanded,
  tileSlot,
  morphLayer,
  controllerRef,
}: {
  src: string;
  filename: string;
  expanded: boolean;
  tileSlot: HTMLElement | null;
  morphLayer: HTMLElement | null;
  controllerRef: MutableRefObject<VideoHandoffController>;
}) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  if (!stageRef.current) stageRef.current = makeStage();
  const stage = stageRef.current;
  const hostRef = useRef<HTMLElement | null>(null);
  const cardRef = useRef<HTMLElement | null>(null);
  const liftedRef = useRef(false);
  const fromRef = useRef<Rect | null>(null);
  const dockWait = useRef<Promise<void> | null>(null);
  const dockPreviewRef = useRef<() => Promise<void>>(async () => {});
  const [docked, setDocked] = useState(false);

  const place = (parent: HTMLElement | null) => {
    if (!parent || stage.parentElement === parent) return;
    parent.appendChild(stage);
  };

  const dockPreview = async () => {
    const host = hostRef.current;
    const card = cardRef.current;
    if (!host || !card || !liftedRef.current) return;
    if (dockWait.current) return dockWait.current;
    dockWait.current = (async () => {
      await waitForOverlayLayout(card);
      const toVideo = rectOfVideo(host);
      const toCard = rectOfVideo(card);
      const from = fromRef.current ?? rectOfVideo(stage);
      if (toVideo.width < 2 || toVideo.height < 2 || toCard.width < 2 || toCard.height < 2) {
        card.classList.remove("is-video-opening");
        place(host);
        unpinVideoRect(stage);
        liftedRef.current = false;
        setDocked(true);
        return;
      }
      pinCardRect(card, from);
      await Promise.all([morphVideoRect(stage, from, toVideo, false), morphCardRect(card, from, toCard, false)]);
      place(host);
      unpinVideoRect(stage);
      unpinCardRect(card);
      liftedRef.current = false;
      setDocked(true);
    })().finally(() => {
      dockWait.current = null;
    });
    return dockWait.current;
  };
  dockPreviewRef.current = dockPreview;

  useLayoutEffect(() => {
    if (liftedRef.current || docked) return;
    place(tileSlot);
    unpinVideoRect(stage);
  }, [tileSlot, docked, stage]);

  useLayoutEffect(() => {
    controllerRef.current = {
      bindHost: (host) => {
        hostRef.current = host;
        if (host) void dockPreviewRef.current();
      },
      bindCard: (card) => {
        cardRef.current = card;
        if (card) {
          card.classList.add("is-video-opening");
          void dockPreviewRef.current();
        }
      },
      lift: async () => {
        if (!morphLayer) return;
        const from = rectOfVideo(stage);
        fromRef.current = from;
        liftedRef.current = true;
        setDocked(false);
        place(morphLayer);
        pinVideoRect(stage, from);
      },
      land: async () => {
        const card = cardRef.current;
        const dest = tileSlot ? rectOfVideo(tileSlot) : fromRef.current;
        const fromVideo = rectOfVideo(stage);
        const fromCard = card ? rectOfVideo(card) : null;
        liftedRef.current = true;
        setDocked(false);
        if (morphLayer) place(morphLayer);
        if (card && dest && fromCard) pinCardRect(card, fromCard);
        await Promise.all([
          dest ? morphVideoRect(stage, fromVideo, dest, true) : Promise.resolve(),
          card && dest && fromCard ? morphCardRect(card, fromCard, dest, true) : Promise.resolve(),
        ]);
        liftedRef.current = false;
        place(tileSlot);
        unpinVideoRect(stage);
        if (card) {
          card.style.opacity = "0";
          unpinCardRect(card);
        }
        fromRef.current = null;
      },
    };
  });

  useLayoutEffect(() => {
    if (expanded && morphLayer && !liftedRef.current && !docked) {
      void controllerRef.current.lift().then(() => dockPreviewRef.current());
    }
  }, [expanded, morphLayer, docked]);

  useLayoutEffect(() => () => {
    stage.remove();
  }, [stage]);

  return createPortal(<VideoTilePlayer src={src} filename={filename} expanded={docked} />, stage);
}
