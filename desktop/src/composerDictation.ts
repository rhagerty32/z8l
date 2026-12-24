import { useEffect, useRef, useState } from "react";
import { useAppPrefs } from "./appPrefs";
import { appleIntelligenceFeatureEnabled } from "./appleIntelligencePrefs";
import { desktopAPI, type DictationModelStatus, type DictationUiEvent } from "./desktopApi";
import { DICTATION_LEVEL_COUNT, noteDictationLevel, startDictationMic } from "./dictationAudio";
import { captureDictationUsed } from "./lib/posthog";

const IDLE_TITLE = "Dictate";

function leadingSpace(node: Text, text: string): string {
  if (!text || /^\s/.test(text) || /^[,.;:!?)]/.test(text)) return "";
  const previous = node.previousSibling?.textContent ?? "";
  return /[\p{L}\p{N}]$/u.test(previous) ? " " : "";
}

function sendPcm(samples: Float32Array) {
  const tight = new ArrayBuffer(samples.byteLength);
  new Float32Array(tight).set(samples);
  desktopAPI()?.dictationAudio?.(tight);
}

function placeCaretAtEnd(node: Text) {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.setStart(node, node.data.length);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function commitDictation(root: HTMLElement, text: string) {
  root.focus();
  const selection = window.getSelection();
  const range = document.createRange();
  if (selection && selection.rangeCount > 0 && root.contains(selection.anchorNode)) {
    const live = selection.getRangeAt(0);
    range.setStart(live.startContainer, live.startOffset);
    range.collapse(true);
  } else {
    range.selectNodeContents(root);
    range.collapse(false);
  }
  const node = document.createTextNode("");
  range.insertNode(node);
  node.data = `${leadingSpace(node, text)}${text}`;
  placeCaretAtEnd(node);
}

export function useComposerDictation(options: {
  editor: () => HTMLElement | null;
  emit: () => void;
  history: { hold: () => void; release: () => void };
  suspended: boolean;
  sessionKey?: string;
}): {
  visible: boolean;
  listening: boolean;
  disabled: boolean;
  title: string;
  transcript: { text: string; stable: string };
  levelsRef: { current: number[] };
  downloadHint: string | null;
  toggle: () => void;
  stop: () => void;
} {
  const prefs = useAppPrefs();
  const enabled = appleIntelligenceFeatureEnabled(prefs.appleIntelligence, "dictation");
  const visible = Boolean(enabled && desktopAPI()?.dictationStart);
  const [listening, setListening] = useState(false);
  const [title, setTitle] = useState(IDLE_TITLE);
  const [disabled, setDisabled] = useState(false);
  const [transcript, setTranscript] = useState({ text: "", stable: "" });
  const [downloadHint, setDownloadHint] = useState<string | null>(null);
  const transcriptRef = useRef(transcript);
  const levelsRef = useRef<number[]>(Array.from({ length: DICTATION_LEVEL_COUNT }, () => 0));
  const heldRef = useRef(false);
  const stopMicRef = useRef<(() => void) | null>(null);
  const unlistenRef = useRef<(() => void) | null>(null);
  const mounted = useRef(true);
  const generation = useRef(0);
  const activeRef = useRef(false);
  const audioGate = useRef<{ live: boolean; chunks: Float32Array[] }>({ live: false, chunks: [] });
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const releaseHistory = () => {
    if (!heldRef.current) return;
    heldRef.current = false;
    optionsRef.current.history.release();
  };

  const detach = () => {
    unlistenRef.current?.();
    unlistenRef.current = null;
  };

  const stop = (nextTitle = IDLE_TITLE) => {
    const wasActive = activeRef.current;
    generation.current += 1;
    activeRef.current = false;
    detach();
    stopMicRef.current?.();
    stopMicRef.current = null;
    const spoken = transcriptRef.current.text.trim();
    transcriptRef.current = { text: "", stable: "" };
    levelsRef.current.fill(0);
    if (wasActive && spoken) {
      const root = optionsRef.current.editor();
      if (root) {
        if (!heldRef.current) {
          optionsRef.current.history.hold();
          heldRef.current = true;
        }
        commitDictation(root, spoken);
      }
    }
    releaseHistory();
    if (mounted.current) {
      setTranscript({ text: "", stable: "" });
      setListening(false);
      setTitle(nextTitle);
    }
    if (!wasActive) return;
    void desktopAPI()?.dictationStop?.();
    optionsRef.current.emit();
  };

  const stopRef = useRef(stop);
  stopRef.current = stop;

  useEffect(() => {
    if (visible) return;
    stopRef.current();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    void desktopAPI()
      ?.dictationStatus?.()
      .then((status) => {
        if (cancelled || !status) return;
        setDisabled(!status.available);
        if (!status.available && status.help) setTitle(status.help);
      });
    return () => {
      cancelled = true;
    };
  }, [visible]);

  useEffect(() => {
    const api = desktopAPI();
    if (!visible || !api?.dictationModelStatus) return;
    const apply = (status: DictationModelStatus) => {
      setDownloadHint(status.downloadLabel);
    };
    void api.dictationModelStatus().then(apply);
    return api.onDictationModel?.(apply);
  }, [visible]);

  useEffect(() => {
    if (!options.suspended) return;
    stopRef.current();
  }, [options.suspended]);

  const sessionReady = useRef(false);
  useEffect(() => {
    if (!sessionReady.current) {
      sessionReady.current = true;
      return;
    }
    stopRef.current();
  }, [options.sessionKey]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopRef.current();
    };
  }, []);

  const onEvent = (event: DictationUiEvent, token: number) => {
    if (token !== generation.current) return;
    if (event.type === "phase") {
      setTitle(event.message);
      return;
    }
    if (event.type === "ready") {
      const gate = audioGate.current;
      gate.live = true;
      const queued = gate.chunks;
      gate.chunks = [];
      for (const chunk of queued) sendPcm(chunk);
      setListening(true);
      setTitle("Stop dictation");
      return;
    }
    if (event.type === "update") {
      const next = { text: event.text, stable: event.stable };
      transcriptRef.current = next;
      if (mounted.current) setTranscript(next);
      return;
    }
    if (event.type === "error") {
      stopRef.current(event.message);
      return;
    }
    if (event.type === "end") stopRef.current();
  };

  const toggle = () => {
    if (!visible || disabled) return;
    if (activeRef.current) {
      stop();
      return;
    }
    const api = desktopAPI();
    if (!api?.dictationStart || !api.onDictation) return;
    const token = generation.current + 1;
    generation.current = token;
    activeRef.current = true;
    audioGate.current = { live: false, chunks: [] };
    transcriptRef.current = { text: "", stable: "" };
    levelsRef.current.fill(0);
    setTranscript({ text: "", stable: "" });
    setListening(true);
    setTitle("Starting dictation…");
    optionsRef.current.editor()?.focus();
    unlistenRef.current = api.onDictation((event) => onEvent(event, token));
    void api.dictationStart().then(async (result) => {
      if (token !== generation.current) return;
      if (!result?.ok) {
        activeRef.current = false;
        detach();
        setListening(false);
        setTitle(result?.help || "Dictation is not available.");
        return;
      }
      void api.dictationModelStatus?.().then((status) => {
        captureDictationUsed(status?.engine ?? "apple");
      }).catch(() => captureDictationUsed("apple"));
      try {
        const stopMic = await startDictationMic((samples) => {
          if (token !== generation.current) return;
          const copy = new Float32Array(samples);
          const gate = audioGate.current;
          if (!gate.live) {
            gate.chunks.push(copy);
            let total = 0;
            for (const chunk of gate.chunks) total += chunk.length;
            const cap = 16_000 * 60;
            while (total > cap && gate.chunks.length > 1) {
              total -= gate.chunks.shift()?.length ?? 0;
            }
            return;
          }
          sendPcm(copy);
        }, (raw) => {
          if (token !== generation.current) return;
          noteDictationLevel(levelsRef.current, raw);
        });
        if (token !== generation.current) {
          stopMic();
          return;
        }
        stopMicRef.current = stopMic;
      } catch {
        if (token !== generation.current) return;
        stopRef.current("z8l could not open the microphone.");
      }
    });
  };

  return { visible, listening, disabled, title, transcript, levelsRef, downloadHint, toggle, stop };
}
