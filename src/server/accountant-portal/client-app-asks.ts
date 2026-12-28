/** Portal do Contador — AppInter: pedidos de documento aos clientes e as regras que os criam (seção 8.5). */
import { COLLECTIONS } from "@/domain/types";
import { monthOf } from "@/domain/partners/bank-calendar";
import { appPath } from "@/domain/partners/client-app";
import { ASK_STARTERS, askName, askState, reachedClients, type AppAsk, type AskRule, type AskState } from "@/domain/partners/client-app-asks";
import { ASK_GROUPS, askGroup, askMessage, contactFor, sortAsks, stillOpenFor, type AskGroup, type ClientAccess } from "@/domain/partners/client-app-office";
import { tagsInUse, type TaxRegime } from "@/domain/partners/office-clients";
import { folderLabel, whatsappMessageHref, type DriveFile, type DriveLogEntry } from "@/domain/partners/office-drive";
import { audienceOf, nextOccurrences } from "@/domain/partners/office-tasks";
import type { AppHome } from "./client-app";
import { outside } from "./drive";
import { getManyOwn, getOwn, listOwn, type PortalScope } from "./scope";

/** Resultados das ações, para as telas do portal (que só importam desta pasta). */
export type { AskSync } from "../partners/client-app-asks";

export interface AskRow {
  id: string;
  clientId: string;
  clientName: string;
  /** Alguém deste cliente usa o app? Sem ninguém, o pedido não é lido. */
  access: ClientAccess;
  title: string;
  /** Com o mês ("Extrato bancário de 11/2026"). */
  name: string;
  note?: string;
  folder: string;
  folderLabel: string;
  dueDate: string;
  state: AskState;
  returned?: AppAsk["returned"];
  answer?: string;
  reason?: string;
  closedByClient?: boolean;
  closedAt?: string;
  closedByName?: string;
  files: { id: string; name: string }[];
  /** Quantos arquivos ele recebeu, contando os que saíram do lugar ou foram excluídos. */
  sent: number;
  /** Criado por uma regra. */
  repeats: boolean;
  log: DriveLogEntry[];
  /** Conversa do WhatsApp já com a cobrança escrita; só no pedido em aberto, para quem atende. */
  chase?: string;
}

export const ASKS_PAGE_SIZE = 50;

export interface AskQuery {
  /** Mês do prazo. */
  month: string;
  clientId?: string;
  /** Um pedido só, em todos os clientes. */
  title?: string;
  group?: AskGroup;
  page: number;
  /** Quem atende recebe a cobrança pronta: ela leva o celular do cliente. */
  chase: boolean;
}

export interface AskPage {
  rows: AskRow[];
  total: number;
  page: number;
  /** Do mês, com os filtros de cliente e de pedido. */
  counts: Record<AskGroup, number>;
  /** Pedidos do mês, para o filtro. */
  titles: string[];
  /** O mês tem algum pedido, sem contar os filtros. */
  any: boolean;
}

async function rowsOf(scope: PortalScope, home: AppHome, asks: readonly AppAsk[], chase: boolean): Promise<AskRow[]> {
  const found = await getManyOwn<DriveFile>(COLLECTIONS.partnerFiles, scope, asks.flatMap((a) => a.fileIds));
  const files = new Map(found.filter((f) => f.status === "ativo" && !home.hidden.includes(f.folder)).map((f) => [f.id, f]));
  const clients = new Map(home.clients.map((c) => [c.id, c]));
  const records = new Map(home.records.map((c) => [c.id, c]));
  return asks.map((a) => {
    const to = chase ? contactFor(home, a, records.get(a.clientId)) : null;
    const access = clients.get(a.clientId)?.access ?? "sem";
    return {
      id: a.id,
      clientId: a.clientId,
      clientName: clients.get(a.clientId)?.name ?? "Cliente",
      access,
      title: a.title,
      name: askName(a),
      note: a.note,
      folder: a.folder,
      folderLabel: folderLabel(a.folder, home.own),
      dueDate: a.dueDate,
      state: askState(a, home.today),
      returned: a.returned,
      answer: a.answer,
      reason: a.reason,
      closedByClient: a.closedByClient,
      closedAt: a.closedAt,
      closedByName: a.closedByName,
      files: a.fileIds.flatMap((id) => {
        const f = files.get(id);
        return f?.clientId === a.clientId ? [{ id, name: f.name }] : [];
      }),
      sent: a.fileIds.length,
      repeats: Boolean(a.ruleId),
      log: a.log,
      chase: to && a.status === "aberto" && access !== "inativo" && home.app && home.base ? whatsappMessageHref(to.phone, askMessage({ appName: home.app.name, personName: to.name, url: `${home.base}${appPath(home.app.slug, `/enviar/${a.id}`)}`, today: home.today }, a)) : undefined,
    };
  });
}

/** Pedidos com prazo no mês; no mês atual, também os que ficaram em aberto dos anteriores. */
export async function listAsks(scope: PortalScope, home: AppHome, query: AskQuery): Promise<AskPage> {
  const current = monthOf(home.today) === query.month;
  const [ofMonth, open] = await Promise.all([
    listOwn<AppAsk>(COLLECTIONS.partnerAppAsks, scope, [["month", "==", query.month], ...outside(home.hidden)]),
    current ? listOwn<AppAsk>(COLLECTIONS.partnerAppAsks, scope, [["status", "==", "aberto"], ["month", "!=", query.month], ...outside(home.hidden)]) : [],
  ]);
  const live = stillOpenFor(home.clients, query.clientId);
  const all = [...ofMonth, ...open.filter((a) => a.month < query.month)].filter((a) => a.status !== "aberto" || live(a.clientId));
  const filtered = all.filter((a) => (!query.clientId || a.clientId === query.clientId) && (!query.title || a.title === query.title));
  const shown = sortAsks(
    filtered.filter((a) => !query.group || askGroup(a, home.today) === query.group),
    home.today,
  );
  const page = Math.min(Math.max(1, Math.trunc(query.page)), Math.max(1, Math.ceil(shown.length / ASKS_PAGE_SIZE)));
  return {
    rows: await rowsOf(scope, home, shown.slice((page - 1) * ASKS_PAGE_SIZE, page * ASKS_PAGE_SIZE), query.chase),
    total: shown.length,
    page,
    counts: Object.fromEntries(ASK_GROUPS.map((g) => [g, filtered.filter((a) => askGroup(a, home.today) === g).length])) as Record<AskGroup, number>,
    titles: [...new Set(all.map((a) => a.title))].sort((a, b) => a.localeCompare(b, "pt-BR")),
    any: all.length > 0,
  };
}

/** Um pedido só, para o link do aviso: ele pode não estar na página nem no mês abertos. */
export async function getAskRow(scope: PortalScope, home: AppHome, id: string, chase: boolean): Promise<AskRow | null> {
  const ask = await getOwn<AppAsk>(COLLECTIONS.partnerAppAsks, scope, id);
  return ask && !home.hidden.includes(ask.folder) ? (await rowsOf(scope, home, [ask], chase))[0] : null;
}

// ---------------------------------------------------------------------------
// Que se repetem
// ---------------------------------------------------------------------------

/** Cliente na escolha de quem recebe a regra. */
export interface AskRuleClient {
  id: string;
  name: string;
  status: "ativo";
  taxRegime?: TaxRegime;
  tags?: string[];
  access: ClientAccess;
}

export interface AskRuleView extends AskRule {
  folderLabel: string;
  /** Clientes que entram na regra e, deles, os que têm alguém no app. */
  clientCount: number;
  reached: number;
  /** Próximo prazo. */
  next?: string;
}

export interface AskRuleSettings {
  rules: AskRuleView[];
  /** Pedidos prontos que o escritório ainda não tem, com quantos clientes entrariam hoje. */
  starters: { key: string; clients: number }[];
  clients: AskRuleClient[];
  tags: string[];
}

export async function getAskRules(scope: PortalScope, home: AppHome): Promise<AskRuleSettings> {
  const rules = (await listOwn<AskRule>(COLLECTIONS.partnerAppAskRules, scope)).filter((r) => !home.hidden.includes(r.folder));
  const access = new Map(home.clients.map((c) => [c.id, c.access]));
  const active = home.records.filter((c) => c.status === "ativo");
  const have = new Set(rules.map((r) => r.starterKey));
  return {
    rules: rules
      .map((r) => {
        const inside = audienceOf(r.audience, active);
        const reached = reachedClients(home, r.folder);
        return { ...r, folderLabel: folderLabel(r.folder, home.own), clientCount: inside.length, reached: inside.filter((c) => reached.has(c.id)).length, next: nextOccurrences({ recurrence: r.recurrence, due: r.due, goalDays: 0 }, home.today, 1)[0]?.dueDate };
      })
      .sort((a, b) => a.title.localeCompare(b.title, "pt-BR")),
    starters: ASK_STARTERS.filter((s) => !have.has(s.key)).map((s) => ({ key: s.key, clients: audienceOf({ mode: "filtro", regimes: s.regimes ?? [], tags: s.tags ?? [], clientIds: [] }, active).length })),
    clients: active.map((c): AskRuleClient => ({ id: c.id, name: c.tradeName, status: "ativo", taxRegime: c.taxRegime, tags: c.tags, access: access.get(c.id) ?? "sem" })).sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
    tags: tagsInUse(home.records),
  };
}
