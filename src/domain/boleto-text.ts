/**
 * A mensagem do boleto pelo WhatsApp do aparelho, no texto que a empresa escreveu («Editar a mensagem», na tela «Enviar
 * boletos»). Puro: sem servidor. A prévia da tela e o envio usam a mesma função.
 *
 * Os dados entram no texto como {chave}. O que a cobrança não tem some sem deixar sobra: sai a linha do dado, com o
 * rótulo de cima ("Pix copia e cola:"). Do nome do contato sai só o nome: "Olá, {contato}!" vira "Olá!".
 */
import { formatCurrency, formatDate } from "@/lib/format";
import { boletoPayerName, boletoSubject, deviceSendLinks, SAMPLE_BILLING, SAMPLE_CLIENT, type Beneficiary, type SendBilling } from "./boleto-send";
import type { Client } from "./types";

/** Os dados que cabem no texto (mesmas chaves da régua de cobrança), com o nome do botão que põe cada um. */
export const BOLETO_TEXT_FIELDS = {
  contato: "Primeiro nome",
  cliente: "Nome do cliente",
  parcela: "Mensalidade e mês",
  valor: "Valor",
  vencimento: "Vencimento",
  linhaDigitavel: "Código do boleto",
  pix: "Pix",
  linkBoleto: "Link do PDF",
  linkPortal: "Link do portal",
  beneficiario: "Quem recebe",
} as const;
export type BoletoTextField = keyof typeof BOLETO_TEXT_FIELDS;
export type BoletoTextValues = Record<BoletoTextField, string>;

const isField = (key: string): key is BoletoTextField => Object.hasOwn(BOLETO_TEXT_FIELDS, key);
/** Sem um destes, o cliente recebe a mensagem e não tem como pagar. */
const WAYS_TO_PAY = ["linhaDigitavel", "pix", "linkBoleto", "linkPortal"] as const satisfies readonly BoletoTextField[];
const hasField = (text: string, field: BoletoTextField) => text.includes(`{${field}}`);

/** O texto de quem nunca editou. Tudo para pagar numa mensagem só, com cada código sozinho na linha dele. */
export const DEFAULT_BOLETO_TEXT = `Olá! Aqui é a Intercert.

O boleto da {parcela} de {cliente} já está disponível.

Valor: {valor}
Vencimento: {vencimento}

Boleto em PDF: {linkBoleto}

Código do boleto:
{linhaDigitavel}

Pix copia e cola:
{pix}

Para copiar com um toque, abra o portal do cliente: {linkPortal}

Confira antes de pagar: o beneficiário é {beneficiario}.

Dúvidas? Responda esta mensagem.`;

// ---------------------------------------------------------------------------
// Dados
// ---------------------------------------------------------------------------

/** O que aparece no lugar do nome em cadastros vindos de planilha: ninguém é chamado por isso. */
const NOT_A_NAME = /^(?:s[oó]|sem|n[aã]o|d[aeo]s?|copy|whats?t?s?(?:app)?|zap|tel(?:efone)?|fone|cel(?:ular)?|fixo|contato|cliente|empresa|loja|setor|caixa|financeir[oa]|fiscal|contador[ae]?|contabilidade|escrit[oó]rio|ger[eê]n(?:te|cia)|respons[aá]vel|comercial|compras|vendas|atendimento|recep[cç][aã]o)$/i;
const TITLES = new Map([["sr", "Sr."], ["sra", "Sra."], ["srta", "Srta."], ["dr", "Dr."], ["dra", "Dra."], ["dona", "Dona"], ["seu", "Seu"]]);

/** "JOÃO" → "João"; o que já mistura maiúsculas e minúsculas fica como foi digitado. */
const properCase = (word: string) => (word !== word.toUpperCase() && word !== word.toLowerCase() ? word : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase());

/** Como chamar o contato: o primeiro nome, com o tratamento quando há ("Sr. Carlos"); "" quando não parece nome de gente. */
export function greetingName(contactName: string | undefined): string {
  const words = (contactName ?? "").split(/[^\p{L}\d'’]+/u).filter(Boolean);
  const title = TITLES.get(words[0]?.toLowerCase() ?? "");
  const name = words[title ? 1 : 0] ?? "";
  if (!/^\p{L}[\p{L}'’]+$/u.test(name) || NOT_A_NAME.test(name)) return "";
  return title ? `${title} ${properCase(name)}` : properCase(name);
}

/** Os links que vão na mensagem: o PDF do boleto e o portal do cliente, onde cada código tem o botão de copiar. */
export interface BoletoLinks {
  pdf: string;
  portal: string;
}

export interface BoletoTextInput {
  billing: SendBilling;
  client: Pick<Client, "legalName" | "tradeName">;
  /** Nome do contato que recebe; sem contato, a mensagem vai para o número do cadastro do cliente. */
  contactName?: string;
  beneficiary: Beneficiary;
  links: BoletoLinks | null;
}

export function boletoTextValues({ billing, client, contactName, beneficiary, links }: BoletoTextInput): BoletoTextValues {
  return {
    contato: greetingName(contactName),
    cliente: boletoPayerName(client),
    parcela: boletoSubject(billing),
    valor: formatCurrency(billing.amount),
    vencimento: formatDate(billing.dueDate),
    linhaDigitavel: billing.boleto?.linhaDigitavel?.trim() ?? "",
    pix: billing.pix?.copiaECola?.trim() ?? "",
    linkBoleto: links?.pdf ?? "",
    linkPortal: links?.portal ?? "",
    beneficiario: `${beneficiary.name}, CNPJ ${beneficiary.document}`,
  };
}

/** Dados inventados da prévia e do «Fazer um teste»: nenhum cliente de verdade, e os links só existem no envio. */
export function sampleBoletoValues(beneficiary: Beneficiary): BoletoTextValues {
  return boletoTextValues({ billing: SAMPLE_BILLING, client: SAMPLE_CLIENT, contactName: "Maria", beneficiary, links: { pdf: "[link do PDF]", portal: "[link do portal]" } });
}

// ---------------------------------------------------------------------------
// Texto pronto
// ---------------------------------------------------------------------------

const isBlank = (line: string) => line.trim() === "";

/** A linha do dado que falta sai; a do nome do contato fica sem o nome. */
function lineStays(line: string, values: BoletoTextValues): boolean {
  const data = Array.from(line.matchAll(/\{(\w+)\}/g), (m) => m[1]).filter((key): key is BoletoTextField => isField(key) && key !== "contato");
  return data.length === 0 || data.some((key) => values[key]);
}

/**
 * Preenche a linha. O dado que falta sai com a vírgula, o espaço e os sinais de negrito que o cercam; no começo da frase
 * ("{contato}, seu boleto chegou"), sai também a pontuação dele, e a palavra seguinte ganha maiúscula.
 */
function fillLine(line: string, values: BoletoTextValues): string {
  return line
    .replace(/(,?[ \t]*)([*_~]?)\{(\w+)\}\2([,;:.!?-]*[ \t]*\p{L}?)/gu, (all, lead: string, mark: string, key: string, tail: string, at: number) => {
      if (!isField(key)) return all;
      if (values[key]) return `${lead}${mark}${values[key]}${mark}${tail}`;
      const startsSentence = /(^|[.!?])[^\p{L}\d]*$/u.test(line.slice(0, at));
      return startsSentence ? `${at === 0 ? "" : lead}${tail.replace(/^[^\p{L}]+/u, "").toUpperCase()}` : tail;
    })
    .trimEnd();
}

/** Linhas do texto que ficam para uma cobrança: sem as dos dados que ela não tem nem o rótulo que as apresentava. */
function linesThatStay(lines: string[], values: BoletoTextValues): boolean[] {
  const stays = lines.map((line) => lineStays(line, values));
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].trimEnd().endsWith(":")) continue;
    let next = i + 1;
    while (next < lines.length && isBlank(lines[next])) next += 1;
    if (next === lines.length || stays[next]) continue;
    // O que o rótulo apresentava saiu: ele só fica se logo abaixo ainda houver outro dado dele.
    while (next < lines.length && !stays[next]) next += 1;
    if (!/^[^\p{L}{]*\{/u.test(lines[next] ?? "")) stays[i] = false;
  }
  return stays;
}

/** O texto com os dados de uma cobrança. */
export function boletoText(template: string, values: BoletoTextValues): string {
  const lines = template.split("\n");
  const stays = linesThatStay(lines, values);
  const out: string[] = [];
  let cut = false;
  for (const [i, line] of lines.entries()) {
    if (!stays[i]) {
      cut = true;
    } else if (!isBlank(line)) {
      cut = false;
      out.push(fillLine(line, values));
    } else if (!cut || !isBlank(out.at(-1) ?? "")) {
      // Onde saiu um pedaço, sobra uma linha em branco só.
      out.push("");
    }
  }
  const text = out.join("\n").trim();
  // O texto só leva o Pix e a cobrança não tem Pix, por exemplo: o código do boleto entra no fim.
  const asked = WAYS_TO_PAY.some((field) => hasField(template, field));
  const payable = WAYS_TO_PAY.some((field) => values[field] && text.includes(values[field]));
  if (payable || !asked || !values.linhaDigitavel) return text;
  return [text, `Código do boleto:\n${values.linhaDigitavel}`].filter(Boolean).join("\n\n");
}

// ---------------------------------------------------------------------------
// Conferência de quem edita
// ---------------------------------------------------------------------------

export const normalizeBoletoText = (text: string): string => text.replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").trim();

/**
 * Tamanho do endereço que abre o aplicativo no Windows: o navegador ignora em silêncio o que passa de cerca de 2 mil
 * caracteres (espaço conta 3 e letra com acento conta 6).
 */
export const APP_ADDRESS_LIMIT = 2_000;

/** Os dados mais compridos que uma cobrança pode ter: com eles a mensagem ainda precisa caber. */
export const LONGEST_BOLETO_VALUES: BoletoTextValues = {
  contato: "Sra. Hermenegilda",
  cliente: "COMERCIO DE PRODUTOS ALIMENTICIOS DISTRIBUIDORA E ASSISTENCIA TECNICA".padEnd(120, " DE REFRIGERAÇÃO"),
  parcela: "mensalidade de fevereiro/2027",
  valor: formatCurrency(12_345.67),
  vencimento: "05/01/2027",
  linhaDigitavel: "03399.02694 41400.000026 28346.101018 8 98510000008848",
  pix: "00020101021226".padEnd(246, "qrpix.banco.com.br/qr v2"),
  linkBoleto: `https://interos.com.br/portal/${"x".repeat(43)}/boleto/63630000001`,
  linkPortal: `https://interos.com.br/portal/${"x".repeat(43)}`,
  beneficiario: "EMPRESA QUE RECEBE COM NOME COMPRIDO LTDA, CNPJ 11.222.333/0001-81",
};

/**
 * Quanto o endereço da conversa ainda pode crescer com estes dados. Os links contam pelo tamanho dos de verdade: na
 * prévia, eles aparecem mascarados.
 */
export function addressRoom(text: string, values: BoletoTextValues): number {
  const real = { ...values, linkBoleto: values.linkBoleto && LONGEST_BOLETO_VALUES.linkBoleto, linkPortal: values.linkPortal && LONGEST_BOLETO_VALUES.linkPortal };
  return APP_ADDRESS_LIMIT - deviceSendLinks("5588999999999", boletoText(text, real)).app.length;
}

/** Dado que não existe ou chave solta no texto; null = nada errado. */
export function boletoFieldProblem(text: string): string | null {
  const unknown = Array.from(text.matchAll(/\{([^{}\n]*)\}/g), (m) => m[1]).find((key) => !isField(key));
  if (unknown !== undefined) return `{${unknown}} não é um dado do boleto. Apague e toque no botão do dado que você quer.`;
  if (/[{}]/.test(text.replace(/\{\w+\}/g, ""))) return "Sobrou uma chave { ou } no texto. Apague e toque no botão do dado de novo.";
  return null;
}

/** O que impede de salvar o texto, escrito para quem edita; null = pode. */
export function boletoTextProblem(input: string): string | null {
  const text = normalizeBoletoText(input);
  if (!text) return "Escreva a mensagem.";
  const field = boletoFieldProblem(text);
  if (field) return field;
  if (!WAYS_TO_PAY.some((field) => hasField(text, field))) return "Falta como pagar: ponha o código do boleto, o Pix, o link do PDF ou o link do portal.";
  const over = -addressRoom(text, LONGEST_BOLETO_VALUES);
  if (over > 0) return `Ficou grande demais para abrir no WhatsApp do computador: tire umas ${Math.ceil(over / 13) * 10} letras.`;
  return null;
}

/** O que vale conferir antes de salvar; nada aqui impede. */
export function boletoTextNotes(text: string): string[] {
  const notes: string[] = [];
  const missing = [!hasField(text, "valor") && "o valor", !hasField(text, "vencimento") && "o vencimento"].filter(Boolean);
  if (missing.length > 0) notes.push(`O texto não diz ${missing.join(" nem ")}.`);
  if (!hasField(text, "beneficiario")) notes.push("O texto não diz quem recebe. No banco aparece a razão social, e o cliente pode estranhar.");
  if (hasField(text, "contato")) notes.push("O primeiro nome sai como está no cadastro do contato, inclusive apelido. Sem nome no cadastro, a mensagem vai sem ele.");
  return notes;
}
