/**
 * AppInter (seção 8.5): o resumo do dia de cada pessoa do cliente. Tudo o que pede atenção numa mensagem só, em dia útil:
 * quem recebe um aviso por documento desliga os avisos. Puro.
 */
import { dateKey, formatCurrency } from "@/lib/format";
import { addBusinessDays, addDays } from "./bank-calendar";
import { payDueText, seesFile, seesFolder, type AppPerson } from "./client-app";
import { askDueText, askName, askReminderDue, payReminderDue, type AppAsk } from "./client-app-asks";
import type { DriveFile } from "./office-drive";
import { entryTitle, isTold, type FinanceEntry } from "./office-finance";

/** Nome do arquivo sem a extensão: é o que a pessoa lê no app e nos avisos. */
export const fileTitle = (name: string): string => name.replace(/\.[a-z0-9]{1,5}$/i, "");

export interface DigestInput {
  person: AppPerson;
  today: string;
  /** Dia da última avaliação: os lembretes que caíram depois dele ainda não foram dados. */
  since: string;
  /** Empresas da pessoa que seguem ativas, com o nome. */
  clients: ReadonlyMap<string, string>;
  /** Pastas reservadas do escritório. */
  reserved: ReadonlySet<string>;
  asks: readonly AppAsk[];
  guides: readonly DriveFile[];
  /** Contas em aberto com o escritório (seção 8.6), se ele cobra pelo app. */
  bills: readonly DigestBill[];
}
export type DigestBill = Pick<FinanceEntry, "clientId" | "description" | "installment" | "amount" | "dueDate" | "told">;
export interface Digest {
  title: string;
  lines: string[];
}

const MAX_LINES = 6;

/** Vencimentos que podem pedir lembrete hoje: até o próximo dia útil. */
export function dueDays(today: string): string[] {
  const last = addBusinessDays(today, 1);
  const days = [today];
  while (days[days.length - 1] < last) days.push(addDays(days[days.length - 1], 1));
  return days;
}

/** null = nada de novo a lembrar. Havendo um motivo, a mensagem traz tudo o que está em aberto, e não só ele. */
export function digestFor({ person, today, since, clients, reserved, asks, guides, bills }: DigestInput): Digest | null {
  const ids = new Set(clients.keys());
  const days = dueDays(today);
  const mine = asks.filter((a) => a.status === "aberto" && ids.has(a.clientId) && seesFolder(person, a.folder, reserved)).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const toPay = [
    ...guides.filter((f) => seesFile(person, ids, f, reserved) && !f.app!.paidAt).map((f): Due => ({ name: fileTitle(f.name), dueDate: f.app!.dueDate!, amount: f.app!.amount, clientId: f.clientId, toldAt: f.app!.at })),
    // Conta atrasada não é lembrada sozinha: se o escritório esqueceu de dar baixa, cobraria quem já pagou.
    ...bills.filter((b) => ids.has(b.clientId!) && seesFolder(person, "financeiro", reserved) && !isTold(b)).map((b): Due => ({ name: entryTitle(b), dueDate: b.dueDate, amount: b.amount, clientId: b.clientId!, office: true })),
  ]
    .filter((d) => days.includes(d.dueDate))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const seenAt = person.digestAt ?? person.firstAccessAt ?? "";
  // O que alguém do escritório pediu ou publicou hoje já avisou na hora; o que a regra criou é novidade aqui.
  const before = (at: string) => dateKey(new Date(at)) < today;
  const reason =
    mine.some((a) => (a.ruleId ? a.createdAt > seenAt || askReminderDue(a.dueDate, since, today) : before(a.createdAt) && askReminderDue(a.dueDate, since, today))) ||
    toPay.some((d) => (!d.toldAt || before(d.toldAt)) && payReminderDue(d.dueDate, since, today));
  if (!reason) return null;
  const company = (id: string | null) => (clients.size > 1 && id ? clients.get(id) : undefined);
  const pay = toPay.map((d) => [d.name, payDueText(d.dueDate, today), d.amount ? formatCurrency(d.amount) : "", company(d.clientId)].filter(Boolean).join(" · "));
  const send = mine.map((a) => [askName(a), askDueText(a.dueDate, today), company(a.clientId)].filter(Boolean).join(" · "));
  const all = [...pay.map((t) => `Pagar: ${t}`), ...send.map((t) => `Mandar: ${t}`)];
  const lines = all.slice(0, MAX_LINES);
  if (all.length > lines.length) lines.push(`E mais ${all.length - lines.length}.`);
  return { title: titleOf(toPay, mine, today), lines };
}

/** Guia ou conta com o escritório que vence por estes dias. */
interface Due {
  name: string;
  dueDate: string;
  amount?: number;
  clientId: string | null;
  /** Quando a pessoa já foi avisada desta guia. */
  toldAt?: string;
  /** Conta com o escritório. */
  office?: boolean;
}

function titleOf(pay: readonly Due[], send: readonly AppAsk[], today: string): string {
  if (!send.length && pay.length === 1) return `${pay[0].name}: ${payDueText(pay[0].dueDate, today).toLowerCase()}`;
  const noun = pay.some((d) => d.office) ? "conta" : "guia";
  const toPay = `${pay.length} ${noun}${pay.length === 1 ? "" : "s"} para pagar`;
  if (!send.length) return toPay;
  if (!pay.length) return send.length === 1 ? `Falta mandar: ${askName(send[0])}` : `Faltam ${send.length} documentos para mandar`;
  return `${toPay} e ${send.length} ${send.length === 1 ? "documento para mandar" : "documentos para mandar"}`;
}
