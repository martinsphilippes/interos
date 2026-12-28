/**
 * Leitor de markdown sem dependências: texto -> árvore. Títulos, listas (com nível dentro de nível), tabelas, citações,
 * código, linha divisória, **negrito**, *itálico*, `código`, [links](https://...), endereços soltos e marcas de fonte
 * ("[^1]"). HTML não existe aqui: vira texto. Quem desenha é `components/ui/markdown`.
 *
 * O texto pode ter sido feito para travar a tela (um arquivo pode mandar a IA escrever qualquer coisa): nenhuma expressão
 * volta atrás mais do que uma vez no mesmo trecho, e o nível dentro de nível tem fim.
 */

export type Inline =
  | string
  | { type: "strong" | "em"; children: Inline[] }
  | { type: "code"; text: string }
  | { type: "link"; url: string; children: Inline[] }
  | { type: "note"; n: number }
  | { type: "br" };

export type Block =
  | { type: "heading"; level: number; children: Inline[] }
  | { type: "p"; children: Inline[] }
  | { type: "list"; ordered: boolean; start: number; items: Block[][] }
  /** A linha traz só as colunas que ela tem: completar com vazio faria a tabela larga crescer ao quadrado. */
  | { type: "table"; head: Inline[][]; rows: Inline[][][] }
  | { type: "quote"; blocks: Block[] }
  | { type: "code"; text: string }
  | { type: "hr" };

export interface MarkdownOptions {
  /** A barra invertida tira o efeito da marca seguinte ("5 \* 3"), como a IA escreve. Sem isto, "\\servidor\.dados" fica inteiro. */
  escapes?: boolean;
}

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^\s*(#{1,6})(?=\s)/;
const HR = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s*>\s?/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+([^]*)$/;
/** Sem os espaços. */
const TABLE_RULE = /^\|?:?-+:?(?:\|:?-+:?)*\|?$/;
/** Lista ou citação dentro de outra: daqui para baixo, é texto. */
const MAX_DEPTH = 8;

const indentOf = (line: string) => line.length - line.trimStart().length;
const isOrdered = (marker: string) => marker.length > 1;
/** A linha abre uma tabela: tem colunas, e a de baixo é a régua ("|---|---|"). */
const opensTable = (lines: readonly string[], i: number) => lines[i].includes("|") && lines[i + 1]?.includes("|") === true && TABLE_RULE.test(lines[i + 1].replace(/\s+/g, ""));
const opensBlock = (lines: readonly string[], i: number) => [FENCE, HEADING, HR, QUOTE, ITEM].some((r) => r.test(lines[i])) || opensTable(lines, i);

/** Colunas da linha; "\\|" é uma barra de verdade. */
const cellsOf = (line: string): string[] =>
  line
    .trim()
    .replace(/^\||(?<!\\)\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, "|"));

export const parseMarkdown = (source: string, options: MarkdownOptions = {}): Block[] => parseLines(source.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n"), options, 0);

function parseLines(lines: readonly string[], options: MarkdownOptions, depth: number): Block[] {
  const inline = (text: string) => parseInline(text, options);
  if (depth > MAX_DEPTH) return [{ type: "p", children: inline(lines.join("\n").trim()) }];
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const heading = HEADING.exec(line);
    if (FENCE.test(line)) {
      let end = i + 1;
      while (end < lines.length && !FENCE.test(lines[end])) end++;
      blocks.push({ type: "code", text: lines.slice(i + 1, end).join("\n") });
      i = end + 1;
    } else if (heading) {
      blocks.push({ type: "heading", level: heading[1].length, children: inline(line.slice(heading[0].length).trim().replace(/(?:^|\s)#+$/, "").trimEnd()) });
      i++;
    } else if (HR.test(line)) {
      blocks.push({ type: "hr" });
      i++;
    } else if (QUOTE.test(line)) {
      let end = i;
      while (end < lines.length && QUOTE.test(lines[end])) end++;
      blocks.push({ type: "quote", blocks: parseLines(lines.slice(i, end).map((l) => l.replace(QUOTE, "")), options, depth + 1) });
      i = end;
    } else if (opensTable(lines, i)) {
      const head = cellsOf(line).map(inline);
      let end = i + 2;
      while (end < lines.length && lines[end].includes("|")) end++;
      // Coluna a mais que o cabeçalho fica de fora.
      blocks.push({ type: "table", head, rows: lines.slice(i + 2, end).map((l) => cellsOf(l).slice(0, head.length).map(inline)) });
      i = end;
    } else if (ITEM.test(line)) {
      const list = parseList(lines, i, options, depth + 1);
      blocks.push(list.block);
      i = list.end;
    } else {
      let end = i + 1;
      while (end < lines.length && lines[end].trim() && !opensBlock(lines, end)) end++;
      blocks.push({ type: "p", children: inline(lines.slice(i, end).map((l) => l.trim()).join("\n")) });
      i = end;
    }
  }
  return blocks;
}

/** Do primeiro item até o fim da lista. O que está recuado além do marcador é do item, inclusive outra lista. */
function parseList(lines: readonly string[], from: number, options: MarkdownOptions, depth: number): { block: Block; end: number } {
  const [, lead, marker] = ITEM.exec(lines[from])!;
  const [indent, ordered] = [lead.length, isOrdered(marker)];
  const items: Block[][] = [];
  let i = from;
  while (i < lines.length) {
    const item = ITEM.exec(lines[i]);
    // Até um espaço de diferença ainda é o mesmo nível.
    if (!item || HR.test(lines[i]) || isOrdered(item[2]) !== ordered || Math.abs(item[1].length - indent) > 1) break;
    const content = [item[3]];
    let end = i + 1;
    for (; end < lines.length; end++) {
      if (!lines[end].trim()) content.push("");
      else if (indentOf(lines[end]) > indent + 1) content.push(lines[end]);
      else break;
    }
    // O recuo do conteúdo é o da linha menos recuada: quem escreve usa 2, 3 ou 4 espaços.
    const inner = content.slice(1).filter((l) => l.trim());
    const cut = Math.min(...inner.map(indentOf));
    items.push(parseLines([content[0], ...content.slice(1).map((l) => l.slice(cut))], options, depth));
    // As linhas em branco do fim não são do item.
    i = end;
  }
  return { block: { type: "list", ordered, start: ordered ? Number.parseInt(marker, 10) : 1, items }, end: i };
}

/** Na ordem: `código`, [^1], link ou imagem, endereço solto, **negrito**, *itálico*, _itálico_, quebra; o escape, no fim. */
const MARKS = [
  /`([^`\n]+)`/,
  /\[\^(\d+)\]/,
  // Imagem nunca é carregada: fica como link. O endereço pode ter parênteses: ".../Fator_(R)".
  /!?\[([^\]\n]{1,300})\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"\n]*")?\)/,
  /(https?:\/\/[^\s<>()[\]*`|]*[^\s<>()[\]*`|.,;:!?])/,
  /\*\*(?=\S)((?:[^*]|\*(?!\*))+?)(?<=\S)\*\*/,
  // Só na borda de palavra: "5*3 e 4*2" é conta, "NOME_DO_CAMPO" é nome.
  /(?<![\w*])\*(?=[^\s*])([^*\n]+)(?<=\S)\*(?![\w*])/,
  /(?<!\w)_(?=[^\s_])([^_\n]+)(?<=\S)_(?!\w)/,
  /<br\s*\/?>|\n/,
];
const anyOf = (marks: readonly RegExp[]) => new RegExp(marks.map((r) => r.source).join("|"), "gi");
const INLINE = anyOf(MARKS);
const WITH_ESCAPES = anyOf([...MARKS, /\\([\\`*_{}[\]()#+\-.!|$~>])/]);

export function parseInline(text: string, options: MarkdownOptions = {}): Inline[] {
  const out: Inline[] = [];
  const add = (piece: string) => {
    const last = out.length - 1;
    if (typeof out[last] === "string") out[last] += piece;
    else if (piece) out.push(piece);
  };
  let at = 0;
  for (const m of text.matchAll(options.escapes ? WITH_ESCAPES : INLINE)) {
    add(text.slice(at, m.index));
    at = m.index + m[0].length;
    const [, code, note, label, url, address, strong, em, em2, escaped] = m;
    if (escaped) add(escaped);
    else if (code) out.push({ type: "code", text: code });
    else if (note) out.push({ type: "note", n: Number(note) });
    else if (url) out.push({ type: "link", url, children: parseInline(label, options) });
    else if (address) out.push({ type: "link", url: address, children: [address] });
    else if (strong) out.push({ type: "strong", children: parseInline(strong, options) });
    else if (em ?? em2) out.push({ type: "em", children: parseInline(em ?? em2, options) });
    else out.push({ type: "br" });
  }
  add(text.slice(at));
  return out;
}

const linkText = (url: string, label: string): string => (label === url ? url : `${label} (${url})`);

/** O texto corrido, sem as marcas: para copiar e colar em e-mail ou WhatsApp. `linkOf`: como escrever um link. */
export function markdownText(source: string, { linkOf = linkText, ...options }: MarkdownOptions & { linkOf?: (url: string, label: string) => string } = {}): string {
  const inline = (nodes: readonly Inline[]): string =>
    nodes
      .map((n) => {
        if (typeof n === "string") return n;
        if (n.type === "br") return "\n";
        if (n.type === "note") return "";
        if (n.type === "code") return n.text;
        return n.type === "link" ? linkOf(n.url, inline(n.children)) : inline(n.children);
      })
      .join("");
  const lines = (blocks: readonly Block[], gap: string): string =>
    blocks
      .map((b) => {
        switch (b.type) {
          case "heading":
          case "p":
            return inline(b.children);
          case "code":
            return b.text;
          case "hr":
            return "";
          case "quote":
            return lines(b.blocks, "\n");
          case "table":
            return [b.head, ...b.rows].map((row) => row.map(inline).join(" | ")).join("\n");
          case "list":
            return b.items.map((item, i) => `${b.ordered ? `${b.start + i}.` : "-"} ${lines(item, "\n").replace(/\n/g, "\n   ")}`).join("\n");
        }
      })
      .filter(Boolean)
      .join(gap);
  return lines(parseMarkdown(source, options), "\n\n");
}
