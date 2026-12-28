/**
 * Código para pagar uma guia: linha digitável (boleto de banco ou guia de arrecadação, como DAS e DARF) ou Pix copia e
 * cola. Confere os dígitos verificadores: código errado no app do cliente é imposto pago errado. Puro.
 *
 * Padrões: FEBRABAN (boleto de 47 números, arrecadação de 48) e BR Code do Banco Central (Pix, com CRC-16 no fim).
 */
import { addDays, daysBetween, isDayKey } from "./bank-calendar";

export type PayCodeKind = "boleto" | "arrecadacao" | "pix";
export interface PayCode {
  kind: PayCodeKind;
  /** Como vai para o aplicativo do banco: só números, ou o texto do Pix. */
  code: string;
  amount?: number;
  /** Só o boleto de banco traz. */
  dueDate?: string;
}

const digitsOf = (v: string) => v.replace(/\D/g, "");

/** Módulo 10: pesos 2 e 1 da direita para a esquerda, somando os algarismos de cada produto. */
function mod10(digits: string): number {
  let sum = 0;
  for (let i = digits.length - 1, weight = 2; i >= 0; i--, weight = 3 - weight) {
    const n = Number(digits[i]) * weight;
    sum += n > 9 ? n - 9 : n;
  }
  return (10 - (sum % 10)) % 10;
}

/** Resto do módulo 11: pesos de 2 a 9 da direita para a esquerda. */
function rest11(digits: string): number {
  let sum = 0;
  for (let i = digits.length - 1, weight = 2; i >= 0; i--, weight = weight === 9 ? 2 : weight + 1) sum += Number(digits[i]) * weight;
  return sum % 11;
}

/** O fator de vencimento conta dias desde 07/10/1997 e recomeçou em 22/02/2025: vale a data mais próxima de hoje. */
function dueOf(factor: number, today: string): string | undefined {
  if (factor < 1000) return undefined;
  const first = addDays("1997-10-07", factor);
  const next = addDays(first, 9000);
  return Math.abs(daysBetween(today, next)) < Math.abs(daysBetween(today, first)) ? next : first;
}

function boleto(line: string, today: string): PayCode | null {
  const fields = [line.slice(0, 10), line.slice(10, 21), line.slice(21, 32)];
  if (line[0] === "8" || fields.some((f) => mod10(f.slice(0, -1)) !== Number(f.slice(-1)))) return null;
  const rest = `${line.slice(0, 4)}${line.slice(33)}${line.slice(4, 9)}${line.slice(10, 20)}${line.slice(21, 31)}`;
  const check = 11 - rest11(rest);
  if ((check > 9 ? 1 : check) !== Number(line[32])) return null;
  const cents = Number(line.slice(37));
  return { kind: "boleto", code: line, amount: cents ? cents / 100 : undefined, dueDate: dueOf(Number(line.slice(33, 37)), today) };
}

function arrecadacao(line: string): PayCode | null {
  if (line[0] !== "8") return null;
  const modulo = line[2] === "6" || line[2] === "7" ? mod10 : line[2] === "8" || line[2] === "9" ? (d: string) => (rest11(d) < 2 ? 0 : 11 - rest11(d)) : null;
  if (!modulo) return null;
  const blocks = [0, 12, 24, 36].map((i) => line.slice(i, i + 12));
  if (blocks.some((b) => modulo(b.slice(0, 11)) !== Number(b[11]))) return null;
  const bars = blocks.map((b) => b.slice(0, 11)).join("");
  if (modulo(`${bars.slice(0, 3)}${bars.slice(4)}`) !== Number(bars[3])) return null;
  // 6 e 8: valor em reais; 7 e 9: quantidade de moeda, que não serve para mostrar.
  const cents = line[2] === "6" || line[2] === "8" ? Number(bars.slice(4, 15)) : 0;
  return { kind: "arrecadacao", code: line, amount: cents ? cents / 100 : undefined };
}

/** CRC-16/CCITT-FALSE, o do BR Code. */
export function crc16(text: string): string {
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(text)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

function pix(text: string): PayCode | null {
  if (!text.startsWith("000201") || !/br\.gov\.bcb\.pix/i.test(text) || !/6304[0-9A-F]{4}$/i.test(text)) return null;
  if (crc16(text.slice(0, -4)) !== text.slice(-4).toUpperCase()) return null;
  let amount: number | undefined;
  for (let at = 0; at + 4 <= text.length; ) {
    const size = Number(text.slice(at + 2, at + 4));
    if (!Number.isInteger(size)) return null;
    if (text.slice(at, at + 2) === "54") amount = Number(text.slice(at + 4, at + 4 + size)) || undefined;
    at += 4 + size;
  }
  return { kind: "pix", code: text, amount };
}

/** Código colado ou digitado de qualquer jeito; null = não é um código de pagamento válido. */
export function parsePayCode(raw: string, today = "2026-01-01"): PayCode | null {
  const text = raw.trim();
  if (/^000201/.test(text)) return pix(text.replace(/[\r\n]+/g, ""));
  if (/[^\d\s.\-]/.test(text)) return null;
  const line = digitsOf(text);
  return line.length === 47 ? boleto(line, today) : line.length === 48 ? arrecadacao(line) : null;
}

export const PAY_CODE_LABELS: Record<PayCodeKind, string> = { boleto: "código de barras", arrecadacao: "código de barras", pix: "Pix copia e cola" };

// ---------------------------------------------------------------------------
// Ler a guia (texto extraído do PDF)
// ---------------------------------------------------------------------------

export interface GuideReading {
  dueDate?: string;
  amount?: number;
  payCode?: string;
}

/** Códigos de pagamento válidos que aparecem no texto, sem repetir. */
export function payCodesIn(text: string, today: string): PayCode[] {
  const found = new Map<string, PayCode>();
  const add = (c: PayCode | null) => c && found.set(c.code, c);
  // O Pix sai do PDF quebrado em linhas: junta e procura do começo fixo até um CRC que confira.
  const joined = text.replace(/[\r\n]+/g, "");
  for (const start of joined.matchAll(/000201/g)) {
    const piece = joined.slice(start.index, start.index + 600);
    for (const end of piece.matchAll(/6304[0-9A-F]{4}/gi)) add(pix(piece.slice(0, end.index + 8)));
  }
  for (const [run] of text.matchAll(/\d(?:[\s.\-]{0,3}\d){46,}/g)) {
    const digits = digitsOf(run);
    for (let i = 0; i + 47 <= digits.length; i++) {
      const line = arrecadacao(digits.slice(i, i + 48).padEnd(48, "x")) ?? boleto(digits.slice(i, i + 47), today);
      if (!line) continue;
      add(line);
      i += line.code.length - 1;
    }
  }
  return [...found.values()];
}

const DAY = /(\d{2})\/(\d{2})\/(\d{4})/;
const MONEY = /(\d{1,3}(?:\.\d{3})*,\d{2})(?!\d)/;
/** Rótulos do vencimento, do mais certo ao mais vago: "pagar até" é a data que vale na guia emitida com atraso. */
const DUE_LABELS = [/pagar (?:este documento )?at[eé]/i, /data (?:limite )?(?:para|de) pagamento/i, /v[aá]lid[ao] (?:para pagamento )?at[eé]/i, /(?:data de )?vencimento/i];
const AMOUNT_LABELS = [/valor total(?: do documento)?/i, /valor (?:do documento|a pagar|a recolher|cobrado)/i, /total (?:a recolher|a pagar|da guia)/i];

/** Primeiro valor depois do rótulo, por perto: o PDF separa rótulo e valor de muitos jeitos. */
function near(text: string, labels: readonly RegExp[], shape: RegExp): RegExpExecArray | null {
  for (const label of labels) {
    for (const m of text.matchAll(new RegExp(label.source, "gi"))) {
      const hit = shape.exec(text.slice(m.index + m[0].length, m.index + m[0].length + 120));
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * Vencimento, valor e código para pagar de uma guia. Sem um código de pagamento válido não é guia (é relatório, recibo
 * ou nota): devolve null. Com mais de uma guia no mesmo PDF (parcelas), devolve vazio: não dá para saber qual é. O que a
 * tela mostra é uma sugestão, conferida por alguém antes de ir para o app.
 */
export function readGuide(text: string, today: string): GuideReading | null {
  const codes = payCodesIn(text, today);
  if (!codes.length) return null;
  const lines = codes.filter((c) => c.kind !== "pix");
  if (lines.length > 1 || codes.length - lines.length > 1) return {};
  const chosen = codes.find((c) => c.kind === "pix") ?? lines[0];
  const day = DAY.exec(near(text, DUE_LABELS, DAY)?.[0] ?? "");
  const labelled = day ? `${day[3]}-${day[2]}-${day[1]}` : undefined;
  const dueDate = lines[0]?.dueDate ?? (labelled && isDayKey(labelled) && Math.abs(daysBetween(today, labelled)) < 400 ? labelled : undefined);
  const money = near(text, AMOUNT_LABELS, MONEY)?.[1];
  const amount = lines[0]?.amount ?? chosen.amount ?? (money ? Number(money.replace(/\./g, "").replace(",", ".")) : undefined);
  return { dueDate, amount, payCode: chosen.code };
}
