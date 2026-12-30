import { useEffect, useRef, useState } from "react";
import { useAppPrefs } from "./appPrefs";
import { appleIntelligenceFeatureEnabled } from "./appleIntelligencePrefs";
import { desktopAPI, type DictationModelStatus, type DictationUiEvent } from "./desktopApi";
import { track } from "./analytics";
import { DICTATION_LEVEL_COUNT, noteDictationLevel, startDictationMic } from "./dictationAudio";
import {
  commonTokenPrefix,
  dictationEscapeShouldStop,
  dictationTokens,
  splitDictationTranscript,
  stableExtension,
} from "./dictationInline";

const IDLE_TITLE = "Dictate";

export type DictationDownload = {
  message: string;
  progress: number | null;
  error: string | null;
  status: "downloading" | "success" | "error";
  leaving?: boolean;
  /**
   * Background Parakeet model download while dictation already runs on
   * Apple Speech: the pill stacks under the waveform instead of
   * replacing it. Blocking downloads (Apple speech assets, Parakeet
   * model load) replace the waveform until the engine is ready.
   */
  background?: boolean;
};

/**
 * Pill state for the Parakeet model download, from the model-status
 * broadcast (real byte progress). The downloadLabel already carries a
 * percent; strip it because the pill renders the percent itself.
 * Verifying has no meaningful fraction, so it stays indeterminate.
 */
function backgroundDownload(status: DictationModelStatus): DictationDownload | null {
  if (status.state !== "downloading" && status.state !== "verifying") return null;
  const label = status.downloadLabel ?? "Downloading enhanced dictation…";
  const message = label.replace(/\s+\d+%$/, "");
  const progress =
    status.state === "downloading" && status.totalBytes > 0
      ? Math.min(1, Math.max(0, status.percent / 100))
      : null;
  return { message, progress, error: null, status: "downloading", background: true };
}

function sendPcm(samples: Float32Array) {
  const tight = new ArrayBuffer(samples.byteLength);
  new Float32Array(tight).set(samples);
  desktopAPI()?.dictationAudio?.(tight);
}

function needsLeadingSpace(root: HTMLElement, range: Range, text: string): boolean {
  if (!text || /^\s/.test(text) || /^[,.;:!?)]/.test(text)) return false;
  const before = document.createRange();
  before.selectNodeContents(root);
  try {
    before.setEnd(range.startContainer, range.startOffset);
  } catch {
    return false;
  }
  return /[\p{L}\p{N}]$/u.test(before.toString());
}

function textOffsetIn(root: Node, node: Node, offset: number): number | null {
  if (node !== root && !root.contains(node)) return null;
  const pre = document.createRange();
  pre.selectNodeContents(root);
  try {
    pre.setEnd(node, offset);
  } catch {
    return null;
  }
  return pre.toString().length;
}

function placeCaretAtTextOffset(root: HTMLElement, wanted: number) {
  const selection = window.getSelection();
  if (!selection) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let seen = 0;
  let last: Text | null = null;
  let current: Node | null;
  while ((current = walker.nextNode())) {
    const text = current as Text;
    last = text;
    if (wanted <= seen + text.length) {
      const range = document.createRange();
      range.setStart(text, Math.max(0, wanted - seen));
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
      return;
    }
    seen += text.length;
  }
  const range = document.createRange();
  if (last) range.setStart(last, last.length);
  else range.selectNodeContents(root);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function wordSpan(token: string, kind: "volatile" | "settling"): HTMLSpanElement {
  const span = document.createElement("span");
  span.setAttribute("data-dictation", "word");
  span.className =
    kind === "volatile"
      ? "composer-dictation-inline-word is-volatile"
      : "composer-dictation-inline-word is-settling";
  span.textContent = token;
  return span;
}

function appendTokens(parent: HTMLElement, text: string, kind: "volatile" | "settling") {
  for (const token of dictationTokens(text)) {
    if (/^\s+$/.test(token)) parent.appendChild(document.createTextNode(token));
    else parent.appendChild(wordSpan(token, kind));
  }
}

/**
 * Live transcript rendered as real editable text in the composer.
 *
 * DOM shape inside the editor:
 *   <span data-dictation="root">
 *     [leading space]<span data-dictation="stable">…locked words…</span>
 *     <span data-dictation="volatile">…live tail…</span>
 *   </span>
 *
 * Locked sections are append-only and never rewritten, so the user can
 * edit them (or any earlier text) while still talking. Only the volatile
 * tail is diffed in place, word by word: unchanged words keep their nodes
 * (no re-animation), new words fade in muted, and words that finalize move
 * to the stable range and brighten. The caret follows the live tail only
 * while it sits at the end of it; a caret parked elsewhere is left alone.
 * Wrapper spans are stripped from emitted HTML (stripDictationHtml), and
 * finish() unwraps them so the draft ends up as plain text.
 */
class InlineDictation {
  private rootEl: HTMLSpanElement;
  private stableEl: HTMLSpanElement;
  private volatileEl: HTMLSpanElement;
  private prefix: string;
  private prefixWritten = false;
  private renderedStable = "";
  private renderedVolatile = "";
  private volatileTokens: string[] = [];

  private constructor(editor: HTMLElement, range: Range) {
    this.prefix = needsLeadingSpace(editor, range, "x") ? " " : "";
    this.rootEl = document.createElement("span");
    this.rootEl.setAttribute("data-dictation", "root");
    this.rootEl.className = "composer-dictation-inline";
    this.stableEl = document.createElement("span");
    this.stableEl.setAttribute("data-dictation", "stable");
    this.volatileEl = document.createElement("span");
    this.volatileEl.setAttribute("data-dictation", "volatile");
    this.volatileEl.className = "composer-dictation-inline-tail";
    this.rootEl.append(this.stableEl, this.volatileEl);
    range.collapse(true);
    range.insertNode(this.rootEl);
  }

  static begin(editor: HTMLElement): InlineDictation {
    editor.focus();
    const selection = window.getSelection();
    const range = document.createRange();
    if (selection?.rangeCount && editor.contains(selection.getRangeAt(0).commonAncestorContainer)) {
      const live = selection.getRangeAt(0);
      range.setStart(live.startContainer, live.startOffset);
      range.setEnd(live.endContainer, live.endOffset);
    } else {
      range.selectNodeContents(editor);
      range.collapse(false);
    }
    const session = new InlineDictation(editor, range);
    session.placeCaretAtTail();
    return session;
  }

  get connected(): boolean {
    return this.rootEl.isConnected;
  }

  private placeCaretAtTail() {
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.setStartAfter(this.volatileEl);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  /** Apply a streamed update. Returns true when a section locked in. */
  update(stable: string, text: string): boolean {
    if (!this.connected) return false;
    const editor = this.rootEl.closest<HTMLElement>("[contenteditable]");
    const selection = window.getSelection();
    const anchor =
      selection?.rangeCount && editor?.contains(selection.getRangeAt(0).commonAncestorContainer)
        ? selection.getRangeAt(0)
        : null;
    const rootTextLength = this.rootEl.textContent?.length ?? 0;
    const caretInRoot = anchor
      ? textOffsetIn(this.rootEl, anchor.startContainer, anchor.startOffset)
      : null;
    const following = Boolean(
      anchor?.collapsed && caretInRoot != null && caretInRoot >= rootTextLength,
    );
    const caretInVolatile = Boolean(anchor && this.volatileEl.contains(anchor.startContainer));

    const split = splitDictationTranscript(stable, text);
    let locked = false;
    if (split.stable || split.volatile) this.writePrefix();

    const extension = stableExtension(this.renderedStable, split.stable);
    if (extension) {
      appendTokens(this.stableEl, extension, "settling");
      this.renderedStable = split.stable;
      locked = true;
    }
    // If the stable prefix was revised instead of extended, locked text in
    // the composer wins; the volatile tail below still tracks the stream.

    this.renderVolatile(split.volatile);

    if (following) {
      this.placeCaretAtTail();
    } else if (caretInVolatile && caretInRoot != null && editor) {
      // Caret was inside the rewritten tail: restore it by text offset,
      // clamped to the new tail length, instead of losing it entirely.
      const editorOffset = textOffsetIn(editor, this.rootEl, 0) ?? 0;
      const newLength = this.rootEl.textContent?.length ?? 0;
      placeCaretAtTextOffset(editor, editorOffset + Math.min(caretInRoot, newLength));
    }
    return locked;
  }

  private writePrefix() {
    if (this.prefixWritten || !this.prefix) return;
    this.prefixWritten = true;
    this.rootEl.insertBefore(document.createTextNode(this.prefix), this.stableEl);
  }

  private renderVolatile(next: string) {
    if (next === this.renderedVolatile && this.volatileEl.textContent === next) return;
    const tokens = dictationTokens(next);
    const userEditedTail = this.volatileEl.textContent !== this.renderedVolatile;
    if (userEditedTail) {
      // The tail is the one range revisions own; rebuild it wholesale.
      this.volatileEl.replaceChildren();
      appendTokens(this.volatileEl, next, "volatile");
    } else {
      const keep = commonTokenPrefix(this.volatileTokens, tokens);
      while (this.volatileEl.childNodes.length > keep) {
        this.volatileEl.lastChild?.remove();
      }
      appendTokens(this.volatileEl, tokens.slice(keep).join(""), "volatile");
    }
    this.volatileTokens = tokens;
    this.renderedVolatile = next;
  }

  /** Unwrap the decoration spans, leaving plain editable text. */
  finish() {
    if (!this.connected) return;
    const editor = this.rootEl.closest<HTMLElement>("[contenteditable]");
    const selection = window.getSelection();
    const anchor =
      selection?.rangeCount && editor?.contains(selection.getRangeAt(0).commonAncestorContainer)
        ? selection.getRangeAt(0)
        : null;
    const caretOffset =
      anchor && editor
        ? textOffsetIn(editor, anchor.startContainer, anchor.startOffset)
        : null;
    const following =
      anchor?.collapsed &&
      caretOffset != null &&
      caretOffset >=
        (textOffsetIn(editor!, this.rootEl, 0) ?? 0) + (this.rootEl.textContent?.length ?? 0);
    const text = this.rootEl.textContent ?? "";
    if (text.trim()) {
      this.rootEl.replaceWith(document.createTextNode(text));
    } else {
      this.rootEl.remove();
    }
    if (editor && caretOffset != null && document.activeElement === editor) {
      placeCaretAtTextOffset(editor, caretOffset);
      if (following) {
        // Caret was riding the live tail; it already sits at the end of
        // the dictated text via the offset restore above.
      }
    }
  }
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
  starting: boolean;
  disabled: boolean;
  title: string;
  download: DictationDownload | null;
  levelsRef: { current: number[] };
  toggle: () => void;
  retryDownload: () => void;
  stop: () => void;
  prewarm: () => void;
} {
  const prefs = useAppPrefs();
  const enabled = appleIntelligenceFeatureEnabled(prefs.appleIntelligence, "dictation");
  const visible = Boolean(enabled && desktopAPI()?.dictationStart);
  const [listening, setListening] = useState(false);
  const [starting, setStarting] = useState(false);
  const [title, setTitle] = useState(IDLE_TITLE);
  const [disabled, setDisabled] = useState(false);
  const [download, setDownload] = useState<DictationDownload | null>(null);
  const downloadTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  // Background Parakeet download pill has its own lifecycle: once seen
  // during dictation it persists after dictation stops, through its
  // success/error state. Its timers are separate so stop() never
  // cancels the terminal fade.
  const backgroundTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const backgroundSeenRef = useRef(false);
  // True only while a blocking download/load gates the engine "ready"
  // event; a background Parakeet download never sets it, so ready does
  // not flash a false "Speech model ready" success pill.
  const downloadRef = useRef(false);
  const modelRef = useRef<DictationModelStatus | null>(null);
  const inlineRef = useRef<InlineDictation | null>(null);
  const levelsRef = useRef<number[]>(Array.from({ length: DICTATION_LEVEL_COUNT }, () => 0));
  const heldRef = useRef(false);
  const stopMicRef = useRef<(() => void) | null>(null);
  const unlistenRef = useRef<(() => void) | null>(null);
  const mounted = useRef(true);
  const generation = useRef(0);
  const activeRef = useRef(false);
  const audioGate = useRef<{ live: boolean; chunks: Float32Array[] }>({ live: false, chunks: [] });
  // Local-only dictation stats: session start + latest transcript word count.
  const dictationStats = useRef<{ startedAt: number; words: number } | null>(null);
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
    // Text already lives in the composer; just unwrap the live decoration
    // spans so what remains is plain editable text. Esc, the mic button,
    // send, and errors all keep the dictated words.
    inlineRef.current?.finish();
    inlineRef.current = null;
    levelsRef.current.fill(0);
    releaseHistory();
    downloadRef.current = false;
    for (const timer of downloadTimers.current) clearTimeout(timer);
    downloadTimers.current = [];
    if (mounted.current) {
      // Keep a background model-download pill alive past dictation;
      // only blocking download/success/error pills die with the session.
      setDownload((current) => (current?.background ? current : null));
      setListening(false);
      setStarting(false);
      setTitle(nextTitle);
    }
    if (!wasActive) return;
    if (dictationStats.current) {
      const { startedAt, words } = dictationStats.current;
      dictationStats.current = null;
      const api = desktopAPI();
      void api?.nerdCounter?.("dictation_session").catch(() => undefined);
      void api?.nerdCounter?.("dictation_ms", Math.max(0, Date.now() - startedAt)).catch(() => undefined);
      if (words > 0) void api?.nerdCounter?.("dictation_words", words).catch(() => undefined);
    }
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
      modelRef.current = status;
      const background = backgroundDownload(status);
      if (background) {
        // Only surface a download the user has actually seen during
        // dictation; once seen, keep updating it even after dictation
        // stops, until it completes.
        if (activeRef.current) backgroundSeenRef.current = true;
        if (!backgroundSeenRef.current) return;
        // Never clobber a blocking download/success/error pill; the next
        // broadcast re-adds the background pill once that pill clears.
        setDownload((current) =>
          current && !current.background ? current : background,
        );
        return;
      }
      if (!backgroundSeenRef.current) {
        setDownload((current) => (current?.background ? null : current));
        return;
      }
      backgroundSeenRef.current = false;
      if (status.state === "ready") {
        setDownload({
          message: "Enhanced dictation ready",
          progress: 1,
          error: null,
          status: "success",
          background: true,
        });
        for (const timer of backgroundTimers.current) clearTimeout(timer);
        backgroundTimers.current = [
          setTimeout(() => {
            if (mounted.current) {
              setDownload((current) =>
                current?.background && current.status === "success"
                  ? { ...current, leaving: true }
                  : current,
              );
            }
          }, 1600),
          setTimeout(() => {
            if (mounted.current) {
              setDownload((current) =>
                current?.background && current.status === "success" ? null : current,
              );
            }
          }, 2050),
        ];
      } else if (status.state === "error") {
        setDownload({
          message: "Enhanced dictation download failed.",
          progress: null,
          error: status.error ?? "Download failed.",
          status: "error",
          background: true,
        });
      } else {
        // Cancelled/idle: no terminal pill.
        setDownload((current) => (current?.background ? null : current));
      }
    };
    void api.dictationModelStatus(prefs.appleIntelligence.dictationEngine).then(apply);
    void api.dictationPrewarm?.(prefs.appleIntelligence.dictationEngine);
    return api.onDictationModel?.(apply);
  }, [visible]);

  useEffect(() => {
    if (!options.suspended) return;
    stopRef.current();
  }, [options.suspended]);

  // Escape ends dictation and keeps the text, unless a menu, prompt, or
  // modal is open — those own Escape first.
  useEffect(() => {
    if (!listening) return;
    const onKey = (event: KeyboardEvent) => {
      const menuOpen = Boolean(
        document.querySelector(
          ".slash-menu, .composer-prompt, .composer-confirm, .settings-modal, .command-palette, .keyboard-help, [data-z8l-menu]",
        ),
      );
      if (
        !dictationEscapeShouldStop(
          {
            key: event.key,
            metaKey: event.metaKey,
            ctrlKey: event.ctrlKey,
            altKey: event.altKey,
            isComposing: event.isComposing,
          },
          true,
          menuOpen,
        )
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      stopRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [listening]);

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
      if (/using apple speech/i.test(event.message)) {
        // Parakeet failed to start and main fell back to Apple Speech:
        // clear the blocking load pill, keep any background download.
        downloadRef.current = false;
        setDownload((current) => (current?.background ? current : null));
        return;
      }
      if (/downloading enhanced dictation/i.test(event.message)) {
        // Parakeet model still downloading; this session runs on Apple
        // Speech, so the pill is background progress under the waveform,
        // fed with real percent from the model-status broadcast.
        backgroundSeenRef.current = true;
        const background = modelRef.current ? backgroundDownload(modelRef.current) : null;
        setDownload(
          background ?? {
            message: event.message.replace(/\s+\d+%$/, ""),
            progress: typeof event.progress === "number" ? event.progress : null,
            error: null,
            status: "downloading",
            background: true,
          },
        );
        return;
      }
      // Blocking phase: Apple speech-asset download (real progress when
      // the helper reports it) or Parakeet model load (indeterminate).
      downloadRef.current = true;
      setDownload({
        message: event.message,
        progress: typeof event.progress === "number" ? event.progress : null,
        error: null,
        status: "downloading",
      });
      return;
    }
    if (event.type === "ready") {
      const gate = audioGate.current;
      gate.live = true;
      const queued = gate.chunks;
      gate.chunks = [];
      for (const chunk of queued) sendPcm(chunk);
      const wasDownloading = downloadRef.current;
      downloadRef.current = false;
      if (wasDownloading) {
        setDownload({
          message: "Speech model ready",
          progress: 1,
          error: null,
          status: "success",
        });
        downloadTimers.current.push(
          setTimeout(() => {
            if (mounted.current) {
              setDownload((current) =>
                current?.status === "success" ? { ...current, leaving: true } : current,
              );
            }
          }, 1150),
          setTimeout(() => {
            if (mounted.current) {
              setDownload((current) => (current?.status === "success" ? null : current));
            }
          }, 1550),
        );
      } else {
        // Keep a background Parakeet download pill under the waveform;
        // only a blocking download earns the success pill above.
        setDownload((current) => (current?.background ? current : null));
      }
      setListening(true);
      setStarting(false);
      setTitle("Stop dictation");
      return;
    }
    if (event.type === "update") {
      if (dictationStats.current) {
        dictationStats.current.words = event.text.trim() ? event.text.trim().split(/\s+/).length : 0;
      }
      const locked = inlineRef.current?.update(event.stable, event.text) ?? false;
      if (locked && heldRef.current) {
        // Checkpoint each finalized section as its own undo step; the
        // volatile tail between checkpoints stays out of history.
        optionsRef.current.history.release();
        optionsRef.current.history.hold();
      }
      optionsRef.current.emit();
      return;
    }
    if (event.type === "error") {
      const wasDownloading = downloadRef.current;
      stopRef.current(event.message);
      if (wasDownloading && mounted.current) {
        setDownload({
          message: "Speech model download failed.",
          progress: null,
          error: event.message,
          status: "error",
        });
      }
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
    track("feature_used", { feature: "dictation", result: "started" });
    dictationStats.current = { startedAt: Date.now(), words: 0 };
    const token = generation.current + 1;
    generation.current = token;
    activeRef.current = true;
    audioGate.current = { live: false, chunks: [] };
    levelsRef.current.fill(0);
    setDownload((current) => (current?.background ? current : null));
    setListening(true);
    setStarting(true);
    setTitle("Starting dictation…");
    const editor = optionsRef.current.editor();
    if (editor) {
      // Anchor the live transcript at the caret now, so words land there
      // even if focus moves while the model downloads. History is held
      // for the session and checkpointed as sections finalize.
      inlineRef.current = InlineDictation.begin(editor);
      optionsRef.current.history.hold();
      heldRef.current = true;
    }
    unlistenRef.current = api.onDictation((event) => onEvent(event, token));
    void api.dictationStart(prefs.appleIntelligence.dictationEngine).then(async (result) => {
      if (token !== generation.current) return;
      if (!result?.ok) {
        activeRef.current = false;
        detach();
        inlineRef.current?.finish();
        inlineRef.current = null;
        releaseHistory();
        setListening(false);
        setStarting(false);
        setTitle(result?.help || "Dictation is not available.");
        return;
      }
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
      } catch (error) {
        if (token !== generation.current) return;
        const name = error instanceof Error ? error.name : "";
        stopRef.current(
          name === "NotAllowedError"
            ? "Microphone blocked. If z8l is already on in Privacy settings, restart z8l and try again."
            : "z8l could not open the microphone" + (name ? " (" + name + ")" : "") + ".",
        );
      }
    });
  };

  const retryDownload = () => {
    const api = desktopAPI();
    if (!api?.dictationModelDownload) return;
    backgroundSeenRef.current = true;
    setDownload({
      message: "Downloading enhanced dictation…",
      progress: null,
      error: null,
      status: "downloading",
      background: true,
    });
    void api.dictationModelDownload();
  };

  return {
    visible,
    listening,
    starting,
    disabled,
    title,
    download,
    levelsRef,
    toggle,
    retryDownload,
    stop,
    prewarm: () => {
      void desktopAPI()?.dictationPrewarm?.(prefs.appleIntelligence.dictationEngine);
    },
  };
}
