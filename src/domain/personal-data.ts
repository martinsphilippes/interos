/**
 * Dado pessoal em texto livre: troca CPF, PIS, e-mail e telefone por "[CPF omitido]" e parecidos antes de o texto sair
 * daqui. Reconhece pelo formato, pela palavra que vem antes ("Fone: ", "<nisTrab>") e, na planilha, pelo título da coluna.
 * Nome de gente não tem formato: não é trocado, e quem usa isto precisa dizer isso a quem escreve. Puro.
 *
 * O texto pode vir de um arquivo feito para travar o servidor: cada expressão olha um pedaço de tamanho fixo em volta do
 * número, ou só começa no início da palavra.
 */
import { isValidCpf } from "./documents";

/** Traço, com os que o Word troca sozinho. */
const DASH = "[\\u2010-\\u2015-]";
/** O que separa os algarismos: espaço (também o que não quebra), ponto ou traço. */
const SEP = "[ .\\u00A0\\u2010-\\u2015-]";
/** Não é o meio de outro número: conta contábil, chave de nota, processo. */
const START = "(?<!\\d)(?<!\\d[./-])";
/** Nem o começo de um: valor com centavos, bloco de código de barras. */
const END = "(?!\\d|[.,/-]\\d{1,2}(?!\\d))";
/** "2023-2024" é período, não telefone. */
const NOT_YEARS = `(?!(?:19|20)\\d\\d${SEP}?(?:19|20)\\d\\d(?!\\d))`;
const COUNTRY = `(?:\\+?55${SEP}?)?`;
/** "3333-4444 / 99999-8888": o segundo telefone vem sem o DDD. */
const MORE_PHONES = `(?: ?/ ?(?:9${SEP}?)?\\d{4}${DASH}\\d{4})*`;

/** Números que só se reconhecem com o rótulo antes ou o título da coluna acima. */
const LOOSE_CPF = "\\d{8,11}(?!\\d)";
const LOOSE_PIS = `\\d{3}${SEP}?\\d{5}${SEP}?\\d{2}${SEP}?\\d(?!\\d)`;
const LOOSE_PHONE = `${COUNTRY}(?:\\(?0?[1-9][1-9]\\)?${SEP}{0,3}(?:9${SEP}?)?[2-9]\\d{3}${SEP}?\\d{4}|9${SEP}?\\d{4}${SEP}?\\d{4})${END}`;

const CPF_WORD = "cpf\\w{0,12}";
const PIS_WORD = "(?<!\\p{L})(?:pis|pasep|nis|nit)\\w{0,12}";
const PHONE_WORD = "(?:(?:fone|celular|whats|contato)\\w{0,12}|(?<!\\p{L})(?:tel|cel|zap|wpp)(?!\\p{L}))";
/**
 * Logo depois do rótulo, ou com até duas palavras no meio: "CPF nº ", "Fone residencial: ", "WhatsApp da loja ". Outro
 * rótulo no meio é o que vale: "</cpfTrab><nisTrab>".
 */
const after = (word: string) => `(?<!\\d)(?=[\\d(+])(?<=${word}(?:[^\\p{L}\\p{N}]{1,3}(?!omitido|cpf|pis|pasep|nis|nit)\\p{L}{1,12}){0,2}[^\\p{L}\\p{N}]{0,5})`;

const rule = (...parts: string[]) => new RegExp(parts.join(""), "giu");
/** Planilha e sistema antigo guardam o CPF como número, sem os zeros da frente. */
const isCpfNumber = (digits: string) => isValidCpf(digits.padStart(11, "0"));
const isCpfColumn = (digits: string) => digits.length === 11 || isCpfNumber(digits);

/** Na ordem: o que tem formato próprio primeiro, o número solto depois. */
const RULES: readonly { label: string; pattern: RegExp; accept?: (match: string) => boolean }[] = [
  { label: "e-mail", pattern: rule("(?<![\\p{L}\\p{N}._%+'-])[\\p{L}\\p{N}._%+'-]+@[\\p{L}\\p{N}_-]+(?:\\.[\\p{L}\\p{N}_-]+)+") },
  // "529.982.247-25", mesmo com o dígito errado, e o CAEPF, que é o CPF com um complemento.
  { label: "CPF", pattern: rule(START, `\\d{3}\\.\\d{3}\\.\\d{3}(?:/\\d{3})?${DASH}\\d{2}(?!\\d)`) },
  { label: "CPF", pattern: rule(START, "\\d{3}[ .\\u00A0]?\\d{3}[ .\\u00A0]?\\d{3}[ ./\\u00A0\\u2010-\\u2015-]{0,3}\\d{2}", END), accept: isValidCpf },
  { label: "CPF", pattern: rule(after(CPF_WORD), LOOSE_CPF), accept: isCpfColumn },
  { label: "PIS", pattern: rule(START, `\\d{3}\\.\\d{5}\\.\\d{2}${DASH}\\d(?!\\d)`) },
  { label: "PIS", pattern: rule(after(PIS_WORD), LOOSE_PIS) },
  // "(81) 3333-4444", "(081) 9 9999 8888".
  { label: "telefone", pattern: rule("(?<!\\d)", COUNTRY, `\\(0?\\d{2}\\)${SEP}{0,3}(?:9${SEP}?)?\\d{4}${SEP}?\\d{4}${MORE_PHONES}(?!\\d)`) },
  // "81 3333-4444", "081 - 99999-8888".
  { label: "telefone", pattern: rule(START, COUNTRY, `0?[1-9]\\d${SEP}{1,3}(?:9${SEP}?)?${NOT_YEARS}\\d{4}${DASH}\\d{4}${MORE_PHONES}(?!\\d)`) },
  // Celular com DDD, com qualquer separador ou nenhum: "81999998888", "81 99999 8888".
  { label: "telefone", pattern: rule(START, COUNTRY, `0?[1-9][1-9](?:${SEP}| - )?9${SEP}?\\d{4}${SEP}?\\d{4}`, END) },
  // Celular sem DDD: "99999-8888".
  { label: "telefone", pattern: rule(START, `9${SEP}?${NOT_YEARS}\\d{4}${DASH}\\d{4}(?!\\d)`) },
  { label: "telefone", pattern: rule(after(PHONE_WORD), LOOSE_PHONE) },
  // Fixo sem DDD. Oito algarismos juntos ficam: podem ser o NCM do celular.
  { label: "telefone", pattern: rule(after(PHONE_WORD), NOT_YEARS, `[2-5]\\d{3}${SEP}\\d{4}`, END) },
];

const omit = (text: string, { label, pattern, accept }: (typeof RULES)[number]) =>
  text.replace(pattern, (match) => (accept && !accept(match) ? match : `[${label} omitido]`));

export const hidePersonalData = (text: string): string => RULES.reduce(omit, text);

/** Pelo título da coluna, o que o número solto é. */
const COLUMNS: readonly (typeof RULES[number] & { title: RegExp })[] = [
  { label: "CPF", title: new RegExp(CPF_WORD, "iu"), pattern: rule("(?<!\\d)", LOOSE_CPF), accept: isCpfColumn },
  { label: "CPF", title: /(?<!\p{L})documento(?!\p{L})/iu, pattern: rule("(?<!\\d)", LOOSE_CPF), accept: isCpfNumber },
  { label: "PIS", title: new RegExp(PIS_WORD, "iu"), pattern: rule("(?<!\\d)", LOOSE_PIS) },
  { label: "telefone", title: new RegExp(PHONE_WORD, "iu"), pattern: rule("(?<!\\d)", `(?:${LOOSE_PHONE}|[2-9]\\d{3}${SEP}?\\d{4}${END})`) },
];
/** Título é curto e quase sem número; o resto é conteúdo. */
const columnOf = (cell: string) => (cell.length <= 60 && cell.replace(/\D/g, "").length < 6 ? COLUMNS.find((c) => c.title.test(cell)) : undefined);

/**
 * Tira da planilha o que só o título da coluna diz o que é: o CPF que perdeu o zero da frente, o PIS e o telefone
 * guardados como número. Vale o último título acima, na mesma coluna. O que tem formato próprio fica para
 * `hidePersonalData`, no texto já montado.
 */
export function hidePersonalCells(rows: readonly (readonly string[])[]): string[][] {
  const columns: (typeof COLUMNS)[number][] = [];
  return rows.map((row) =>
    row.map((cell, c) => {
      const title = columnOf(cell);
      if (title) columns[c] = title;
      return title || !columns[c] ? cell : omit(cell, columns[c]);
    }),
  );
}
