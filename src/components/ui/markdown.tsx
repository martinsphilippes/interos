import * as React from "react";
import { parseMarkdown, type Block, type Inline, type MarkdownOptions } from "@/lib/markdown";
import { cn } from "@/lib/utils";

/** Links só com http(s), mailto ou caminho interno (/...). */
export function safeHref(url: string): string | null {
  return /^https?:\/\//i.test(url) || /^mailto:/i.test(url) || (url.startsWith("/") && !url.startsWith("//")) ? url : null;
}

export interface MarkdownProps extends MarkdownOptions {
  source: string;
  className?: string;
  /** Endereço que vira link; null = fica só o texto. Padrão: `safeHref`. */
  linkOf?: (url: string) => string | null;
  /** Fonte da marca "[^n]"; null = a marca não aparece. */
  noteOf?: (n: number) => { href: string; title: string } | null;
}

/** Texto em markdown (`src/lib/markdown.ts`), sem HTML cru e sem carregar imagem. */
export function Markdown({ source, className, escapes, linkOf = safeHref, noteOf }: MarkdownProps) {
  const blocks = React.useMemo(() => parseMarkdown(source, { escapes }), [source, escapes]);
  const draw = { linkOf, noteOf };
  return <div className={cn("flex flex-col gap-3 text-[15px] leading-relaxed text-foreground [overflow-wrap:anywhere]", className)}>{drawBlocks(blocks, draw)}</div>;
}

type Draw = Required<Pick<MarkdownProps, "linkOf">> & Pick<MarkdownProps, "noteOf">;

const HEADINGS = ["text-xl font-semibold tracking-tight", "text-lg font-semibold tracking-tight", "text-base font-semibold", "text-[15px] font-semibold"];

const drawBlocks = (blocks: readonly Block[], draw: Draw): React.ReactNode => blocks.map((b, i) => <BlockView key={i} block={b} draw={draw} />);

function BlockView({ block: b, draw }: { block: Block; draw: Draw }) {
  switch (b.type) {
    case "heading": {
      // "#" vira h2: o h1 é o título da página.
      const level = Math.min(b.level, 4);
      return React.createElement(`h${level + 1}`, { className: cn("mt-1", HEADINGS[level - 1]) }, drawInline(b.children, draw));
    }
    case "p":
      return <p>{drawInline(b.children, draw)}</p>;
    case "list": {
      const List = b.ordered ? "ol" : "ul";
      return (
        <List start={b.ordered && b.start !== 1 ? b.start : undefined} className={cn("flex flex-col gap-1 pl-6", b.ordered ? "list-decimal" : "list-disc")}>
          {b.items.map((item, i) => (
            <li key={i}>
              {item.map((inner, j) =>
                // O texto do item fica na linha do marcador; o que vem depois, abaixo.
                inner.type === "p" && j === 0 ? <React.Fragment key={j}>{drawInline(inner.children, draw)}</React.Fragment> : <div key={j} className="mt-1"><BlockView block={inner} draw={draw} /></div>,
              )}
            </li>
          ))}
        </List>
      );
    }
    case "table":
      return (
        <div className="overflow-x-auto rounded-lg border border-border [overflow-wrap:normal]">
          <table className="w-full border-collapse text-sm">
            <thead className="bg-surface-muted text-left">
              <tr>
                {b.head.map((cell, i) => (
                  <th key={i} scope="col" className="px-3 py-2 font-semibold">
                    {drawInline(cell, draw)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((row, i) => (
                <tr key={i} className="border-t border-border">
                  {row.map((cell, j) => (
                    <td key={j} className="min-w-24 px-3 py-2 align-top">
                      {drawInline(cell, draw)}
                    </td>
                  ))}
                  {row.length < b.head.length ? <td colSpan={b.head.length - row.length} /> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "quote":
      return <blockquote className="flex flex-col gap-2 border-l-2 border-border-strong pl-3 text-muted">{drawBlocks(b.blocks, draw)}</blockquote>;
    case "code":
      return <pre className="overflow-x-auto rounded-lg bg-surface-muted p-3 font-mono text-[13px] [overflow-wrap:normal]">{b.text}</pre>;
    case "hr":
      return <hr className="border-border" />;
  }
}

/** "R$ 280.000", "nº 123" e "§ 5º" não quebram no meio da linha. */
const glue = (text: string) => text.replace(/(R\$|nº|art\.|§) (?=\d)/g, "$1\u00A0");

const drawInline = (nodes: readonly Inline[], draw: Draw): React.ReactNode => nodes.map((n, i) => <InlineView key={i} node={n} draw={draw} />);

function InlineView({ node: n, draw }: { node: Inline; draw: Draw }) {
  if (typeof n === "string") return glue(n);
  switch (n.type) {
    case "br":
      return <br />;
    case "strong":
      return <strong className="font-semibold">{drawInline(n.children, draw)}</strong>;
    case "em":
      return <em>{drawInline(n.children, draw)}</em>;
    case "code":
      return <code className="rounded bg-surface-hover px-1 py-0.5 font-mono text-[0.9em]">{n.text}</code>;
    case "note": {
      const note = draw.noteOf?.(n.n);
      if (!note) return null;
      return (
        <sup className="ml-0.5">
          <a href={note.href} target="_blank" rel="noreferrer" title={note.title} aria-label={`Fonte ${n.n}: ${note.title}`} className="rounded bg-surface-hover px-1 py-0.5 text-[0.75em] font-semibold text-secondary-fg no-underline hover:underline">
            {n.n}
          </a>
        </sup>
      );
    }
    case "link": {
      const href = draw.linkOf(n.url);
      const label = drawInline(n.children, draw);
      if (!href) return <span>{label}</span>;
      const inside = href.startsWith("/");
      return (
        <a href={href} target={inside ? undefined : "_blank"} rel={inside ? undefined : "noreferrer"} className="font-medium text-secondary-fg underline underline-offset-2 hover:text-secondary">
          {label}
        </a>
      );
    }
  }
}
