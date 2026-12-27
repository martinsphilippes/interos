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
import { digestFor, fileTitle, guideDays } from "@/domain/partners/client-app-digest";
import type { AppTicket } from "@/domain/partners/client-app-tickets";
import type { OfficeClient } from "@/domain/partners/office-clients";
import type { DriveFile } from "@/domain/partners/office-drive";
import type { PartnerOffice } from "@/domain/partners/types";
import { dateKey, formatCurrency } from "@/lib/format";
import { batchSet, getById, getManyByIds, list, orgQuery } from "../db";
import { appOf } from "./client-app";
import { appModuleOn } from "./client-app-asks";
import { noticeDepartment, settleNotices, tellPeople, type PersonMessage, type Told } from "./client-app-notify";
import { ticketNoticeKey } from "./client-app-tickets";
import { eachOffice, type OfficeRun } from "./each-office";

const NOBODY: Told = { pushed: 0, emailed: 0 };
const MAX_NAMES = 5;

interface Audience {
  app: ClientApp;
  office: PartnerOffice;
  people: AppPerson[];
}

/** O app, o escritório e as pessoas que já entraram nele e acompanham algum destes clientes. */
async function audienceOf(officeId: string, clientIds: ReadonlySet<string>): Promise<Audience | null> {
  const [app, office, people] = await Promise.all([appOf(officeId), getById<PartnerOffice>(COLLECTIONS.partnerOffices, officeId), activePeople(officeId)]);
  return app && office && appModuleOn(office) ? { app, office, people: people.filter((p) => p.firstAccessAt && p.clientIds.some((id) => clientIds.has(id))) } : null;
}
export const activePeople = (officeId: string): Promise<AppPerson[]> => list<AppPerson>(COLLECTIONS.partnerAppPeople, { where: [["officeId", "==", officeId], ["status", "==", "ativo"]] });

/** Nome da empresa, só para quem acompanha mais de uma. */
async function companies(ids: Iterable<string>): Promise<(person: AppPerson, clientId: string | null) => string | undefined> {
  const names = await getManyByIds<OfficeClient>(COLLECTIONS.partnerOfficeClients, [...new Set(ids)]);
  return (person, clientId) => (person.clientIds.length > 1 && clientId ? names.get(clientId)?.tradeName : undefined);
}
const joined = (parts: (string | undefined | false)[]) => parts.filter(Boolean).join(" · ");
const listed = (names: readonly string[]) => [...names.slice(0, MAX_NAMES), ...(names.length > MAX_NAMES ? [`E mais ${names.length - MAX_NAMES}.`] : [])];

// ---------------------------------------------------------------------------
// Para o cliente
// ---------------------------------------------------------------------------

/** Quem vai ver, antes de mandar: a tela do escritório diz de quem é preciso cuidar por fora. */
export interface Reach {
  people: number;
  /** Clientes (ids) sem ninguém que já use o app e veja a pasta. */
  missing: string[];
}
export function reachOf(people: readonly AppPerson[], items: readonly { clientId: string | null; folder: string }[]): Reach {
  const using = people.filter((p) => p.firstAccessAt);
  const sees = (p: AppPerson, i: { clientId: string | null; folder: string }) => Boolean(i.clientId && p.clientIds.includes(i.clientId) && seesFolder(p, i.folder));
  return {
    people: using.filter((p) => items.some((i) => sees(p, i))).length,
    missing: [...new Set(items.filter((i) => i.clientId && !using.some((p) => sees(p, i))).map((i) => i.clientId!))],
  };
}

/** Documentos que acabaram de entrar no app: uma mensagem por pessoa, com todos os dela. */
export async function tellPublished(officeId: string, files: readonly DriveFile[], now: Date = new Date()): Promise<Told> {
  const clientIds = new Set(files.flatMap((f) => (f.clientId ? [f.clientId] : [])));
  const audience = clientIds.size ? await audienceOf(officeId, clientIds) : null;
  if (!audience) return NOBODY;
  const [today, company] = [dateKey(now), await companies(clientIds)];
  const messages = audience.people.flatMap((person): PersonMessage[] => {
    const mine = files.filter((f) => seesFile(person, new Set(person.clientIds), f));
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
  const clientIds = new Set(asks.map((a) => a.clientId));
  const audience = asks.length ? await audienceOf(officeId, clientIds) : null;
  if (!audience) return NOBODY;
  const [today, company] = [dateKey(now), await companies(clientIds)];
  const messages = audience.people.flatMap((person): PersonMessage[] => {
    const mine = asks.filter((a) => person.clientIds.includes(a.clientId) && seesFolder(person, a.folder));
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

/** Quem do cliente acompanha esta solicitação: quem abriu ou, se foi o escritório, quem vê o departamento. */
export const ticketPeople = (people: readonly AppPerson[], ticket: Pick<AppTicket, "clientId" | "department" | "personId">): AppPerson[] => {
  const own = people.filter((p) => p.clientIds.includes(ticket.clientId));
  const opener = own.filter((p) => p.id === ticket.personId);
  return opener.length ? opener : own.filter((p) => seesFolder(p, ticket.department));
};

/** Resposta do escritório, solicitação aberta por ele ou concluída. */
export async function tellTicket(officeId: string, ticket: AppTicket): Promise<Told> {
  const audience = await audienceOf(officeId, new Set([ticket.clientId]));
  if (!audience) return NOBODY;
  const last = ticket.messages[ticket.messages.length - 1];
  const answered = last?.side === "escritorio" && last.at === ticket.lastMessageAt && (ticket.status === "aberta" || ticket.closedAt === last.at);
  const title = ticket.status === "concluida" ? `Concluída: ${ticket.subject}` : ticket.messages.length > 1 ? `Resposta: ${ticket.subject}` : ticket.subject;
  const company = await companies([ticket.clientId]);
  const lines = (person: AppPerson) => [answered ? clip(last.text || `Mandou ${last.files?.length ?? 0} arquivo(s).`) : "O escritório concluiu sua solicitação.", company(person, ticket.clientId) ?? ""];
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
  const { docs } = await orgQuery(COLLECTIONS.partnerFiles, [["officeId", "==", officeId], ["clientId", "==", clientId], ["fromClient", "==", true], ["status", "==", "ativo"], ["folder", "==", folder], ["sentMonth", "==", monthOf(today)]]).select("completedAt", "ticketId", "name").get();
  // O anexo de uma solicitação já avisa pela conversa.
  const sent = docs.filter((d) => !d.get("ticketId") && d.get("completedAt") && dateKey(new Date(String(d.get("completedAt")))) === today);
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
  for (const day of guideDays(today))
    for (const f of await list<DriveFile>(COLLECTIONS.partnerFiles, { where: [["app.dueDate", "==", day], ["inApp", "==", true], ["status", "==", "ativo"]] })) byOffice.set(f.officeId, [...(byOffice.get(f.officeId) ?? []), f]);
  return byOffice;
}

/** Manda a cada pessoa, numa mensagem só, o que falta mandar e o que vence. */
export async function sweepAppDigests(now: Date = new Date(), options: { deadline?: number; officeIds?: readonly string[] } = {}): Promise<DigestSweepResult> {
  const today = dateKey(now);
  if (!isBusinessDay(today)) return { offices: 0, failed: 0, pending: 0, ...NOBODY, closed: true };
  const offices = (await list<PartnerOffice>(COLLECTIONS.partnerOffices, { where: [["status", "==", "ativo"]] })).filter((o) => appModuleOn(o) && (!options.officeIds || options.officeIds.includes(o.id)));
  const guides = offices.length ? await guidesDue(today) : new Map<string, DriveFile[]>();
  const total: Told = { ...NOBODY };
  const run = await eachOffice("appinter", offices, now, options.deadline, async (office) => {
    const [app, everyone] = await Promise.all([appOf(office.id), activePeople(office.id)]);
    const people = everyone.filter((p) => p.firstAccessAt);
    if (!app || !people.length) return false;
    const [asks, clients] = await Promise.all([
      list<AppAsk>(COLLECTIONS.partnerAppAsks, { where: [["officeId", "==", office.id], ["status", "==", "aberto"]] }),
      getManyByIds<OfficeClient>(COLLECTIONS.partnerOfficeClients, [...new Set(people.flatMap((p) => p.clientIds))]),
    ]);
    const messages = people.flatMap((person): PersonMessage[] => {
      const mine = new Map(person.clientIds.flatMap((id) => (clients.get(id)?.status === "ativo" ? [[id, clients.get(id)!.tradeName] as const] : [])));
      const since = person.digestAt ? dateKey(new Date(person.digestAt)) : addDays(today, -1);
      const digest = digestFor({ person, today, since, clients: mine, asks, guides: guides.get(office.id) ?? [] });
      return digest ? [{ person, ...digest, path: "", button: "Abrir o aplicativo", tag: "resumo" }] : [];
    });
    const told = await tellPeople(app, office, messages);
    await batchSet(people.map((p) => ({ collection: COLLECTIONS.partnerAppPeople, id: p.id, data: { digestAt: now.toISOString() }, merge: true })));
    total.pushed += told.pushed;
    total.emailed += told.emailed;
    return messages.length > 0;
  });
  return { ...run, ...total };
}
