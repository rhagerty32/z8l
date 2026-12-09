import { useEffect, useRef, useState, type ReactNode } from "react";
import { bytesFromSrc, parseDocx } from "../docx/parse";
import type { DocxBlock, DocxInline, DocxParagraph, DocxParseError } from "../docx/model";
import { EmptyState, PreviewLoading } from "./EmptyState";
import "./docxPreview.css";

/**
 * Word preview inside the attachment viewer: headings, runs, lists, tables, links and images.
 * Loaded lazily with its parser, so none of it is in the startup bundle.
 */

type LoadState =
  | { status: "loading" }
  | { status: "ready"; blocks: DocxBlock[]; truncated: boolean }
  | { status: "error"; error: DocxParseError };

const HEADING = ["p", "h1", "h2", "h3", "h4", "h5", "h6"] as const;

export function DocxPreview({ src, onReady }: { src: string; onReady?: () => void }) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    void (async () => {
      try {
        const bytes = await bytesFromSrc(src);
        const result = await parseDocx(bytes);
        if (cancelled) return;
        setState(result.ok ? { status: "ready", blocks: result.doc.blocks, truncated: result.doc.truncated } : { status: "error", error: result.error });
      } catch {
        if (!cancelled) {
          setState({
            status: "error",
            error: {
              code: "corrupt",
              title: "Couldn’t read this document",
              detail: "The file looks damaged or isn’t a Word document. Download it to open it in another app.",
            },
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [src]);

  useEffect(() => {
    if (state.status === "ready") onReadyRef.current?.();
  }, [state]);

  if (state.status === "loading") {
    return (
      <div className="docx-preview is-message">
        <PreviewLoading title="Loading preview" detail="Reading this document…" />
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div className="docx-preview is-message" data-docx-error={state.error.code}>
        <EmptyState compact icon="paperclip" kicker="DOCX" title={state.error.title} detail={state.error.detail} />
      </div>
    );
  }
  return (
    <>
      <article className="docx-preview" data-docx-ready="">
        <Blocks blocks={state.blocks} />
      </article>
      {state.truncated ? <p className="docx-more">Showing the start of this document. Download it to see the rest.</p> : null}
    </>
  );
}

function Blocks({ blocks }: { blocks: DocxBlock[] }) {
  const out: ReactNode[] = [];
  let i = 0;
  while (i < blocks.length) {
    const block = blocks[i];
    if (block.kind === "p" && block.list) {
      const kind = block.list.kind;
      const items: DocxParagraph[] = [];
      while (i < blocks.length) {
        const next = blocks[i];
        if (next.kind !== "p" || next.list?.kind !== kind) break;
        items.push(next);
        i += 1;
      }
      const Tag = kind === "number" ? "ol" : "ul";
      out.push(
        <Tag key={i}>
          {items.map((item, index) => (
            <li key={index} className={alignClass(item.align)} data-level={item.list?.level ? String(item.list.level) : undefined}>
              <Inlines inlines={item.inlines} />
            </li>
          ))}
        </Tag>,
      );
      continue;
    }
    out.push(<Block key={i} block={block} />);
    i += 1;
  }
  return out;
}

function Block({ block }: { block: DocxBlock }) {
  if (block.kind === "table") {
    return (
      <table>
        <tbody>
          {block.rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, c) => (
                <td key={c}>
                  <Blocks blocks={cell.blocks} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  const Tag = HEADING[Math.min(block.level, 6)] ?? "p";
  return (
    <Tag className={alignClass(block.align)}>
      <Inlines inlines={block.inlines} />
    </Tag>
  );
}

function alignClass(align: DocxParagraph["align"]): string | undefined {
  if (align === "center") return "is-center";
  if (align === "right") return "is-right";
  if (align === "justify") return "is-justify";
  return undefined;
}

function Inlines({ inlines }: { inlines: DocxInline[] }) {
  if (inlines.length === 0) return <br />;
  return inlines.map((inline, index) => {
    if (inline.type === "image") return <img key={index} src={inline.src} alt="" />;
    const className = [
      "docx-run",
      inline.bold ? "docx-b" : "",
      inline.italic ? "docx-i" : "",
      inline.underline ? "docx-u" : "",
      inline.strike ? "docx-s" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const text = <span className={className}>{inline.text}</span>;
    if (!inline.href) return <span key={index}>{text}</span>;
    return (
      <a key={index} href={inline.href} target="_blank" rel="noreferrer noopener">
        {text}
      </a>
    );
  });
}
