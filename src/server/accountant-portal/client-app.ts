/** Portal do Contador — AppInter: o app do escritório, quem usa e o que pede atenção (seção 8.5). */
import { COLLECTIONS } from "@/domain/types";
import { accessState, contactDraft, inviteHold, openFolders, type AppAccessState, type AppPerson, type AppPersonDraft, type ClientApp, type InviteHold } from "@/domain/partners/client-app";
import type { AppAsk } from "@/domain/partners/client-app-asks";
import { accessByClient, askGroup, stillOpenFor, type ClientAccess } from "@/domain/partners/client-app-office";
import type { AppTicket } from "@/domain/partners/client-app-tickets";
import { plain, type TaxRegime } from "@/domain/partners/office-clients";
import { isDepartment, reservedFolders } from "@/domain/partners/office-drive";
import type { PartnerOffice } from "@/domain/partners/types";
import { resolvePortalBaseUrl } from "../portal/service";
import { driveAccess, getDriveHome, outside, type DriveClientOption, type DriveHome } from "./drive";
import { fieldsOwn, listOwn, type PortalScope } from "./scope";

/** Resultados das ações, para as telas do portal (que só importam desta pasta). */
export type { BulkInvite, Invited, LeftOut } from "../partners/client-app";

/** O que a tela mostra do app; a logo sai do endereço público dele. */
export interface AppBrand {
  slug: string;
  name: string;
  color: string;
  whatsapp?: string;
  logoVersion?: string;
  /** Já há convite na mão de cliente: o endereço não muda mais. */
  locked: boolean;
}

/** Só servidor: leva o código do convite. O que vai para a tela é `AccessPerson`. */
export type PersonRecord = Pick<AppPerson, "id" | "name" | "phone" | "email" | "clientIds" | "folders" | "reserved" | "status" | "firstAccessAt" | "lastAccessAt" | "invite" | "endedAt" | "endedByName">;
const PERSON_FIELDS = ["name", "phone", "email", "clientIds", "folders", "reserved", "status", "firstAccessAt", "lastAccessAt", "invite", "endedAt", "endedByName"] as const;
const peopleBy = (scope: PortalScope, status: AppPerson["status"]): Promise<PersonRecord[]> => fieldsOwn<AppPerson, (typeof PERSON_FIELDS)[number]>(COLLECTIONS.partnerAppPeople, scope, [["status", "==", status]], PERSON_FIELDS);

export interface AppClientOption extends DriveClientOption {
  access: ClientAccess;
  taxRegime?: TaxRegime;
}

export interface AppHome extends DriveHome {
  app: AppBrand | null;
  /** Endereço do sistema, sem a barra do fim; vazio = não configurado. */
  base: string;
  /** Só servidor. */
  people: PersonRecord[];
  /** Só servidor: pastas reservadas que quem está olhando alcança. O cliente só as vê se o responsável liberou. */
  reserved: ReadonlySet<string>;
  clients: AppClientOption[];
  attention: AppAttention;
}

/** O que espera o escritório: é o número das abas e do cartão da Visão geral. */
export interface AppAttention {
  /** Solicitações para responder. */
  tickets: number;
  /** Pedidos atrasados; o devolvido espera o cliente refazer e não entra. */
  late: number;
}

async function attentionOf(scope: PortalScope, { hidden, today, clients }: DriveHome): Promise<AppAttention> {
  const [tickets, asks] = await Promise.all([
    fieldsOwn<AppTicket, "clientId">(COLLECTIONS.partnerAppTickets, scope, [["status", "==", "aberta"], ["waiting", "==", "escritorio"]], ["clientId"]),
    fieldsOwn<AppAsk, "clientId" | "status" | "dueDate" | "returned">(COLLECTIONS.partnerAppAsks, scope, [["status", "==", "aberto"], ...outside(hidden)], ["clientId", "status", "dueDate", "returned"]),
  ]);
  const open = stillOpenFor(clients);
  return { tickets: tickets.filter((t) => open(t.clientId)).length, late: asks.filter((a) => open(a.clientId) && askGroup(a, today) === "atrasado").length };
}

/** O que toda aba do AppInter usa. */
export async function getAppHome(scope: PortalScope, office: Pick<PartnerOffice, "driveQuotaGb">): Promise<AppHome> {
  const [drive, [app], people, base] = await Promise.all([getDriveHome(scope, office), listOwn<ClientApp>(COLLECTIONS.partnerApps, scope), peopleBy(scope, "ativo"), resolvePortalBaseUrl()]);
  const access = accessByClient(people);
  const regimes = new Map(drive.records.map((c) => [c.id, c.taxRegime]));
  return {
    ...drive,
    base: base ?? "",
    app: app ? { slug: app.id, name: app.name, color: app.color, whatsapp: app.whatsapp, logoVersion: app.logoVersion, locked: Boolean(app.invitedAt) } : null,
    people,
    reserved: reservedFolders(drive.own),
    clients: drive.clients.map((c) => ({ ...c, access: c.inactive ? "inativo" : (access.get(c.id) ?? "sem"), taxRegime: regimes.get(c.id) })),
    attention: await attentionOf(scope, drive),
  };
}

/** Dá para pôr arquivos no app? O app precisa existir; quem pode é a permissão que decide. */
export const hasApp = async (scope: PortalScope): Promise<boolean> => (await listOwn<ClientApp>(COLLECTIONS.partnerApps, scope)).length > 0;

export interface AppSummary extends AppAttention {
  created: boolean;
  /** Clientes ativos em que alguém já usa o app. */
  using: number;
  clients: number;
}

/** Resumo da Visão geral: os mesmos números das abas. */
export async function getAppSummary(scope: PortalScope, office: Pick<PartnerOffice, "driveQuotaGb">): Promise<AppSummary> {
  const home = await getAppHome(scope, office);
  const active = home.clients.filter((c) => !c.inactive);
  return { ...home.attention, created: Boolean(home.app), using: active.filter((c) => c.access === "usa").length, clients: active.length };
}

// ---------------------------------------------------------------------------
// Acessos
// ---------------------------------------------------------------------------

export const ACCESS_VIEWS = ["sem", "convidado", "usa", "encerrado"] as const;
export type AccessView = (typeof ACCESS_VIEWS)[number];
export const ACCESS_VIEW_LABELS: Record<AccessView, string> = { sem: "Falta dar acesso", convidado: "Ainda não entraram", usa: "Usam o app", encerrado: "Acessos encerrados" };

export interface AccessPerson {
  id: string;
  name: string;
  phone?: string;
  email?: string;
  state: AppAccessState;
  /** Pastas que ela vê, das que quem está olhando alcança; ausente = todas. */
  folders?: string[];
  /** Vê também as pastas reservadas (só o responsável fica sabendo). */
  reserved?: true;
  /** Só o responsável pelo escritório muda este acesso. */
  locked?: true;
  clientIds: string[];
  invitedAt?: string;
  lastAccessAt?: string;
  endedAt?: string;
  endedByName?: string;
}
const personView = (p: PersonRecord, now: string, { own, reserved }: AppHome, isOwner: boolean): AccessPerson => ({
  id: p.id,
  name: p.name,
  phone: p.phone,
  email: p.email,
  state: accessState(p, now),
  folders: openFolders(p, reserved)?.filter((f) => isDepartment(f) || own.some((o) => o.id === f)),
  reserved: isOwner ? p.reserved : undefined,
  locked: isOwner ? undefined : p.reserved,
  clientIds: p.clientIds,
  invitedAt: p.invite?.at,
  lastAccessAt: p.lastAccessAt,
  endedAt: p.endedAt,
  endedByName: p.endedByName,
});

export interface AccessRow {
  /** Do cliente. */
  id: string;
  name: string;
  document: string;
  access: ClientAccess;
  /** Do cadastro do cliente, para o primeiro convite já vir preenchido. */
  contact: AppPersonDraft;
  /** Por que o contato do cadastro não é convidado em um toque. */
  hold?: InviteHold;
  people: AccessPerson[];
}

export interface AccessPage {
  rows: AccessRow[];
  total: number;
  page: number;
  counts: Record<AccessView, number>;
}

export const ACCESS_PAGE_SIZE = 50;

/** Os clientes ativos e quem de cada um entra no app. */
export async function listAccess(scope: PortalScope, home: AppHome, query: { view: AccessView; q?: string; page: number }): Promise<AccessPage> {
  const now = new Date().toISOString();
  const isOwner = driveAccess(scope).restricted;
  const ended = await peopleBy(scope, "encerrado");
  const people = query.view === "encerrado" ? ended : home.people;
  const records = new Map(home.records.map((c) => [c.id, c]));
  const byClient = new Map<string, PersonRecord[]>();
  for (const p of people) for (const id of p.clientIds) byClient.set(id, [...(byClient.get(id) ?? []), p]);
  const active = home.clients.filter((c) => !c.inactive);
  const endedAt = new Set(ended.flatMap((p) => p.clientIds));
  const inView = (c: AppClientOption, view: AccessView) => (view === "encerrado" ? endedAt.has(c.id) : c.access === view);
  const text = plain(query.q ?? "");
  const digits = (query.q ?? "").replace(/\D/g, "");
  // A busca vale para todos: quem procura um cliente não sabe em que situação ele está.
  const matches = (c: AppClientOption) => plain(c.name).includes(text) || (digits.length >= 3 && c.document.includes(digits)) || (byClient.get(c.id) ?? []).some((p) => plain(`${p.name} ${p.email ?? ""}`).includes(text));
  const found = active.filter((c) => (text ? matches(c) : inView(c, query.view)));
  const page = Math.min(Math.max(1, Math.trunc(query.page)), Math.max(1, Math.ceil(found.length / ACCESS_PAGE_SIZE)));
  return {
    rows: found.slice((page - 1) * ACCESS_PAGE_SIZE, page * ACCESS_PAGE_SIZE).map((c) => {
      const contact = contactDraft(records.get(c.id)!);
      return {
        id: c.id,
        name: c.name,
        document: c.document,
        access: c.access,
        contact,
        hold: c.access === "sem" ? (inviteHold(contact, { active: home.people, ended }, isOwner) ?? undefined) : undefined,
        people: (byClient.get(c.id) ?? []).map((p) => personView(p, now, home, isOwner)).sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
      };
    }),
    total: found.length,
    page,
    counts: Object.fromEntries(ACCESS_VIEWS.map((v) => [v, active.filter((c) => inView(c, v)).length])) as Record<AccessView, number>,
  };
}
