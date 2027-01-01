import { Fragment, useMemo, type ReactNode } from "react";
import { Check } from "lucide-react";
import {
  parseHubSpotMarkdown,
  type MarkdownBlock,
  type MarkdownInline,
} from "../hubspotMarkdown";

/**
 * HubSpot note/activity body rendered as native formatted text (#140):
 * headings, lists, bold/italic, links and code in z8l's own typography.
 * The parser produces an AST and this renders React nodes only — note
 * HTML is never injected, and links were allowlisted during parsing.
 */
export function HubSpotActivityBody({ body, title }: { body: string; title?: string }) {
  const blocks = useMemo(
    () => parseHubSpotMarkdown(body, { dropTitle: title }),
    [body, title],
  );
  if (!blocks.length) return null;
  return <div className="hubspot-activity-markdown">{blocks.map(renderBlock)}</div>;
}

function renderBlock(block: MarkdownBlock, index: number): ReactNode {
  switch (block.kind) {
    case "heading": {
      const Tag = block.level === 1 ? "h4" : block.level === 2 ? "h5" : "h6";
      return (
        <Tag key={index} className={`hubspot-activity-md-heading is-h${block.level}`}>
          {renderInlines(block.inlines)}
        </Tag>
      );
    }
    case "paragraph":
      return <p key={index}>{renderInlines(block.inlines)}</p>;
    case "list": {
      const Tag = block.ordered ? "ol" : "ul";
      return (
        <Tag key={index} start={block.ordered && block.start !== 1 ? block.start : undefined}>
          {block.items.map((item, itemIndex) => (
            <li
              key={itemIndex}
              className={item.checked === null ? undefined : "is-task"}
              data-checked={item.checked === null ? undefined : item.checked || undefined}
            >
              {item.checked !== null ? (
                <span className="hubspot-activity-md-check" aria-hidden>
                  {item.checked ? <Check size={10} strokeWidth={3} /> : null}
                </span>
              ) : null}
              <span className="hubspot-activity-md-item">
                {renderInlines(item.inlines)}
                {item.children.map(renderBlock)}
              </span>
            </li>
          ))}
        </Tag>
      );
    }
    case "quote":
      return <blockquote key={index}>{block.blocks.map(renderBlock)}</blockquote>;
    case "code":
      return (
        <pre key={index} className="hubspot-activity-md-code">
          <code>{block.text}</code>
        </pre>
      );
    case "table":
      return (
        <div key={index} className="hubspot-activity-md-table-wrap">
          <table>
            <thead>
              <tr>
                {block.head.map((cell, cellIndex) => (
                  <th key={cellIndex}>{renderInlines(cell)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex}>{renderInlines(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "rule":
      return <hr key={index} />;
  }
}

function renderInlines(inlines: MarkdownInline[]): ReactNode {
  return inlines.map((node, index) => {
    switch (node.kind) {
      case "text":
        return <Fragment key={index}>{node.text}</Fragment>;
      case "break":
        return <br key={index} />;
      case "code":
        return <code key={index}>{node.text}</code>;
      case "strong":
        return <strong key={index}>{renderInlines(node.children)}</strong>;
      case "em":
        return <em key={index}>{renderInlines(node.children)}</em>;
      case "strike":
        return <s key={index}>{renderInlines(node.children)}</s>;
      case "link":
        return (
          <a key={index} href={node.href} target="_blank" rel="noreferrer noopener" title={node.href}>
            {renderInlines(node.children)}
          </a>
        );
    }
  });
}
