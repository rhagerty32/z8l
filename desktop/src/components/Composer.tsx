import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Bold, ChevronDown, Italic, Send, Sparkles, Strikethrough, Underline } from "lucide-react";
import { tryMarkdownShortcut } from "../composerMarkdown";
import {
  caretAnchor,
  emptyInlineFlags,
  flagsAtNode,
  flagsEqual,
  flagsForSelection,
  insertTextWithFlags,
  sameCaretAnchor,
  toggleInlineFormat,
  type InlineFlags,
  type InlineFormatId,
} from "../composerInlineFormat";
import {
  editorPlainText,
  getEditorSettings,
  setEditorSettings,
  subscribeEditorSettings,
  type HeadingTag,
} from "../editorSettings";
import {
  eventMatchesShortcut,
  formatShortcutLabel,
  useShortcutBindings,
} from "../shortcuts";
import { ShortcutHint } from "./ShortcutHint";
import { ComposerSizeMenu } from "./ComposerSizeMenu";

const maxComposerHeight = 160;

type FormatState = {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikethrough: boolean;
  block: HeadingTag;
};

const defaultFormatState: FormatState = {
  bold: false,
  italic: false,
  underline: false,
  strikethrough: false,
  block: "p",
};

function isBlockTag(tag: string): boolean {
  return tag === "p" || tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4" || tag === "h5" || tag === "h6";
}

function normalizeBlockTag(tag: string): HeadingTag {
  if (tag === "h5" || tag === "h6") return "h4";
  if (tag === "p" || tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4") return tag;
  return "p";
}

function blockTagAtSelection(root: HTMLElement): HeadingTag {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return "p";

  let node: Node | null = selection.getRangeAt(0).commonAncestorContainer;
  if (node.nodeType === Node.TEXT_NODE) node = node.parentElement;

  while (node && node !== root) {
    if (node instanceof HTMLElement) {
      const tag = node.tagName.toLowerCase();
      if (isBlockTag(tag)) return normalizeBlockTag(tag);
    }
    node = node.parentNode;
  }

  return "p";
}

function inlineFormatCommand(command: string): InlineFormatId | null {
  if (command === "bold") return "bold";
  if (command === "italic") return "italic";
  if (command === "underline") return "underline";
  if (command === "strikeThrough") return "strikethrough";
  return null;
}

function readFormatState(root: HTMLElement, typing: InlineFlags): FormatState {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return { ...defaultFormatState, ...typing };

  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) {
    return { ...defaultFormatState, ...typing };
  }

  const inline = range.collapsed ? typing : flagsForSelection(root, range);
  return { ...inline, block: blockTagAtSelection(root) };
}

function inlineFormatFromKey(key: string): InlineFormatId | null {
  if (key === "b") return "bold";
  if (key === "i") return "italic";
  if (key === "u") return "underline";
  return null;
}

function useEditorSettings() {
  return useSyncExternalStore(subscribeEditorSettings, getEditorSettings, getEditorSettings);
}

function isEmptyHtml(html: string) {
  return editorPlainText(html).length === 0;
}

function normalizeHtml(html: string) {
  const trimmed = html.trim();
  if (!trimmed || trimmed === "<br>") return "";
  return html;
}

function placeCaretAtStart(root: HTMLElement) {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(root);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

export function Composer({
  placeholder,
  value,
  onChange,
  onSend,
  onDraftReply,
  isDraftingReply = false,
  draftReplyEnabled = false,
  draftReplyHelp = "",
}: {
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onDraftReply?: () => void;
  isDraftingReply?: boolean;
  draftReplyEnabled?: boolean;
  draftReplyHelp?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const savedSelection = useRef<Range | null>(null);
  const syncRaf = useRef<number | undefined>(undefined);
  const typingFormats = useRef<InlineFlags>({ ...emptyInlineFlags });
  const typingAnchor = useRef<{ node: Node; offset: number } | null>(null);
  const bindings = useShortcutBindings();
  const editorSettings = useEditorSettings();
  const sendShortcut = formatShortcutLabel(bindings.send);
  const lastValue = useRef(value);
  const [formatState, setFormatState] = useState<FormatState>(defaultFormatState);

  const readEditorFormatState = () => {
    const root = ref.current;
    if (!root) return defaultFormatState;
    return readFormatState(root, typingFormats.current);
  };

  const rememberTyping = (flags: InlineFlags) => {
    typingFormats.current = flags;
    const selection = window.getSelection();
    if (selection?.rangeCount) {
      typingAnchor.current = caretAnchor(selection.getRangeAt(0));
    }
  };

  const syncTypingFromCaret = () => {
    const root = ref.current;
    const selection = window.getSelection();
    if (!root || !selection?.rangeCount) return;

    const range = selection.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return;

    if (sameCaretAnchor(range, typingAnchor.current)) return;

    typingFormats.current = range.collapsed
      ? flagsAtNode(range.startContainer, root)
      : flagsForSelection(root, range);
    typingAnchor.current = range.collapsed ? caretAnchor(range) : null;
  };

  const markdownOptions = () => ({
    bold: editorSettings.showBold,
    italic: editorSettings.showItalic,
    underline: editorSettings.showUnderline,
    strikethrough: editorSettings.showStrikethrough,
  });

  const tryApplyMarkdown = () => {
    const root = ref.current;
    if (!root) return false;
    return tryMarkdownShortcut(root, markdownOptions());
  };

  const syncFormatState = () => {
    window.cancelAnimationFrame(syncRaf.current ?? 0);
    syncRaf.current = window.requestAnimationFrame(() => {
      setFormatState(readEditorFormatState());
    });
  };

  const syncFormatStateNow = () => {
    setFormatState(readEditorFormatState());
  };

  const emitHtmlChange = () => {
    const el = ref.current;
    if (!el) return;
    const html = normalizeHtml(el.innerHTML);
    lastValue.current = html;
    onChange(html);
    resize();
  };

  const captureSelection = () => {
    const root = ref.current;
    const selection = window.getSelection();
    if (!root || !selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (root.contains(range.commonAncestorContainer)) {
      savedSelection.current = range.cloneRange();
    }
  };

  const restoreSelection = () => {
    const range = savedSelection.current;
    const selection = window.getSelection();
    if (!range || !selection) return;
    selection.removeAllRanges();
    selection.addRange(range);
  };

  const resize = () => {
    const el = ref.current;
    if (!el) return;
    el.style.overflowY = "hidden";
    el.style.height = "0px";
    const next = Math.min(Math.max(el.scrollHeight, 36), maxComposerHeight);
    el.style.height = `${next}px`;
    if (el.scrollHeight > maxComposerHeight) el.style.overflowY = "auto";
  };

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (value !== lastValue.current && el.innerHTML !== value) {
      el.innerHTML = value || "";
      lastValue.current = value;
    }
    resize();
  }, [value]);

  useEffect(() => {
    const sync = () => {
      syncTypingFromCaret();
      syncFormatState();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Meta" || e.key === "Control") {
        syncTypingFromCaret();
        syncFormatState();
      }
    };
    document.addEventListener("selectionchange", sync);
    document.addEventListener("keyup", onKeyUp);
    return () => {
      document.removeEventListener("selectionchange", sync);
      document.removeEventListener("keyup", onKeyUp);
      window.cancelAnimationFrame(syncRaf.current ?? 0);
    };
  }, []);

  const emitChange = () => {
    emitHtmlChange();
    syncFormatState();
  };

  const applyInlineKind = (kind: InlineFormatId) => {
    const el = ref.current;
    if (!el) return;
    rememberTyping(toggleInlineFormat(el, kind, typingFormats.current));
    syncFormatStateNow();
    emitHtmlChange();
  };

  const runFormat = (command: string, value?: string) => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    restoreSelection();

    const inlineKind = inlineFormatCommand(command);
    if (inlineKind) {
      applyInlineKind(inlineKind);
      return;
    }

    document.execCommand(command, false, value);
    emitChange();
  };

  const applyHeading = (tag: HeadingTag) => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    restoreSelection();
    document.execCommand("formatBlock", false, tag === "p" ? "p" : tag);
    emitChange();
  };

  const applyDefaultBlock = () => {
    if (editorSettings.defaultSize === "p") return;
    const el = ref.current;
    if (!el || !isEmptyHtml(el.innerHTML)) return;
    document.execCommand("formatBlock", false, editorSettings.defaultSize);
  };

  const hasFormatButtons =
    Boolean(onDraftReply) ||
    editorSettings.showBold ||
    editorSettings.showUnderline ||
    editorSettings.showItalic ||
    editorSettings.showStrikethrough ||
    editorSettings.showSize;

  const toolbarHidden =
    !editorSettings.toolbarVisible || editorSettings.toolbarCollapsed;

  const showFormattingBar = () => {
    setEditorSettings({ toolbarVisible: true, toolbarCollapsed: false });
  };

  const hideFormattingBar = () => {
    setEditorSettings({ toolbarCollapsed: true });
  };

  return (
    <div
      className={
        hasFormatButtons && toolbarHidden
          ? "composer-wrap is-toolbar-hidden"
          : "composer-wrap"
      }
    >
      {hasFormatButtons && toolbarHidden ? (
        <div className="composer-format-anchor">
          <button
            className="composer-format-show"
            type="button"
            aria-label="Show formatting toolbar"
            onClick={showFormattingBar}
          >
            Aa
          </button>
        </div>
      ) : null}

      <div className="composer-card">
        {hasFormatButtons ? (
          <div
            className={
              toolbarHidden ? "composer-toolbar-frame is-hidden" : "composer-toolbar-frame"
            }
            aria-hidden={toolbarHidden}
          >
            <div className="composer-toolbar">
              <div className="composer-toolbar-buttons">
                {onDraftReply ? (
                  <button
                    className="composer-tool"
                    type="button"
                    title={draftReplyHelp}
                    disabled={isDraftingReply || !draftReplyEnabled}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onDraftReply}
                  >
                    <Sparkles size={15} strokeWidth={1.75} aria-hidden />
                  </button>
                ) : null}
                {editorSettings.showBold ? (
                  <button
                    className={formatState.bold ? "composer-tool is-active" : "composer-tool"}
                    type="button"
                    title="Bold"
                    aria-pressed={formatState.bold}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      captureSelection();
                    }}
                    onClick={() => runFormat("bold")}
                  >
                    <Bold size={15} strokeWidth={1.75} aria-hidden />
                  </button>
                ) : null}
                {editorSettings.showItalic ? (
                  <button
                    className={formatState.italic ? "composer-tool is-active" : "composer-tool"}
                    type="button"
                    title="Italic"
                    aria-pressed={formatState.italic}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      captureSelection();
                    }}
                    onClick={() => runFormat("italic")}
                  >
                    <Italic size={15} strokeWidth={1.75} aria-hidden />
                  </button>
                ) : null}
                {editorSettings.showUnderline ? (
                  <button
                    className={formatState.underline ? "composer-tool is-active" : "composer-tool"}
                    type="button"
                    title="Underline"
                    aria-pressed={formatState.underline}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      captureSelection();
                    }}
                    onClick={() => runFormat("underline")}
                  >
                    <Underline size={15} strokeWidth={1.75} aria-hidden />
                  </button>
                ) : null}
                {editorSettings.showStrikethrough ? (
                  <button
                    className={formatState.strikethrough ? "composer-tool is-active" : "composer-tool"}
                    type="button"
                    title="Strikethrough"
                    aria-pressed={formatState.strikethrough}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      captureSelection();
                    }}
                    onClick={() => runFormat("strikeThrough")}
                  >
                    <Strikethrough size={15} strokeWidth={1.75} aria-hidden />
                  </button>
                ) : null}
                {editorSettings.showSize ? (
                  <ComposerSizeMenu
                    value={formatState.block}
                    onChange={applyHeading}
                    onMouseDown={captureSelection}
                  />
                ) : null}
              </div>
              <button
                className="composer-toolbar-toggle"
                type="button"
                aria-label="Hide formatting toolbar"
                onClick={hideFormattingBar}
              >
                <ChevronDown size={16} strokeWidth={1.75} aria-hidden />
              </button>
            </div>
          </div>
        ) : null}

        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            if (!isEmptyHtml(value)) onSend();
          }}
        >
          <div
            ref={ref}
            className="composer-editor"
            contentEditable
            role="textbox"
            aria-multiline="true"
            data-placeholder={placeholder}
            suppressContentEditableWarning
            onBeforeInput={(e) => {
              if (e.nativeEvent.inputType !== "insertText" || e.data == null) return;
              const root = ref.current;
              const selection = window.getSelection();
              if (!root || !selection?.rangeCount) return;
              if (!root.contains(selection.getRangeAt(0).commonAncestorContainer)) return;

              if (isEmptyHtml(root.innerHTML)) {
                root.innerHTML = "";
                placeCaretAtStart(root);
              }

              const range = selection.getRangeAt(0);
              const wanted = typingFormats.current;
              const actual = flagsAtNode(range.startContainer, root);
              if (flagsEqual(wanted, actual)) return;

              e.preventDefault();
              insertTextWithFlags(root, e.data, wanted);
              rememberTyping(wanted);
              emitHtmlChange();
              syncFormatStateNow();
            }}
            onInput={() => {
              const root = ref.current;
              if (root && isEmptyHtml(root.innerHTML)) {
                root.innerHTML = "";
                rememberTyping({ ...emptyInlineFlags });
                placeCaretAtStart(root);
                emitHtmlChange();
                syncFormatStateNow();
                return;
              }
              if (tryApplyMarkdown()) {
                const root = ref.current;
                const selection = window.getSelection();
                if (root && selection?.rangeCount) {
                  rememberTyping(flagsAtNode(selection.getRangeAt(0).startContainer, root));
                }
                emitHtmlChange();
                syncFormatState();
                return;
              }
              emitChange();
            }}
            onFocus={() => {
              applyDefaultBlock();
              syncTypingFromCaret();
              syncFormatState();
            }}
            onKeyUp={(e) => {
              if (inlineFormatFromKey(e.key.toLowerCase())) return;
              syncFormatState();
            }}
            onMouseUp={() => {
              syncTypingFromCaret();
              syncFormatState();
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && !e.altKey) {
                const kind = inlineFormatFromKey(e.key.toLowerCase());
              if (kind) {
                if (e.repeat) return;
                e.preventDefault();
                applyInlineKind(kind);
                return;
              }
              }
              if (eventMatchesShortcut(e, "send")) {
                e.preventDefault();
                if (!isEmptyHtml(value)) onSend();
                return;
              }
              if (eventMatchesShortcut(e, "newLine")) {
                e.preventDefault();
                ref.current?.focus();
                document.execCommand("insertLineBreak");
                emitChange();
              }
            }}
          />
          <ShortcutHint label="Send" binding={bindings.send}>
            <button
              className="send"
              type="submit"
              disabled={isEmptyHtml(value)}
              aria-label={`Send (${sendShortcut})`}
            >
              <Send size={18} strokeWidth={1.75} aria-hidden />
            </button>
          </ShortcutHint>
        </form>
      </div>
    </div>
  );
}
