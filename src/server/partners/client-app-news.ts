import "server-only";
/**
 * AppInter (seção 8.5): quem fica sabendo de quê. Cada coisa que acontece no app vira, no máximo, um aviso por pessoa, e
 * só para quem pode ver o assunto. Quem recebeu o convite e nunca entrou não recebe mais nada: insistir com quem não
 * confirmou o contato é o que faz o e-mail do escritório cair no spam.
 */
import { COLLECTIONS } from "@/domain/types";
import { addDays, isBusinessDay, monthOf } from "@/domain/partners/bank-calendar";
import { payDueText, seesFile, seesFolder, type AppPerson, type ClientApp } from "@/domain/partners/client-app";
import { askDueText, askName, type AppAsk } from "@/domain/partners/client-app-asks";
import { digestFor, dueDays, fileTitle } from "@/domain/partners/client-app-digest";
import type { Readers } from "@/domain/partners/client-app-office";
import { ticketPeople, type AppTicket } from "@/domain/partners/client-app-tickets";
import type { OfficeClient } from "@/domain/partners/office-clients";
import { reservedFolders, type DriveFile, type OfficeDrive } from "@/domain/partners/office-drive";
import type { FinanceEntry, FinanceSettings } from "@/domain/partners/office-finance";
import type { PartnerOffice } from "@/domain/partners/types";
import { dateKey, formatCurrency } from "@/lib/format";
import { col, getById, getManyByIds, list, orgQuery } from "../db";
import { docdb } from "../docdb";
import { appOf } from "./client-app";
import { appModuleOn } from "./client-app-asks";
import { noticeDepartment, settleNotices, tellPeople, type PersonMessage, type Told } from "./client-app-notify";
import { ticketNoticeKey } from "./client-app-tickets";
import { eachOffice, type OfficeRun } from "./each-office";
import { financeOn } from "./finance";

const NOBODY: Told = { pushed: 0, emailed: 0 };
const MAX_NAMES = 5;

interface Audience {
  app: ClientApp;
  office: PartnerOffice;
  /** Já entraram no app e acompanham alguma das empresas. */
  people: AppPerson[];
  /** Pastas reservadas do escritório: o que está nelas só avisa quem o responsável liberou. */
  reserved: ReadonlySet<string>;
  /** Das empresas do assunto, as que seguem ativas: para as outras, o app não abre. */
  live: (clientId: string | null) => boolean;
  /** Nome da empresa, só para quem acompanha mais de uma. */
  company: (person: AppPerson, clientId: string | null) => string | undefined;
}

async function audienceOf(officeId: string, clientIds: readonly (string | null)[]): Promise<Audience | null> {
  const ids = [...new Set(clientIds)].filter((id) => id !== null);
  if (!ids.length) return null;
  const [app, office, { people, reserved }, clients] = await Promise.all([appOf(officeId), getById<PartnerOffice>(COLLECTIONS.partnerOffices, officeId), readersOf(officeId), getManyByIds<OfficeClient>(COLLECTIONS.partnerOfficeClients, ids)]);
  if (!app || !office || !appModuleOn(office)) return null;
  const live = (id: string | null) => Boolean(id && clients.get(id)?.status === "ativo");
  return { app, office, live, reserved, people: people.filter((p) => p.firstAccessAt && ids.some((id) => live(id) && p.clientIds.includes(id))), company: (person, id) => (person.clientIds.length > 1 && id ? clients.get(id)?.tradeName : undefined) };
}
/** Quem tem acesso ao app do escritório e quais pastas dele são reservadas. */
export async function readersOf(officeId: string): Promise<Readers<AppPerson>> {
  const [people, drive] = await Promise.all([list<AppPerson>(COLLECTIONS.partnerAppPeople, { where: [["officeId", "==", officeId], ["status", "==", "ativo"]] }), getById<OfficeDrive>(COLLECTIONS.partnerDrives, officeId)]);
  return { people, reserved: reservedFolders(drive?.folders ?? []) };
}
const joined = (parts: (string | undefined | false)[]) => parts.filter(Boolean).join(" · ");
const listed = (names: readonly string[]) => [...names.slice(0, MAX_NAMES), ...(names.length > MAX_NAMES ? [`E mais ${names.length - MAX_NAMES}.`] : [])];

// ---------------------------------------------------------------------------
// Para o cliente
// ---------------------------------------------------------------------------

/** Documentos que acabaram de entrar no app: uma mensagem por pessoa, com todos os dela. */
export async function tellPublished(officeId: string, files: readonly DriveFile[], now: Date = new Date()): Promise<Told> {
  const audience = await audienceOf(officeId, files.map((f) => f.clientId));
  if (!audience) return NOBODY;
  const { live, company, reserved } = audience;
  const today = dateKey(now);
  const messages = audience.people.flatMap((person): PersonMessage[] => {
    const mine = files.filter((f) => live(f.clientId) && seesFile(person, new Set(person.clientIds), f, reserved));
    if (!mine.length) return [];
    if (mine.length > 1) return [{ person, title: `${mine.length} documentos novos`, lines: listed(mine.map((f) => joined([fileTitle(f.name), f.app?.dueDate && payDueText(f.app.dueDate, today), company(person, f.clientId)]))), path: "/documentos", button: "Ver documentos", tag: "documentos" }];
    const [f] = mine;
    const due = f.app?.dueDate;
    return [{ person, title: `${due ? "Guia nova" : "Documento novo"}: ${fileTitle(f.name)}`, lines: [joined([due && payDueText(due, today), f.app?.amount ? formatCurrency(f.app.amount) : "", company(person, f.clientId)])], path: `/documentos/${f.id}`, button: due ? "Ver a guia" : "Ver o documento", tag: `doc-${f.id}` }];
  });
  return tellPeople(audience.app, audience.office, messages);
}

/** Pedidos feitos agora ou devolvidos com o que faltou. */
export async function tellAsks(officeId: string, asks: readonly AppAsk[], now: Date = new Date()): Promise<Told> {
  const audience = await audienceOf(officeId, asks.map((a) => a.clientId));
  if (!audience) return NOBODY;
  const { live, company, reserved } = audience;
  const today = dateKey(now);
  const messages = audience.people.flatMap((person): PersonMessage[] => {
    const mine = asks.filter((a) => live(a.clientId) && person.clientIds.includes(a.clientId) && seesFolder(person, a.folder, reserved));
    if (!mine.length) return [];
    const [a] = mine;
    if (mine.length === 1)
      return [
        {
          person,
          title: a.returned ? `Faltou algo em: ${askName(a)}` : `Precisamos de: ${askName(a)}`,
          lines: [a.returned?.reason ?? a.note ?? "", joined([askDueText(a.dueDate, today), company(person, a.clientId)])],
          path: `/enviar/${a.id}`,
          button: "Mandar agora",
          tag: `pedido-${a.id}`,
        },
      ];
    return [{ person, title: `Precisamos de ${mine.length} documentos`, lines: listed(mine.map((m) => joined([askName(m), askDueText(m.dueDate, today), company(person, m.clientId)]))), path: "/enviar", button: "Mandar agora", tag: "pedidos" }];
  });
  return tellPeople(audience.app, audience.office, messages);
}

/** Resposta do escritório, solicitação aberta por ele ou concluída. */
export async function tellTicket(officeId: string, ticket: AppTicket): Promise<Told> {
  const audience = await audienceOf(officeId, [ticket.clientId]);
  if (!audience) return NOBODY;
  const last = ticket.messages[ticket.messages.length - 1];
  const answered = last?.side === "escritorio" && last.at === ticket.lastMessageAt && (ticket.status === "aberta" || ticket.closedAt === last.at);
  const title = ticket.status === "concluida" ? `Concluída: ${ticket.subject}` : ticket.messages.length > 1 ? `Resposta: ${ticket.subject}` : ticket.subject;
  const lines = (person: AppPerson) => [answered ? clip(last.text || `Mandou ${last.files?.length ?? 0} arquivo(s).`) : "O escritório concluiu sua solicitação.", audience.company(person, ticket.clientId) ?? ""];
  return tellPeople(
    audience.app,
    audience.office,
    ticketPeople(audience.people, ticket).map((person) => ({ person, title, lines: lines(person), path: `/solicitacoes/${ticket.id}`, button: "Ver a solicitação", tag: `sol-${ticket.id}` })),
  );
}
const clip = (text: string, max = 240) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

// ---------------------------------------------------------------------------
// Para o escritório
// ---------------------------------------------------------------------------

async function officeAndClient(officeId: string, clientId: string): Promise<{ office: PartnerOffice; client: OfficeClient } | null> {
  const [office, client] = await Promise.all([getById<PartnerOffice>(COLLECTIONS.partnerOffices, officeId), getById<OfficeClient>(COLLECTIONS.partnerOfficeClients, clientId)]);
  return office && client ? { office, client } : null;
}

/** O cliente escreveu, abriu ou reabriu uma solicitação. */
export async function noticeTicket(officeId: string, ticket: AppTicket, now: Date = new Date()): Promise<void> {
  const found = await officeAndClient(officeId, ticket.clientId);
  const last = ticket.messages[ticket.messages.length - 1];
  if (!found) return;
  await noticeDepartment(
    found.office,
    { kind: "app_solicitacao", eventKey: ticketNoticeKey(ticket.id), title: `${found.client.tradeName}: ${ticket.subject}`, body: last?.text ? clip(last.text, 160) : undefined, href: `/portal-contador/app?aba=solicitacoes&id=${ticket.id}`, client: found.client, folder: ticket.department, assigneeId: ticket.assigneeId },
    now,
  );
}

/** O escritório respondeu ou concluiu: o sino para de pedir. */
export const settleTicket = (officeId: string, ticketId: string): Promise<void> => settleNotices(officeId, ticketNoticeKey(ticketId));

/** O cliente respondeu um pedido sem mandar arquivo: por escrito, ou dizendo que não tem. */
export async function noticeAskAnswer(officeId: string, ask: AppAsk, text: string, now: Date = new Date()): Promise<void> {
  const found = await officeAndClient(officeId, ask.clientId);
  if (!found) return;
  await noticeDepartment(
    found.office,
    { kind: "app_documento", eventKey: `app_ask_${ask.id}`, title: `${found.client.tradeName} respondeu: ${askName(ask)}`, body: text.slice(0, 200), href: `/portal-contador/app?aba=pedidos&pedido=${encodeURIComponent(ask.id)}`, client: found.client, folder: ask.folder },
    now,
  );
}

/** O cliente mandou arquivos: um aviso por cliente, pasta e dia, sempre com o total. */
export async function noticeClientFiles(officeId: string, clientId: string, folder: string, now: Date = new Date()): Promise<void> {
  const found = await officeAndClient(officeId, clientId);
  if (!found) return;
  const today = dateKey(now);
  const { docs } = await orgQuery(COLLECTIONS.partnerFiles, [["officeId", "==", officeId], ["clientId", "==", clientId], ["fromClient", "==", true], ["inApp", "==", true], ["status", "==", "ativo"], ["folder", "==", folder], ["sentMonth", "==", monthOf(today)]]).select("completedAt", "ticketIds", "name").get();
  // O anexo de uma solicitação já avisa pela conversa.
  const sent = docs.filter((d) => !d.get("ticketIds") && d.get("completedAt") && dateKey(new Date(String(d.get("completedAt")))) === today);
  if (!sent.length) return;
  await noticeDepartment(
    found.office,
    {
      kind: "app_documento",
      eventKey: `app_doc_${clientId}_${folder}_${today}`,
      title: `${found.client.tradeName} mandou ${sent.length === 1 ? "1 documento" : `${sent.length} documentos`}`,
      body: sent.length === 1 ? String(sent[0].get("name")) : undefined,
      href: `/portal-contador/app?aba=documentos&mostrar=recebidos&cliente=${encodeURIComponent(clientId)}`,
      client: found.client,
      folder,
    },
    now,
  );
}

// ---------------------------------------------------------------------------
// Resumo do dia (dia útil, às 9h)
// ---------------------------------------------------------------------------

export interface DigestSweepResult extends OfficeRun, Told {
  /** Fim de semana ou feriado: o que cair nele vai no dia útil seguinte. */
  closed?: boolean;
}

async function guidesDue(today: string): Promise<Map<string, DriveFile[]>> {
  const byOffice = new Map<string, DriveFile[]>();
  for (const day of dueDays(today))
    for (const f of await list<DriveFile>(COLLECTIONS.partnerFiles, { where: [["app.dueDate", "==", day], ["inApp", "==", true], ["status", "==", "ativo"]] })) byOffice.set(f.officeId, [...(byOffice.get(f.officeId) ?? []), f]);
  return byOffice;
}

/** Contas dos clientes com o escritório que vencem por estes dias, se ele as mostra no app (seção 8.6). */
async function billsDue(office: PartnerOffice, today: string): Promise<FinanceEntry[]> {
  const settings = financeOn(office) ? await getById<FinanceSettings>(COLLECTIONS.partnerFinanceSettings, office.id) : null;
  if (!settings?.inApp) return [];
  return list<FinanceEntry>(COLLECTIONS.partnerFinanceEntries, { where: [["officeId", "==", office.id], ["open", "==", true], ["kind", "==", "receber"], ["dueDate", "in", dueDays(today)]] });
}

/**
 * Reserva o resumo de hoje de cada pessoa antes de escrever para ela: duas varreduras ao mesmo tempo não mandam em dobro.
 * Quem já o teve hoje fica de fora. Devolve as pessoas como estavam, com a data do resumo anterior.
 */
async function claimDigests(people: readonly AppPerson[], now: Date): Promise<AppPerson[]> {
  const today = dateKey(now);
  const mine: AppPerson[] = [];
  for (let i = 0; i < people.length; i += CLAIM_BATCH)
    mine.push(
      ...(await docdb.runTransaction(async (tx) => {
        const snaps = await tx.getAll(...people.slice(i, i + CLAIM_BATCH).map((p) => col(COLLECTIONS.partnerAppPeople).doc(p.id)));
        const found = snaps.flatMap((s) => (s.exists ? [{ ...(s.data() as unknown as AppPerson), id: s.id }] : [])).filter((p) => p.status === "ativo" && p.firstAccessAt && !(p.digestAt && dateKey(new Date(p.digestAt)) >= today));
        for (const { id, ...data } of found) tx.set(col(COLLECTIONS.partnerAppPeople).doc(id), { ...data, digestAt: now.toISOString() });
        return found;
      })),
    );
  return mine;
}
/** Pessoas travadas por vez: a trava é curta, e o escritório grande vai em lotes. */
const CLAIM_BATCH = 200;

/** Manda a cada pessoa, numa mensagem só, o que falta mandar e o que vence. */
export async function sweepAppDigests(now: Date = new Date(), options: { deadline?: number; officeIds?: readonly string[] } = {}): Promise<DigestSweepResult> {
  const today = dateKey(now);
  if (!isBusinessDay(today)) return { offices: 0, failed: 0, pending: 0, ...NOBODY, closed: true };
  const offices = (await list<PartnerOffice>(COLLECTIONS.partnerOffices, { where: [["status", "==", "ativo"]] })).filter((o) => appModuleOn(o) && (!options.officeIds || options.officeIds.includes(o.id)));
  const guides = offices.length ? await guidesDue(today) : new Map<string, DriveFile[]>();
  const total: Told = { ...NOBODY };
  const run = await eachOffice("appinter", offices, now, options.deadline, async (office) => {
    const [app, { people: everyone, reserved }] = await Promise.all([appOf(office.id), readersOf(office.id)]);
    const using = everyone.filter((p) => p.firstAccessAt);
    if (!app || !using.length) return false;
    const [asks, clients, bills] = await Promise.all([
      list<AppAsk>(COLLECTIONS.partnerAppAsks, { where: [["officeId", "==", office.id], ["status", "==", "aberto"]] }),
      getManyByIds<OfficeClient>(COLLECTIONS.partnerOfficeClients, [...new Set(using.flatMap((p) => p.clientIds))]),
      billsDue(office, today),
    ]);
    const people = await claimDigests(using, now);
    const messages = people.flatMap((person): PersonMessage[] => {
      const mine = new Map(person.clientIds.flatMap((id) => (clients.get(id)?.status === "ativo" ? [[id, clients.get(id)!.tradeName] as const] : [])));
      const since = person.digestAt ? dateKey(new Date(person.digestAt)) : addDays(today, -1);
      const digest = digestFor({ person, today, since, clients: mine, reserved, asks, guides: guides.get(office.id) ?? [], bills });
      return digest ? [{ person, ...digest, path: "", button: "Abrir o aplicativo", tag: "resumo" }] : [];
    });
    const told = await tellPeople(app, office, messages);
    total.pushed += told.pushed;
    total.emailed += told.emailed;
    return messages.length > 0;
  });
  return { ...run, ...total };
}
