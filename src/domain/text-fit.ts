/**
 * Texto dentro de uma caixa de tamanho fixo (hoje, os campos do PDF do boleto): quebra as linhas nos separadores do
 * próprio texto (", " e " · "), para não partir o nome da cidade ou o CNPJ ao meio; diminui a letra quando não cabe; e
 * só corta com reticências quando nem a menor letra resolve. Regra pura: quem desenha informa como medir.
 */

/** Largura do texto num tamanho de letra, na mesma unidade da caixa. */
export type MeasureText = (text: string, size: number) => number;

export interface TextBox {
  width: number;
  height: number;
  /** Tamanho normal da letra e o menor aceito. */
  size: number;
  minSize: number;
}

export interface FittedText {
  size: number;
  lines: string[];
}

/** Altura de uma linha: a letra e um respiro. */
export const lineHeight = (size: number): number => size + 1.5;

/** De quanto em quanto a letra diminui até caber. */
const SIZE_STEP = 0.2;
/** Folga para a soma de decimais não derrubar o que cabe exato. */
const EPSILON = 0.001;

/** Onde a linha pode ser quebrada: nos separadores do texto, entre palavras ou, em último caso, entre letras. */
type BreakLevel = "separador" | "palavra" | "letra";
const NEXT_LEVEL: Record<BreakLevel, BreakLevel> = { separador: "palavra", palavra: "letra", letra: "letra" };

/** Um pedaço que não se quebra neste nível; `joiner` liga ao pedaço anterior e some quando a linha quebra antes dele. */
interface Piece {
  text: string;
  joiner: string;
}

function splitPieces(text: string, level: BreakLevel): Piece[] {
  if (level === "letra") return Array.from(text, (char) => ({ text: char, joiner: "" }));
  if (level === "palavra") return text.split(" ").map((word) => ({ text: word, joiner: " " }));
  const pieces: Piece[] = [];
  let joiner = "";
  // A vírgula fica no fim da linha; o " · " some na quebra.
  for (const part of text.split(/(, | · )/)) {
    if (part === ", " || part === " · ") {
      if (part === ", " && pieces.length > 0) pieces[pieces.length - 1].text += ",";
      joiner = part === ", " ? " " : part;
      continue;
    }
    if (part) pieces.push({ text: part, joiner });
  }
  return pieces;
}

/** Quebra o texto em linhas que cabem (`fits`), a partir do nível pedido; o pedaço que não cabe sozinho desce um nível. */
export function breakLines(text: string, fits: (line: string) => boolean, level: BreakLevel = "separador"): string[] {
  const lines: string[] = [];
  let line = "";
  for (const piece of splitPieces(text, level)) {
    const joined = line ? `${line}${piece.joiner}${piece.text}` : piece.text;
    if (fits(joined)) {
      line = joined;
      continue;
    }
    if (line) lines.push(line);
    if (level === "letra" || fits(piece.text)) {
      line = piece.text;
      continue;
    }
    const inner = breakLines(piece.text, fits, NEXT_LEVEL[level]);
    lines.push(...inner.slice(0, -1));
    line = inner[inner.length - 1] ?? "";
  }
  if (line) lines.push(line);
  return lines;
}

/** Linhas do texto (cada "\n" começa outra) na maior letra em que tudo cabe na caixa. */
export function fitText(text: string, box: TextBox, measure: MeasureText): FittedText {
  const paragraphs = text.split("\n");
  const maxLines = (size: number) => Math.max(1, Math.floor((box.height + EPSILON) / lineHeight(size)));
  const layout = (size: number, level: BreakLevel) =>
    paragraphs.flatMap((p) => breakLines(p, (line) => measure(line, size) <= box.width + EPSILON, level));
  for (let size = box.size; size > box.minSize; size -= SIZE_STEP) {
    for (const level of ["separador", "palavra"] as const) {
      const lines = layout(size, level);
      if (lines.length <= maxLines(size)) return { size, lines };
    }
  }
  const lines = layout(box.minSize, "palavra");
  const max = maxLines(box.minSize);
  if (lines.length <= max) return { size: box.minSize, lines };
  // Nem na menor letra: as linhas que cabem, com reticências no fim.
  let last = lines[max - 1];
  while (last && measure(`${last}…`, box.minSize) > box.width) last = last.slice(0, -1);
  return { size: box.minSize, lines: [...lines.slice(0, max - 1), `${last.trimEnd()}…`] };
}
