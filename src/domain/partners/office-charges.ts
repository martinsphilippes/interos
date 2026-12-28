/**
 * Portal do Contador — cobrança do que o cliente deve ao escritório (seção 8.6): o Pix do escritório, a página de
 * pagamento que vai no link e a mensagem do WhatsApp. O dinheiro vai direto do cliente para a chave do escritório: não
 * passa pela Intercert, e quem confirma o recebimento é o escritório. Puro.
 */
import { formatCurrency } from "@/lib/format";
import { PIX_KEY_TYPES, PIX_KEY_TYPE_LABELS, type PixKeyType } from "../banking";
import { emailIdentity, nationalNumber } from "../phone";
import type { BaseEntity } from "../types";
import { addDays } from "./bank-calendar";
import { formatAnyDocument, normalizeDocument } from "./office-clients";
import { entryTitle, isLate, isTold, sumAmounts, type FinanceEntry, type OfficePix } from "./office-finance";
import { brDate } from "./office-tasks";
import { crc16 } from "./pay-code";

// ---------------------------------------------------------------------------
// Chave Pix
// ---------------------------------------------------------------------------

/** Celular com um DDD que existe: um CPF digitado no lugar quase nunca passa. */
const MOBILE = /^(1[1-9]|2[12478]|3[1-578]|4[1-9]|5[1345]|6[1-9]|7[134579]|8[1-9]|9[1-9])9\d{8}$/;

/** A chave como o Pix a registra; null = não é uma chave desse tipo. */
export function normalizePixKey(kind: PixKeyType, raw: string): string | null {
  const text = raw.trim();
  switch (kind) {
    case "cnpj":
    case "cpf": {
      const document = normalizeDocument(text);
      return document?.length === (kind === "cnpj" ? 14 : 11) ? document : null;
    }
    case "email": {
      const email = emailIdentity(text);
      return email && email.length <= 77 ? email : null;
    }
    case "telefone": {
      const number = nationalNumber(text);
      return MOBILE.test(number) ? `+55${number}` : null;
    }
    case "aleatoria": {
      const key = text.toLowerCase();
      return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(key) ? key : null;
    }
  }
}

/** O que o texto digitado pode ser. Um número de 11 dígitos às vezes serve como CPF e como celular: aí a pessoa escolhe. */
export const pixKeyOptions = (raw: string): Pick<OfficePix, "kind" | "key">[] =>
  PIX_KEY_TYPES.flatMap((kind) => {
    const key = normalizePixKey(kind, raw);
    return key ? [{ kind, key }] : [];
  });

/** A chave como se lê. */
export function pixKeyText({ kind, key }: Pick<OfficePix, "kind" | "key">): string {
  if (kind === "cnpj" || kind === "cpf") return formatAnyDocument(key);
  return kind === "telefone" ? key.replace(/^\+55(\d{2})(\d{5})(\d{4})$/, "($1) $2-$3") : key;
}

export const MAX_PIX_NAME = 25;
export const MAX_PIX_CITY = 15;
/** O código do Pix só leva letras sem acento, números e pouca pontuação. */
const ascii = (text: string, max: number): string =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9 .,/-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
export const pixName = (name: string): string => ascii(name, MAX_PIX_NAME);
export const pixCity = (city: string): string => ascii(city, MAX_PIX_CITY);

export type PixInput = Pick<OfficePix, "kind" | "key" | "name" | "city">;
export function pixProblem(p: PixInput): string | null {
  if (!normalizePixKey(p.kind, p.key)) return p.kind === "telefone" ? "Informe o celular com DDD." : `Confira a chave: não é ${p.kind === "aleatoria" ? "uma chave aleatória válida" : `um ${PIX_KEY_TYPE_LABELS[p.kind]} válido`}.`;
  if (pixName(p.name).length < 2) return "Informe o nome de quem recebe.";
  return pixCity(p.city).length < 2 ? "Informe a cidade." : null;
}

const field = (id: string, value: string) => `${id}${String(value.length).padStart(2, "0")}${value}`;
/** Tamanho máximo do bloco da chave, com o texto que o cliente lê ao pagar. */
const ACCOUNT_MAX = 99;

export interface PixCharge {
  amount: number;
  /** O cliente lê no aplicativo do banco. */
  text?: string;
  /** Identificador que aparece para o escritório no recebimento. */
  tag?: string;
}
/** Pix copia e cola (BR Code estático do Banco Central) para a chave do escritório. */
export function pixCode(pix: Pick<OfficePix, "key" | "name" | "city">, { amount, text = "", tag = "" }: PixCharge): string {
  const account = field("00", "br.gov.bcb.pix") + field("01", pix.key);
  const room = ACCOUNT_MAX - account.length - 4;
  const info = room > 4 ? ascii(text, Math.min(room, 60)) : "";
  const body = [
    field("00", "01"),
    field("26", account + (info ? field("02", info) : "")),
    field("52", "0000"),
    field("53", "986"),
    field("54", amount.toFixed(2)),
    field("58", "BR"),
    field("59", pixName(pix.name)),
    field("60", pixCity(pix.city)),
    field("62", field("05", ascii(tag, 100).replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 25) || "***")),
    "6304",
  ].join("");
  return body + crc16(body);
}

// ---------------------------------------------------------------------------
// O que o cliente vê
// ---------------------------------------------------------------------------

/** O que ainda não venceu só aparece para o cliente quando falta no máximo isto. */
export const CHARGE_AHEAD_DAYS = 35;

type Owed = Pick<FinanceEntry, "id" | "kind" | "open" | "status" | "clientId" | "description" | "installment" | "competence" | "category" | "amount" | "dueDate" | "told">;

/** O que o cliente tem a pagar agora: o atrasado e o que vence logo, do mais antigo ao mais novo. */
export const chargeItems = <T extends Owed>(entries: readonly T[], clientId: string, today: string): T[] =>
  entries.filter((e) => e.kind === "receber" && e.open && e.clientId === clientId && e.dueDate <= addDays(today, CHARGE_AHEAD_DAYS)).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id));

const tagOf = (e: Pick<Owed, "category" | "competence" | "dueDate">) => {
  const when = e.competence ?? e.dueDate.slice(0, 7);
  return `${e.category === "honorarios" ? "HON" : "COB"}${when.length === 7 ? `${when.slice(5)}${when.slice(0, 4)}` : when}`;
};

export interface ChargeLine {
  id: string;
  title: string;
  amount: number;
  dueDate: string;
  late: boolean;
  /** Pix copia e cola; ausente = o escritório não cadastrou a chave ou o cliente já avisou que pagou. */
  pix?: string;
  /** O cliente avisou que pagou ("avisado"), ou o escritório conferiu e não achou ("negado"). */
  told?: "avisado" | "negado";
}
export interface ChargeView {
  lines: ChargeLine[];
  /** O que falta pagar, sem o que o cliente avisou que pagou: quem paga o total não paga de novo o que está em conferência. */
  total: number;
  /** Pix do total, quando há mais de uma conta a pagar. */
  pix?: string;
}
/** As contas do cliente com o Pix de cada uma e o do total. */
export function chargeView(items: readonly Owed[], clientName: string, pix: OfficePix | undefined, today: string): ChargeView {
  const due = items.filter((e) => !isTold(e));
  const total = sumAmounts(due.map((e) => e.amount));
  return {
    lines: items.map((e) => ({
      id: e.id,
      title: entryTitle(e),
      amount: e.amount,
      dueDate: e.dueDate,
      late: isLate(e, today),
      pix: pix && !isTold(e) ? pixCode(pix, { amount: e.amount, text: entryTitle(e), tag: `${tagOf(e)}${clientName}` }) : undefined,
      told: isTold(e) ? "avisado" : e.told ? "negado" : undefined,
    })),
    total,
    pix: pix && due.length > 1 ? pixCode(pix, { amount: total, text: `${due.length} contas em aberto`, tag: `TOTAL${clientName}` }) : undefined,
  };
}

// ---------------------------------------------------------------------------
// Link e mensagem
// ---------------------------------------------------------------------------

/** Link de pagamento mandado ao cliente. Id = hash do token; o token só existe na mensagem. */
export interface ChargeLink extends BaseEntity {
  officeId: string;
  clientId: string;
  /** Último dia em que abre. */
  expiresOn: string;
  createdByName: string;
}
/** Mostra sempre a situação do dia, e por isso pode durar: quem abre a mensagem um mês depois vê o que falta. */
export const CHARGE_LINK_DAYS = 60;
export const chargePath = (token: string): string => `/cobranca/${token}`;

const MESSAGE_LINES = 6;
const lineText = (e: Pick<Owed, "description" | "installment" | "amount" | "dueDate">, today: string) =>
  `${entryTitle(e)}: ${formatCurrency(e.amount)}, ${e.dueDate === today ? "vence hoje" : `${e.dueDate < today ? "venceu" : "vence"} em ${brDate(e.dueDate)}`}`;

export interface ChargeMessageInput {
  officeName: string;
  contactName?: string;
  items: readonly Owed[];
  /** Ausente = sem chave Pix cadastrada. */
  url?: string;
  today: string;
}
/** Mensagem pronta do WhatsApp: o que venceu e, à parte, o que ainda vai vencer. */
export function chargeMessage({ officeName, contactName, items, url, today }: ChargeMessageInput): string {
  const first = contactName?.trim().split(/\s+/)[0];
  const late = items.filter((e) => isLate(e, today));
  const next = items.filter((e) => !isLate(e, today));
  const block = (title: string, list: readonly Owed[]) => {
    const rest = list.length - MESSAGE_LINES;
    return list.length ? ["", title, ...list.slice(0, MESSAGE_LINES).map((e) => `• ${lineText(e, today)}`), ...(rest > 0 ? [`• e mais ${rest}`] : [])] : [];
  };
  return [
    `Olá${first ? `, ${first}` : ""}! Aqui é do escritório ${officeName}.`,
    ...block(late.length > 1 ? "Ainda não identificamos estes pagamentos:" : "Ainda não identificamos este pagamento:", late),
    ...block(late.length ? "Ainda vai vencer:" : next.length > 1 ? "Estas são as próximas contas:" : "Esta é a próxima conta:", next),
    ...(items.length > 1 ? [...(late.length && next.length ? [""] : []), `Total: ${formatCurrency(sumAmounts(items.map((e) => e.amount)))}`] : []),
    ...(url ? ["", "Para pagar com Pix:", url] : []),
    ...(late.length ? ["", "Se já pagou, mande o comprovante por aqui, por favor."] : []),
  ].join("\n");
}
