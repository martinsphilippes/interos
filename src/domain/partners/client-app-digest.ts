/**
 * AppInter (seção 8.5): o resumo do dia de cada pessoa do cliente. Tudo o que pede atenção numa mensagem só, em dia útil:
 * quem recebe um aviso por documento desliga os avisos. Puro.
 */
import { dateKey, formatCurrency } from "@/lib/format";
import { addBusinessDays, addDays } from "./bank-calendar";
import { payDueText, seesFile, seesFolder, type AppPerson } from "./client-app";
import { askDueText, askName, askReminderDue, payReminderDue, type AppAsk } from "./client-app-asks";
import type { DriveFile } from "./office-drive";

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
}
export interface Digest {
  title: string;
  lines: string[];
}

const MAX_LINES = 6;

/** Guias que podem pedir lembrete hoje: as que vencem até o próximo dia útil. */
export function guideDays(today: string): string[] {
  const last = addBusinessDays(today, 1);
  const days = [today];
  while (days[days.length - 1] < last) days.push(addDays(days[days.length - 1], 1));
  return days;
}

/** null = nada de novo a lembrar. Havendo um motivo, a mensagem traz tudo o que está em aberto, e não só ele. */
export function digestFor({ person, today, since, clients, reserved, asks, guides }: DigestInput): Digest | null {
  const ids = new Set(clients.keys());
  const mine = asks.filter((a) => a.status === "aberto" && ids.has(a.clientId) && seesFolder(person, a.folder, reserved)).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const toPay = guides.filter((f) => seesFile(person, ids, f, reserved) && f.app?.dueDate && !f.app.paidAt && guideDays(today).includes(f.app.dueDate)).sort((a, b) => a.app!.dueDate!.localeCompare(b.app!.dueDate!));
  const seenAt = person.digestAt ?? person.firstAccessAt ?? "";
  // O que alguém do escritório pediu ou publicou hoje já avisou na hora; o que a regra criou é novidade aqui.
  const before = (at: string) => dateKey(new Date(at)) < today;
  const reason =
    mine.some((a) => (a.ruleId ? a.createdAt > seenAt || askReminderDue(a.dueDate, since, today) : before(a.createdAt) && askReminderDue(a.dueDate, since, today))) ||
    toPay.some((f) => before(f.app!.at) && payReminderDue(f.app!.dueDate!, since, today));
  if (!reason) return null;
  const company = (id: string | null) => (clients.size > 1 && id ? clients.get(id) : undefined);
  const pay = toPay.map((f) => [fileTitle(f.name), payDueText(f.app!.dueDate!, today), f.app!.amount ? formatCurrency(f.app!.amount) : "", company(f.clientId)].filter(Boolean).join(" · "));
  const send = mine.map((a) => [askName(a), askDueText(a.dueDate, today), company(a.clientId)].filter(Boolean).join(" · "));
  const all = [...pay.map((t) => `Pagar: ${t}`), ...send.map((t) => `Mandar: ${t}`)];
  const lines = all.slice(0, MAX_LINES);
  if (all.length > lines.length) lines.push(`E mais ${all.length - lines.length}.`);
  return { title: titleOf(toPay.length, mine.length, today, toPay[0], mine[0]), lines };
}

function titleOf(pay: number, send: number, today: string, guide: DriveFile | undefined, ask: AppAsk | undefined): string {
  if (!send && guide) return pay === 1 ? `${fileTitle(guide.name)}: ${payDueText(guide.app!.dueDate!, today).toLowerCase()}` : `${pay} guias para pagar`;
  if (!pay && ask) return send === 1 ? `Falta mandar: ${askName(ask)}` : `Faltam ${send} documentos para mandar`;
  return `${pay} ${pay === 1 ? "guia para pagar" : "guias para pagar"} e ${send} ${send === 1 ? "documento para mandar" : "documentos para mandar"}`;
}
