import "server-only";
/**
 * Leitura da tela Marketing e Captação (/marketing, referência 01): indicadores com variação vs. o
 * período anterior, origem e desempenho por canal, caixa de entrada de leads com a última interação,
 * automações de captação e a lista de prospecção ativa em destaque. Tudo agregado em memória a partir
 * das coleções da organização.
 *
 * Autorização: a página passa o escopo da tela marketing.visao-geral (leads pelo dono, com a fila sem dono para quem
 * distribui; campanhas pelo dono; prospecção pelo dono da lista ou do contato) e se a seção de automações
 * (marketing.visao-geral.automacoes.ver) está liberada — sem ela as regras nem são lidas.
 */

export interface WorkspaceAccess {
  leads: LeadAccess;
  /** Seção "Automações de captação" liberada. */
  automations: boolean;
}

const FULL_ACCESS: WorkspaceAccess = { leads: { scope: FULL_SCOPE, pool: true }, automations: true };
import { list } from "@/server/db";
import { can } from "@/server/auth/permissions";
import { eventTypeLabel } from "@/domain/event-labels";
import { COLLECTIONS, type AutomationRule, type Campaign, type Communication, type CurrentUser, type DomainEvent, type LeadSource, type Product, type Prospect, type ProspectList, type User } from "@/domain/types";
import { dateKey } from "@/lib/format";
import { costPerLead, inPeriod, leadsHref, periodRange, previousPeriodRange, previousRangeLabel, type PeriodKey, type UserOption } from "@/components/marketing/marketing-model";
import type { CaptureAutomation, InboxLead, LastInteraction, MarketingWorkspace, ProspectHighlight, SourcePerformance } from "@/components/marketing/workspace-model";
import { campaignSpendInPeriod, loadEnrichedLeads } from "./queries";
import { FULL_SCOPE, campaignInScope, prospectInScope, prospectListInScope, leadInScope, type LeadAccess } from "./access";

const DAY_MS = 86_400_000;

/** Lead já passado para Vendas: qualificado (a oportunidade nasce na qualificação) ou convertido (venda ganha). */
const PASSED_TO_SALES = new Set(["qualificado", "convertido"]);

/** Gatilhos que caracterizam uma automação de captação. */
const CAPTURE_EVENTS = new Set(["lead.created", "lead.updated", "lead.qualified", "lead.disqualified", "lead.contacted", "whatsapp.message.received", "email.received", "conversation.message.received", "prospect.contacted"]);
const ACTION_LABELS: Record<AutomationRule["actions"][number]["type"], string> = {
  criar_tarefa: "Criar tarefa",
  notificar: "Notificar",
  mudar_status: "Mudar status",
  iniciar_sla: "Iniciar SLA",
  criar_handoff: "Distribuir para vendas",
  criar_plano_sucesso: "Plano de sucesso",
  webhook: "Webhook",
};

function isCaptureRule(rule: AutomationRule): boolean {
  const t = rule.trigger;
  if (t.type === "evento") return Boolean(t.eventType && CAPTURE_EVENTS.has(t.eventType));
  return t.entity === "lead" || Boolean(t.sweep && t.sweep.includes("lead"));
}

function toAutomation(rule: AutomationRule): CaptureAutomation {
  const t = rule.trigger;
  const triggerLabel = t.type === "evento" ? (t.eventType ? eventTypeLabel(t.eventType) : "Evento") : "Varredura de leads";
  const actions = Array.from(new Set(rule.actions.map((a) => ACTION_LABELS[a.type] ?? a.type)));
  return { id: rule.id, name: rule.name, description: rule.description, triggerLabel, flow: `${triggerLabel} → ${actions.join(", ") || "sem ação"}`, active: rule.active, runCount: rule.runCount ?? 0 };
}

const COMM_CHANNEL: Record<Communication["channel"], LastInteraction["channel"]> = { whatsapp: "whatsapp", voip: "ligacao", email: "email", interno: "outro", instagram: "outro", messenger: "outro", telegram: "outro", chat: "outro" };

export async function getMarketingWorkspace(user: CurrentUser, period: PeriodKey, access: WorkspaceAccess = FULL_ACCESS): Promise<MarketingWorkspace> {
  const range = periodRange(period);
  // Mês e ano em andamento comparam com o mesmo trecho do anterior; janelas móveis, com os N dias antes.
  const prev = previousPeriodRange(range);
  const today = dateKey(new Date());
  const scope = access.leads.scope;
  const [allLeads, sources, allCampaigns, communications, contactEvents, rules, allLists, allProspects, users, products] = await Promise.all([
    loadEnrichedLeads(),
    list<LeadSource>(COLLECTIONS.leadSources),
    list<Campaign>(COLLECTIONS.campaigns),
    list<Communication>(COLLECTIONS.communications, { where: [["entityType", "==", "lead"]] }),
    list<DomainEvent>(COLLECTIONS.events, { where: [["type", "==", "lead.contacted"]] }),
    access.automations ? list<AutomationRule>(COLLECTIONS.automationRules) : Promise.resolve([] as AutomationRule[]),
    list<ProspectList>(COLLECTIONS.prospectLists),
    list<Prospect>(COLLECTIONS.prospects),
    list<User>(COLLECTIONS.users),
    list<Product>(COLLECTIONS.products),
  ]);
  const leads = allLeads.filter((l) => leadInScope(access.leads, l));
  const campaigns = allCampaigns.filter((c) => campaignInScope(scope, c));
  const listById = new Map(allLists.map((l) => [l.id, l]));
  const prospects = allProspects.filter((p) => prospectInScope(scope, p, listById.get(p.listId)));
  const allByList = new Map<string, Prospect[]>();
  for (const p of allProspects) allByList.set(p.listId, [...(allByList.get(p.listId) ?? []), p]);
  const lists = allLists.filter((l) => prospectListInScope(scope, l, allByList.get(l.id) ?? []));
  const userById = new Map(users.map((u) => [u.id, u]));
  const productName = new Map(products.map((p) => [p.id, p.name]));
  const live = leads.filter((l) => !l.duplicateOfId);

  // -------------------------------------------------------------------------
  // Indicadores (período atual x anterior)
  // -------------------------------------------------------------------------
  const metrics = (r: { startKey: string; endKey: string }) => {
    // Captados: todo lead criado no período, de qualquer origem e com os marcados como duplicados. É a lista que o
    // cartão abre (a lista de leads mostra os duplicados), a dos gráficos da tela e a regra do motor (leads_captados).
    const captured = leads.filter((l) => inPeriod(l.createdAt, r));
    const qualified = live.filter((l) => inPeriod(l.qualifiedAt, r));
    // Mesmo critério do drill-down (status qualificado ou convertido): a qualificação é que cria a oportunidade.
    const converted = captured.filter((l) => PASSED_TO_SALES.has(l.status));
    const spend = campaigns.reduce((s, c) => s + campaignSpendInPeriod(c, r.startKey, r.endKey, today), 0);
    // Investimento por lead: a regra do indicador cpl do motor (investimento em campanhas ÷ todos os leads captados).
    const cpl = costPerLead(spend, captured.length);
    return {
      captured: captured.length,
      qualified: qualified.length,
      cpl: cpl.value,
      cplBase: { spend: cpl.spend, leads: cpl.leads },
      converted: converted.length,
      conversion: captured.length > 0 ? converted.length / captured.length : null,
    };
  };
  const cur = metrics(range);
  const before = metrics(prev);

  // -------------------------------------------------------------------------
  // Desempenho por canal: investimento das campanhas rateado pelos leads de cada origem.
  // -------------------------------------------------------------------------
  const capturedNow = live.filter((l) => inPeriod(l.createdAt, range));
  const spendBySource = new Map<string, number>();
  for (const c of campaigns) {
    const spend = campaignSpendInPeriod(c, range.startKey, range.endKey, today);
    if (spend <= 0) continue;
    const campaignLeads = capturedNow.filter((l) => l.campaignId === c.id);
    if (campaignLeads.length === 0) continue;
    for (const l of campaignLeads) spendBySource.set(l.origin, (spendBySource.get(l.origin) ?? 0) + spend / campaignLeads.length);
  }
  const sourcePerf: SourcePerformance[] = sources
    .filter((s) => s.active !== false)
    .map((s) => {
      const mine = capturedNow.filter((l) => l.origin === s.key);
      const qualified = mine.filter((l) => Boolean(l.qualifiedAt)).length;
      const spend = spendBySource.get(s.key) ?? 0;
      return {
        key: s.key,
        name: s.name,
        channel: s.channel,
        leads: mine.length,
        qualified,
        qualificationRate: mine.length > 0 ? qualified / mine.length : null,
        spend,
        cpl: spend > 0 && mine.length > 0 ? spend / mine.length : null,
        href: leadsHref({ period, origin: s.key }),
      };
    })
    .sort((a, b) => b.leads - a.leads || a.name.localeCompare(b.name, "pt-BR"));

  // -------------------------------------------------------------------------
  // Caixa de entrada: última interação (contato registrado ou mensagem) por lead.
  // -------------------------------------------------------------------------
  const lastByLead = new Map<string, LastInteraction>();
  const consider = (leadId: string | undefined, item: LastInteraction) => {
    if (!leadId) return;
    const current = lastByLead.get(leadId);
    if (!current || current.at < item.at) lastByLead.set(leadId, item);
  };
  for (const c of communications) consider(c.entityId, { at: c.createdAt, channel: COMM_CHANNEL[c.channel], direction: c.direction, text: c.body });
  for (const e of contactEvents) {
    if (e.entityType !== "lead") continue;
    const ch = String(e.payload?.channel ?? "");
    consider(e.entityId, { at: e.occurredAt, channel: ch === "whatsapp" ? "whatsapp" : ch === "ligacao" ? "ligacao" : ch === "email" ? "email" : "outro", direction: "saida", text: e.description });
  }
  const sourceChannel = new Map(sources.map((s) => [s.key, s.channel]));
  const dayAgo = new Date(Date.now() - DAY_MS).toISOString();
  const inbox: InboxLead[] = live
    .map((l) => {
      const last = lastByLead.get(l.id);
      const recentAt = [l.createdAt, l.lastContactAt, last?.at].filter(Boolean).sort().pop() ?? l.createdAt;
      return {
        ...l,
        originChannel: sourceChannel.get(l.origin) ?? "manual",
        lastInteraction: last,
        recent: recentAt >= dayAgo,
        awaitingReply: last?.direction === "entrada",
        productNames: (l.productInterestIds ?? []).map((id) => productName.get(id)).filter((n): n is string => Boolean(n)),
      };
    })
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));

  // -------------------------------------------------------------------------
  // Prospecção ativa em destaque: a lista ativa com mais contatos.
  // -------------------------------------------------------------------------
  const active = lists.filter((l) => l.status === "ativa");
  const byList = new Map<string, Prospect[]>();
  for (const p of prospects) byList.set(p.listId, [...(byList.get(p.listId) ?? []), p]);
  const main = [...active].sort((a, b) => (byList.get(b.id)?.length ?? 0) - (byList.get(a.id)?.length ?? 0))[0];
  let prospect: ProspectHighlight | null = null;
  if (main) {
    const ps = byList.get(main.id) ?? [];
    const worked = ps.filter((p) => (p.attempts ?? 0) > 0 || p.status !== "novo").length;
    const ownerIds = Array.from(new Set([main.ownerId, ...ps.map((p) => p.ownerId)].filter((id): id is string => Boolean(id))));
    prospect = {
      id: main.id,
      name: main.name,
      status: main.status,
      segment: main.segment,
      objective: main.objective,
      startDate: main.startDate,
      endDate: main.endDate,
      optOut: main.optOut,
      contacts: ps.length,
      worked,
      interested: ps.filter((p) => p.status === "respondeu").length,
      // Reunião = interessado com próxima ação agendada ou contato que virou oportunidade.
      meetings: ps.filter((p) => (p.status === "respondeu" && Boolean(p.nextActionAt)) || Boolean(p.opportunityId)).length,
      conversions: ps.filter((p) => p.status === "convertido").length,
      progress: ps.length > 0 ? Math.round((worked / ps.length) * 100) : 0,
      owners: ownerIds
        .map((id) => userById.get(id))
        .filter((u): u is User => Boolean(u))
        .map((u) => ({ id: u.id, name: u.name, avatarUrl: u.avatarUrl, jobTitle: u.jobTitle })),
    };
  }

  const sellers: UserOption[] = users
    .filter((u) => u.active !== false && u.departmentId === "vendas")
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
    .map((u) => ({ id: u.id, name: u.name, avatarUrl: u.avatarUrl, departmentId: u.departmentId }));

  return {
    range,
    previousLabel: previousRangeLabel(range, prev),
    captured: { value: cur.captured, previous: before.captured },
    qualified: { value: cur.qualified, previous: before.qualified },
    cpl: { value: cur.cpl, previous: before.cpl },
    cplBase: cur.cplBase,
    conversion: { value: cur.conversion, previous: before.conversion },
    conversionBase: { converted: cur.converted, captured: cur.captured },
    hrefs: {
      captured: leadsHref({ period, sort: "data" }),
      qualified: leadsHref({ period, dateField: "qualificacao" }),
      // O divisor do investimento por lead são os leads captados: a mesma lista do cartão "Leads captados".
      cpl: leadsHref({ period, sort: "data" }),
      conversion: leadsHref({ period, status: ["qualificado", "convertido"] }),
    },
    sources: sourcePerf,
    inbox,
    automations: rules.filter(isCaptureRule).map(toAutomation).sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, "pt-BR")),
    canToggleAutomations: access.automations && can(user, "admin.automacoes.ativar"),
    prospect,
    otherActiveLists: Math.max(0, active.length - 1),
    sellers,
  };
}
