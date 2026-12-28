import "server-only";
/** Portal do Contador — Assistente de IA (seção 8.7): o arquivo da pergunta, conferido e pronto para a IA. Não é guardado. */
import { createHash } from "node:crypto";
import { ASSISTANT_FILE_MAX_TEXT, assistantFileKind, assistantFileProblem, type AssistantFile } from "@/domain/partners/office-assistant";
import { hidePersonalCells, hidePersonalData } from "@/domain/personal-data";
import { safeFileName } from "@/domain/stored-files";
import { storable } from "@/lib/text";
import type { QuestionContent } from "../ai/office-assistant";
import { BusinessError } from "../auth/error-classes";
import { decodeText, sheetsOf, type SheetText } from "./office-clients-sheet";

const starts = (data: Buffer, text: string, at = 0) => data.subarray(at, at + text.length).toString("latin1") === text;
/** Pelo conteúdo, não pelo nome: a IA recusa imagem anunciada com o tipo errado. */
function imageType(data: Buffer): "image/png" | "image/jpeg" | "image/webp" | null {
  if (starts(data, "\x89PNG")) return "image/png";
  if (starts(data, "\xff\xd8\xff")) return "image/jpeg";
  return starts(data, "RIFF") && starts(data, "WEBP", 8) ? "image/webp" : null;
}

const tooMuch = () => new BusinessError("O arquivo tem conteúdo demais para uma pergunta. Mande só as linhas da dúvida.");
const broken = () => new BusinessError("O arquivo está corrompido ou não é do tipo que o nome diz. Abra e salve de novo, ou mande em PDF.");

/** Planilha, XML e texto costumam trazer CPF, e-mail e telefone que não mudam a resposta. */
function textContent(raw: string): QuestionContent {
  const text = storable(raw).trim();
  if (!text) throw new BusinessError("O arquivo não tem texto para ler.");
  if (text.length > ASSISTANT_FILE_MAX_TEXT) throw tooMuch();
  return { kind: "texto", text: hidePersonalData(text) };
}

/** Uma linha da planilha, como num CSV: sem as células vazias do fim, e entre aspas a que tem ponto e vírgula ou quebra. */
function lineOf(row: readonly string[]): string {
  const last = row.findLastIndex((cell) => cell !== "");
  return row.slice(0, last + 1).map((cell) => (/[;\n]/.test(cell) ? `"${cell}"` : cell)).join(";");
}

function sheetText(sheets: readonly SheetText[]): string {
  // Ler só um pedaço daria uma conta errada, sem ninguém saber por quê.
  if (sheets.some((s) => s.cut)) throw tooMuch();
  // Antes de juntar: um texto comprido repetido em milhares de células ocupa pouco no arquivo e encheria a memória.
  let size = 0;
  for (const { rows } of sheets) for (const cell of rows.flat()) if ((size += cell.length) > ASSISTANT_FILE_MAX_TEXT) throw tooMuch();
  return sheets
    .map(({ title, rows }) => ({ title, lines: hidePersonalCells(rows).map(lineOf).filter(Boolean) }))
    .filter(({ lines }) => lines.length)
    .map(({ title, lines }) => (title ? [`Aba: ${title}`, ...lines] : lines).join("\n"))
    .join("\n\n");
}

export async function readQuestionFile(rawName: string, data: Buffer): Promise<{ file: AssistantFile; content: QuestionContent }> {
  const name = safeFileName(rawName);
  const problem = assistantFileProblem({ name, size: data.length });
  if (problem) throw new BusinessError(problem);
  return { file: { name, size: data.length, sha256: createHash("sha256").update(data).digest("hex") }, content: await contentOf(name, data) };
}

async function contentOf(name: string, data: Buffer): Promise<QuestionContent> {
  switch (assistantFileKind(name)) {
    case "pdf":
      if (!data.subarray(0, 1024).includes("%PDF-")) throw broken();
      return { kind: "pdf", base64: data.toString("base64") };
    case "imagem": {
      const mediaType = imageType(data);
      if (!mediaType) throw broken();
      return { kind: "imagem", mediaType, base64: data.toString("base64") };
    }
    case "planilha":
      // O .csv é texto puro; o byte zero diz que ele é outra coisa.
      if (/\.csv$/i.test(name) && data.includes(0)) throw broken();
      return textContent(sheetText(await sheetsOf(name, data)));
    default:
      if (data.includes(0)) throw broken();
      return textContent(decodeText(data));
  }
}
