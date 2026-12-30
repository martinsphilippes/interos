import "server-only";
/**
 * Varreduras nativas do motor de automações: funções nomeadas e registradas em `SWEEPS`, chamadas
 * pelo scheduler (runSweeps) conforme a frequência de cada uma. Reaproveitam os serviços dos módulos
 * sempre que existem (vendas, CS, suporte) e gravam também os campos de controle que esses módulos já
 * usam em `settings/sweeps` (followupLastRunAt, csHealthLastRunAt, csRenewalsLastRunAt,
 * supportSlaLastRunAt), para que as telas não repitam a mesma varredura logo em seguida.
 *
 * Os serviços são importados dinamicamente: evitam ciclo de módulos com o registro de handlers.
 */
import { create, getManyByIds, list, update } from "@/server/db";
import { emitEvent } from "@/server/events";
import { notify } from "@/server/notifications";
import { computeSlaState } from "@/server/sla";
import { createTaskInternal, nextOccurrenceDueAt } from "@/server/tasks/service";
import { dateKey, formatDate, formatDateKey, formatDateTime } from "@/lib/format";
import {
  COLLECTIONS,
  type Client,
  type CsAccount,
  type ImplementationProject,
  type Lead,
  type Notification,
  type Opportunity,
  type Settings,
  type SlaInstance,
  type Task,
  type WorkflowStep,
} from "@/domain/types";
import { AUTOMATION_ACTOR, cachedUsers, managerOf } from "./actions-registry";
import type { SweepKey } from "./schemas";

export interface SweepOutcome {
  summary: string;
  data: Record<string, unknown>;
}

export interface SweepContext {
  /** Limite da execução inteira (epoch ms): varreduras pesadas param de aplicar e deixam o resto para a próxima. */
  deadline?: number;
}

type SweepFn = (now: Date, ctx?: SweepContext) => Promise<SweepOutcome>;

/**
 * Prazo próprio de uma varredura pesada do Financeiro: metade do que resta da rodada, com um mínimo garantido mesmo
 * quando as anteriores gastaram o prazo comum (a rota tem 300 s). Assim nenhuma deixa as seguintes sem tempo.
 */
const shareOfRun = (ctx: SweepContext | undefined, minMs: number) => (ctx?.deadline === undefined ? undefined : Date.now() + Math.max(minMs, (ctx.deadline - Date.now()) / 2));

const DAY_MS = 86_400_000;
const OPEN_TASK = new Set<Task["status"]>(["aberta", "em_andamento", "aguardando"]);

// ---------------------------------------------------------------------------
// settings/sweeps
// ---------------------------------------------------------------------------

export async function readSweepsSetting(): Promise<Settings | null> {
  const docs = await list<Settings>(COLLECTIONS.settings, { where: [["key", "==", "sweeps"]] });
  return docs[0] ?? null;
}

/** Mescla campos em settings/sweeps.value (merge profundo do Firestore). */
export async function mergeSweepsSetting(patch: Record<string, unknown>): Promise<void> {
  const doc = await readSweepsSetting();
  if (doc) await update<Settings>(COLLECTIONS.settings, doc.id, { value: patch });
  else await create<Settings>(COLLECTIONS.settings, { key: "sweeps", value: patch, description: "Última execução das varreduras automáticas." }, "setting_sweeps");
}

// ---------------------------------------------------------------------------
// sla_alerts: todas as instâncias em andamento, de qualquer tipo
// ---------------------------------------------------------------------------

interface SlaTarget {
  open: boolean;
  label: string;
  href: string;
  entity: { type: string; id: string };
  ownerId?: string;
  clientId?: string;
}

async function slaAlerts(now: Date): Promise<SweepOutcome> {
  // Chamados: o serviço do Suporte continua sendo a fonte (mesmas marcas alertedRisk/alertedBreach).
  const support = await import("@/server/support/service");
  const tickets = await support.checkSlaAlerts(now);
  await mergeSweepsSetting({ supportSlaLastRunAt: tickets.ranAt, supportSlaLastResult: tickets });

  const running = (await list<SlaInstance>(COLLECTIONS.slaInstances, { where: [["status", "==", "em_andamento"]] })).filter((s) => s.entityType !== "chamado" && !s.supersededBy);
  const idsOf = (type: SlaInstance["entityType"]) => running.filter((s) => s.entityType === type).map((s) => s.entityId);
  const [tasks, steps, projects, opps, accounts] = await Promise.all([
    getManyByIds<Task>(COLLECTIONS.tasks, idsOf("tarefa")),
    getManyByIds<WorkflowStep>(COLLECTIONS.workflowSteps, idsOf("workflow_step")),
    getManyByIds<ImplementationProject>(COLLECTIONS.implementationProjects, idsOf("projeto")),
    getManyByIds<Opportunity>(COLLECTIONS.opportunities, idsOf("oportunidade")),
    getManyByIds<CsAccount>(COLLECTIONS.csAccounts, idsOf("cs")),
  ]);
  const clientIds = [...running.map((s) => s.clientId ?? ""), ...Array.from(projects.values()).map((p) => p.clientId), ...Array.from(opps.values()).map((o) => o.clientId)];
  const clients = await getManyByIds<Client>(COLLECTIONS.clients, clientIds);
  const clientName = (id: string | undefined) => (id ? (clients.get(id)?.tradeName ?? "cliente") : "");

  const target = (sla: SlaInstance): SlaTarget | null => {
    switch (sla.entityType) {
      case "tarefa": {
        const t = tasks.get(sla.entityId);
        return t ? { open: OPEN_TASK.has(t.status) && t.slaInstanceId === sla.id, label: `tarefa "${t.title}"`, href: `/tarefas?tarefa=${t.id}`, entity: { type: "task", id: t.id }, ownerId: sla.ownerId ?? t.assigneeId, clientId: t.clientId } : null;
      }
      case "workflow_step": {
        const s = steps.get(sla.entityId);
        const open = Boolean(s && s.status !== "concluida" && s.status !== "pulada" && (!s.slaInstanceId || s.slaInstanceId === sla.id));
        return s ? { open, label: `etapa ${s.stageName} — ${s.clientName}`, href: `/workflow?etapa=${s.id}`, entity: { type: "workflow_step", id: s.id }, ownerId: sla.ownerId ?? s.assigneeId, clientId: s.clientId } : null;
      }
      case "projeto": {
        const p = projects.get(sla.entityId);
        return p ? { open: p.status !== "concluida" && p.status !== "cancelada", label: `implantação ${p.name} — ${clientName(p.clientId)}`, href: `/implantacao/${p.id}`, entity: { type: "project", id: p.id }, ownerId: sla.ownerId ?? p.ownerId, clientId: p.clientId } : null;
      }
      case "oportunidade": {
        const o = opps.get(sla.entityId);
        return o ? { open: o.stage !== "ganho" && o.stage !== "perdido", label: `oportunidade ${o.title}`, href: `/vendas/oportunidades?oportunidade=${o.id}`, entity: { type: "opportunity", id: o.id }, ownerId: sla.ownerId ?? o.ownerId, clientId: o.clientId } : null;
      }
      case "cs": {
        const a = accounts.get(sla.entityId);
        const clientId = a?.clientId ?? sla.clientId;
        return clientId ? { open: true, label: `conta de CS — ${clientName(clientId)}`, href: `/clientes/${clientId}?aba=cs`, entity: { type: "cs_account", id: a?.id ?? sla.entityId }, ownerId: sla.ownerId ?? a?.ownerId, clientId } : null;
      }
      default:
        return null;
    }
  };

  let atRisk = 0;
  let breached = 0;
  for (const sla of running) {
    const t = target(sla);
    if (!t || !t.open) continue;
    const view = computeSlaState(sla, now);
    const payload = { ownerId: t.ownerId ?? null, href: t.href, entityType: sla.entityType, entityId: sla.entityId, slaInstanceId: sla.id, dueAt: sla.dueAt, consumedPct: Math.round(view.consumedPct) };
    if (view.state === "violado" && !sla.alertedBreach) {
      await update<SlaInstance>(COLLECTIONS.slaInstances, sla.id, { alertedBreach: true, alertedRisk: true, breachedAt: sla.breachedAt ?? sla.dueAt });
      await emitEvent({
        type: "sla.breached",
        actor: AUTOMATION_ACTOR,
        clientId: t.clientId,
        entity: t.entity,
        title: `SLA violado: ${t.label}`,
        description: `${sla.ruleName} · prazo ${formatDateTime(sla.dueAt)}`,
        department: sla.department,
        payload,
      });
      breached += 1;
    } else if (view.state === "em_risco" && !sla.alertedRisk) {
      await update<SlaInstance>(COLLECTIONS.slaInstances, sla.id, { alertedRisk: true });
      await emitEvent({
        type: "sla.at_risk",
        actor: AUTOMATION_ACTOR,
        clientId: t.clientId,
        entity: t.entity,
        title: `SLA em risco: ${t.label}`,
        description: `${sla.ruleName} · ${Math.round(view.consumedPct)}% do prazo consumido · vence ${formatDateTime(sla.dueAt)}`,
        department: sla.department,
        payload,
        timeline: false,
      });
      atRisk += 1;
    }
  }
  return {
    summary: `Chamados: ${tickets.atRisk} em risco, ${tickets.breached} violado(s) · Demais: ${atRisk} em risco, ${breached} violado(s) em ${running.length} SLA(s) ativo(s)`,
    data: { ticketsScanned: tickets.scanned, ticketsAtRisk: tickets.atRisk, ticketsBreached: tickets.breached, scanned: running.length, atRisk, breached },
  };
}

// ---------------------------------------------------------------------------
// Vendas
// ---------------------------------------------------------------------------

async function followupVendas(): Promise<SweepOutcome> {
  const sales = await import("@/server/sales/service");
  const r = await sales.detectStalledOpportunities(AUTOMATION_ACTOR);
  return { summary: `${r.scanned} oportunidade(s) abertas · ${r.followupTasksCreated} follow-up(s) criado(s) · ${r.stalledFlagged} parada(s) sinalizada(s)`, data: { ...r } };
}

/** Já recebeu hoje uma notificação com este prefixo de título? */
async function notifiedToday(userIds: string[], titlePrefix: string, now: Date, entityId?: string): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const today = dateKey(now);
  const items = entityId
    ? await list<Notification>(COLLECTIONS.notifications, { where: [["entityId", "==", entityId]] })
    : await list<Notification>(COLLECTIONS.notifications, { where: [["userId", "in", userIds]] });
  return new Set(items.filter((n) => n.title.startsWith(titlePrefix) && dateKey(n.createdAt) === today).map((n) => n.userId));
}

async function oportunidadesParadas(now: Date): Promise<SweepOutcome> {
  const sales = await import("@/server/sales/service");
  const [settings, opps, users, managerId] = await Promise.all([sales.getOpportunitySettings(), list<Opportunity>(COLLECTIONS.opportunities), cachedUsers(), managerOf("vendas")]);
  const limit = new Date(now.getTime() - settings.diasSemMovimentoParaParada * DAY_MS).toISOString();
  const byOwner = new Map<string, { stalled: number; noNext: number }>();
  for (const o of opps) {
    if (sales.isClosed(o)) continue;
    const stalled = o.lastActivityAt < limit;
    const noNext = !o.nextActionAt;
    if (!stalled && !noNext) continue;
    const entry = byOwner.get(o.ownerId) ?? { stalled: 0, noNext: 0 };
    if (stalled) entry.stalled += 1;
    if (noNext) entry.noNext += 1;
    byOwner.set(o.ownerId, entry);
  }
  const prefix = "Resumo do pipeline";
  const owners = Array.from(byOwner.keys()).filter((id) => users.get(id)?.active !== false && users.has(id));
  const already = await notifiedToday([...owners, ...(managerId ? [managerId] : [])], prefix, now);
  let sent = 0;
  const describe = (e: { stalled: number; noNext: number }) => `${e.stalled} parada(s) há mais de ${settings.diasSemMovimentoParaParada} dias · ${e.noNext} sem próxima ação`;
  for (const ownerId of owners) {
    if (already.has(ownerId)) continue;
    await notify({ userIds: [ownerId], kind: "atencao", title: `${prefix}: oportunidades que precisam de atenção`, body: describe(byOwner.get(ownerId)!), href: "/vendas/oportunidades" });
    sent += 1;
  }
  if (managerId && owners.length > 0 && !already.has(managerId)) {
    const lines = owners.map((id) => `${users.get(id)?.name ?? id}: ${describe(byOwner.get(id)!)}`);
    await notify({ userIds: [managerId], kind: "informativa", title: `${prefix} da equipe`, body: lines.join("\n"), href: "/vendas/pipeline" });
    sent += 1;
  }
  const totals = Array.from(byOwner.values()).reduce((acc, e) => ({ stalled: acc.stalled + e.stalled, noNext: acc.noNext + e.noNext }), { stalled: 0, noNext: 0 });
  return { summary: `${totals.stalled} parada(s) · ${totals.noNext} sem próxima ação · ${sent} resumo(s) enviado(s)`, data: { ...totals, notified: sent, sellers: owners.length } };
}

// ---------------------------------------------------------------------------
// Marketing
// ---------------------------------------------------------------------------

async function leadsSemContato24h(now: Date): Promise<SweepOutcome> {
  const limit = new Date(now.getTime() - DAY_MS).toISOString();
  const [leads, leadTasks, users, managerId] = await Promise.all([
    list<Lead>(COLLECTIONS.leads, { where: [["status", "==", "novo"]] }),
    list<Task>(COLLECTIONS.tasks, { where: [["processType", "==", "lead"]] }),
    cachedUsers(),
    managerOf("marketing"),
  ]);
  const pending = leads.filter((l) => !l.lastContactAt && l.createdAt < limit && !l.duplicateOfId);
  const withTask = new Set(leadTasks.filter((t) => OPEN_TASK.has(t.status) && t.tags.includes("sem-contato-24h")).map((t) => t.processId));
  let created = 0;
  for (const lead of pending) {
    if (withTask.has(lead.id)) continue;
    const owner = lead.ownerId ? users.get(lead.ownerId) : undefined;
    const assigneeId = owner && owner.active !== false ? owner.id : managerId;
    const hours = Math.floor((now.getTime() - new Date(lead.createdAt).getTime()) / 3_600_000);
    await createTaskInternal(
      {
        title: `Primeiro contato pendente: ${lead.name}${lead.company ? ` (${lead.company})` : ""}`,
        description: `Lead captado em ${formatDateTime(lead.createdAt)} via ${lead.origin} (score ${lead.score}, ${lead.temperature}) está há ${hours}h sem contato registrado. Faça o primeiro contato e registre o resultado no lead.`,
        clientId: lead.clientId,
        assigneeId,
        departmentId: (assigneeId ? users.get(assigneeId)?.departmentId : undefined) ?? "marketing",
        priority: lead.temperature === "quente" ? "critica" : "alta",
        dueAt: new Date(now.getTime() + 4 * 3_600_000).toISOString(),
        processType: "lead",
        processId: lead.id,
        origin: "automacao",
        tags: ["marketing", "sem-contato-24h"],
      },
      AUTOMATION_ACTOR,
    );
    created += 1;
  }
  return { summary: `${pending.length} lead(s) sem contato há mais de 24h · ${created} tarefa(s) criada(s)`, data: { pending: pending.length, tasksCreated: created } };
}

// ---------------------------------------------------------------------------
// Customer Success
// ---------------------------------------------------------------------------

async function renovacoes(now: Date): Promise<SweepOutcome> {
  const cs = await import("@/server/cs/service");
  const r = await cs.ensureRenewals(AUTOMATION_ACTOR);
  await mergeSweepsSetting({ csRenewalsLastRunAt: r.ranAt, csRenewalsLastResult: r });
  // Renovação automática (D26): contratos com autoRenew na janela de aviso renovam por aditivo (Financeiro).
  const { autoRenewContracts } = await import("@/server/finance/renewals");
  const auto = await autoRenewContracts(now);
  return {
    summary: `${r.created} renovação(ões) criada(s) · ${r.dueEmitted} aviso(s) de renovação próxima · automáticas: ${auto.candidates} candidato(s), ${auto.renewed} renovado(s)${auto.indexPending ? ` (${auto.indexPending} aguardando o índice do período)` : ""}${auto.errors.length ? ` · ${auto.errors.length} erro(s)` : ""}`,
    data: { ...r, autoRenew: auto },
  };
}

/** Reajuste anual dos contratos na data-base (src/server/finance/readjustments.ts). */
async function reajustesContratos(now: Date, ctx?: SweepContext): Promise<SweepOutcome> {
  const { runContractReadjustments } = await import("@/server/finance/readjustments");
  const r = await runContractReadjustments(now, { deadline: ctx?.deadline });
  return {
    summary: `${r.contracts} contrato(s) com reajuste · ${r.applied} reajustado(s) · ${r.held} sem aumento (índice ≤ 0) · ${r.waiting} aguardando o índice · ${r.notices} prévia(s) enviada(s) · ${r.lateTasks} tarefa(s) de reajuste atrasado${r.deferred ? ` · ${r.deferred} para a próxima rotina (limite de tempo)` : ""}${r.errors.length ? ` · ${r.errors.length} erro(s)` : ""}`,
    data: { ...r, errors: r.errors.slice(0, 20) },
  };
}

/** Índices de reajuste: meses novos no Banco Central/IPEA (src/server/finance-registry/indices.ts). */
async function indicesReajuste(now: Date): Promise<SweepOutcome> {
  const { refreshReadjustmentIndices } = await import("@/server/finance-registry/indices");
  const r = await refreshReadjustmentIndices({ now });
  const fetched = r.items.filter((i) => i.status !== "em_dia" && i.status !== "manual");
  const detail = r.items
    .filter((i) => i.status === "atualizado" || i.status === "erro")
    .map((i) => (i.status === "erro" ? `${i.name}: ${i.error}` : `${i.name}: ${i.newMonths.length} mês(es) novo(s)`))
    .join(" · ");
  return {
    summary: `${r.items.length} índice(s) · ${fetched.length} consultado(s) na fonte · ${r.updated} com mês novo · ${r.errors} com erro${detail ? ` — ${detail}` : ""}`,
    data: { items: r.items.map((i) => ({ id: i.id, status: i.status, newMonths: i.newMonths, revisedMonths: i.revisedMonths, error: i.error })) },
  };
}

async function saudeClientes(): Promise<SweepOutcome> {
  const cs = await import("@/server/cs/service");
  const r = await cs.recalculateAllHealth(AUTOMATION_ACTOR);
  await mergeSweepsSetting({ csHealthLastRunAt: r.ranAt, csHealthLastResult: r });
  return { summary: `${r.count} cliente(s) recalculado(s) · ${r.changed} mudança(s) de nível · ${r.risk} em risco`, data: { ...r } };
}

// ---------------------------------------------------------------------------
// Implantação
// ---------------------------------------------------------------------------

async function implantacoesAtrasadas(now: Date): Promise<SweepOutcome> {
  const nowIso = now.toISOString();
  const projects = (await list<ImplementationProject>(COLLECTIONS.implementationProjects)).filter((p) => p.status !== "concluida" && p.status !== "cancelada" && p.dueDate < nowIso);
  const [clients, users, managerId] = await Promise.all([getManyByIds<Client>(COLLECTIONS.clients, projects.map((p) => p.clientId)), cachedUsers(), managerOf("implantacao")]);
  const prefix = "Implantação atrasada";
  let notified = 0;
  for (const p of projects) {
    const targets = [p.ownerId, managerId].filter((id, i, arr): id is string => Boolean(id) && arr.indexOf(id) === i && users.get(id!)?.active !== false);
    const already = await notifiedToday(targets, prefix, now, p.id);
    const pending = targets.filter((id) => !already.has(id));
    if (pending.length === 0) continue;
    const days = Math.max(1, Math.floor((now.getTime() - new Date(p.dueDate).getTime()) / DAY_MS));
    await notify({
      userIds: pending,
      kind: "atencao",
      title: `${prefix}: ${clients.get(p.clientId)?.tradeName ?? p.name}`,
      body: `${p.name} · prazo ${formatDate(p.dueDate)} (${days} dia(s) de atraso) · ${p.progress}% concluído${p.waitingClient ? " · aguardando cliente" : ""}${p.blocked ? " · bloqueado" : ""}`,
      href: `/implantacao/${p.id}`,
      entity: { type: "project", id: p.id },
    });
    notified += pending.length;
  }
  return { summary: `${projects.length} projeto(s) atrasado(s) · ${notified} aviso(s) enviado(s)`, data: { late: projects.length, notified } };
}

// ---------------------------------------------------------------------------
// Tarefas recorrentes
// ---------------------------------------------------------------------------

/**
 * Uma série recorrente é identificada por título + responsável + cliente + departamento + processo.
 * Se a ocorrência mais recente foi concluída e não há ocorrência aberta, cria a próxima (com prazo
 * avançado até o futuro), respeitando recurrence.until. Séries canceladas não são retomadas.
 */
async function tarefasRecorrentes(now: Date): Promise<SweepOutcome> {
  const tasks = (await list<Task>(COLLECTIONS.tasks)).filter((t) => t.recurrence);
  const series = new Map<string, Task[]>();
  for (const t of tasks) {
    const key = [t.title, t.assigneeId ?? "", t.clientId ?? "", t.departmentId, t.processId ?? ""].join("|");
    series.set(key, [...(series.get(key) ?? []), t]);
  }
  const nowIso = now.toISOString();
  let created = 0;
  for (const items of series.values()) {
    if (items.some((t) => OPEN_TASK.has(t.status))) continue;
    const latest = [...items].sort((a, b) => ((a.dueAt ?? a.completedAt ?? a.createdAt) < (b.dueAt ?? b.completedAt ?? b.createdAt) ? 1 : -1))[0];
    if (latest.status !== "concluida" || !latest.recurrence) continue;
    let dueAt = nextOccurrenceDueAt(latest.dueAt ?? latest.completedAt ?? nowIso, latest.recurrence);
    for (let i = 0; dueAt < nowIso && i < 400; i++) dueAt = nextOccurrenceDueAt(dueAt, latest.recurrence);
    if (latest.recurrence.until && dueAt > latest.recurrence.until) continue;
    await createTaskInternal(
      {
        title: latest.title,
        description: latest.description,
        clientId: latest.clientId,
        assigneeId: latest.assigneeId,
        departmentId: latest.departmentId,
        priority: latest.priority,
        dueAt,
        checklist: latest.checklist.map((c) => c.label),
        tags: latest.tags,
        recurrence: latest.recurrence,
        processType: latest.processType,
        processId: latest.processId,
        origin: "automacao",
        creatorId: latest.creatorId,
      },
      AUTOMATION_ACTOR,
    );
    created += 1;
  }
  return { summary: `${series.size} série(s) recorrente(s) · ${created} próxima(s) ocorrência(s) criada(s)`, data: { series: series.size, created } };
}

// ---------------------------------------------------------------------------
// Indicadores
// ---------------------------------------------------------------------------

interface KpiModules {
  storeSnapshots: (period: unknown) => Promise<unknown>;
  monthPeriod: (key: string) => unknown;
  currentMonthKey: (now?: Date) => string;
}

/** O motor de KPIs (src/server/kpis/engine.ts) é de outro módulo: ausente ou com erro, a varredura só informa. */
async function loadKpiModules(): Promise<KpiModules | null> {
  try {
    const [engine, period] = await Promise.all([import("@/server/kpis/engine"), import("@/server/kpis/period")]);
    const e = engine as Partial<KpiModules>;
    const p = period as Partial<KpiModules>;
    if (typeof e.storeSnapshots !== "function" || typeof p.monthPeriod !== "function" || typeof p.currentMonthKey !== "function") return null;
    return { storeSnapshots: e.storeSnapshots, monthPeriod: p.monthPeriod, currentMonthKey: p.currentMonthKey };
  } catch (error) {
    console.warn("[automacoes] motor de KPIs indisponível", error instanceof Error ? error.message : error);
    return null;
  }
}

/**
 * Fotografia do mês corrente e, nos 3 primeiros dias do mês, o fechamento do mês anterior (os indicadores
 * de fluxo recebem os eventos das últimas horas; os de estado sem valor no passado mantêm a última fotografia,
 * porque storeSnapshots não grava valores nulos).
 */
async function kpiSnapshots(now: Date): Promise<SweepOutcome> {
  const kpis = await loadKpiModules();
  if (!kpis) return { summary: "Motor de indicadores não instalado: nada a gravar", data: { available: false } };
  const key = kpis.currentMonthKey(now);
  const result = (await kpis.storeSnapshots(kpis.monthPeriod(key))) as { written?: number; skipped?: number } | undefined;
  let closing: { period: string; written?: number } | null = null;
  const day = Number(dateKey(now).slice(8, 10));
  if (day <= 3) {
    const [y, m] = key.split("-").map(Number);
    const prev = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
    const r = (await kpis.storeSnapshots(kpis.monthPeriod(prev))) as { written?: number } | undefined;
    closing = { period: prev, written: r?.written };
  }
  const closingText = closing ? ` · fechamento de ${closing.period}: ${closing.written ?? 0} snapshot(s)` : "";
  return {
    summary: `Competência ${key}: ${result?.written ?? 0} snapshot(s) gravado(s), ${result?.skipped ?? 0} sem valor${closingText}`,
    data: { available: true, period: key, written: result?.written ?? null, skipped: result?.skipped ?? null, closing },
  };
}

// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// processos_esperas: etapas "espera por horas" do construtor de processos
// ---------------------------------------------------------------------------

async function processosEsperas(now: Date): Promise<SweepOutcome> {
  const { sweepProcessWaits } = await import("@/server/process-engine/engine");
  const result = await sweepProcessWaits(now);
  const summary = `${result.advanced} espera(s) liberada(s) em ${result.checked} execução(ões) em andamento${result.errors.length ? ` · ${result.errors.length} erro(s)` : ""}`;
  return { summary, data: { ...result } };
}

// ---------------------------------------------------------------------------
// Financeiro: cobranças vencidas e contratos parados (src/server/finance/alerts.ts)
// ---------------------------------------------------------------------------

async function cobrancasVencidas(_now: Date, ctx?: SweepContext): Promise<SweepOutcome> {
  const { sweepAllOpenBillings } = await import("@/server/finance/alerts");
  const r = await sweepAllOpenBillings({ deadline: shareOfRun(ctx, 60_000) });
  return {
    summary: `${r.flipped} cobrança(s) marcada(s) como vencida(s)${r.left ? ` · ${r.left} para a próxima rodada` : ""}${r.errors.length ? ` · ${r.errors.length} erro(s): ${r.errors[0]}` : ""}`,
    data: { ...r, errors: r.errors.slice(0, 20) },
  };
}

async function contratosAlertas(now: Date): Promise<SweepOutcome> {
  const { contractAlerts } = await import("@/server/finance/alerts");
  const r = await contractAlerts(now);
  return {
    summary: `${r.awaitingSignature} aguardando assinatura (${r.followupTasks} follow-up) · ${r.amendmentsAwaitingSignature} aditivo(s) sem assinatura (${r.amendmentFollowupTasks} follow-up) · ${r.lateSignatures} cobrado(s) com assinatura atrasada (${r.lateSignatureTasks} tarefa(s)) · ${r.paidNotReleased} pago(s) sem liberação (${r.releaseTasks} tarefa(s)) · ${r.releasedNotStarted} liberado(s) sem início (${r.implementationNotices} aviso(s))`,
    data: { ...r },
  };
}

/** Conciliação bancária (src/server/finance/bank-payments.ts): só age com provedor conectado (senão "ignorada"). */
async function conciliacaoBancaria(now: Date, ctx?: SweepContext): Promise<SweepOutcome> {
  const { reconcileBankPayments } = await import("@/server/finance/bank-payments");
  const r = await reconcileBankPayments(now, { deadline: shareOfRun(ctx, 30_000) });
  if (r.skipped) return { summary: `ignorada: ${r.reason}`, data: { ...r } };
  const otherErrors = r.errors.length - (r.listError ? 1 : 0);
  const parts = [
    r.listError ? `lista do banco falhou: ${r.listError}` : null,
    r.range ? `${r.listed} pagamento(s) na lista do banco (pagos de ${formatDateKey(r.range.from)} a ${formatDateKey(r.range.to)})${r.incomplete ? ", incompleta" : ""}` : null,
    r.checked ? `${r.checked} cobrança(s) consultada(s) uma a uma` : null,
    `${r.paid} baixada(s)`,
    r.divergent ? `${r.divergent} pelo valor da cobrança (valor do banco fora da faixa)` : null,
    `${r.alreadyProcessed} já processada(s)`,
    r.partial ? `${r.partial} parcial(is)` : null,
    r.cancelledPaid ? `${r.cancelledPaid} de cobrança cancelada (aviso)` : null,
    r.paidElsewhere ? `${r.paidElsewhere} já paga(s) por outro caminho (aviso)` : null,
    r.unmatched ? `${r.unmatched} boleto(s) de fora do INTEROS` : null,
    r.writtenOff ? `${r.writtenOff} boleto(s) baixado(s) pelo banco saíram da cobrança (aviso)` : null,
    r.leftForNextRun ? `${r.leftForNextRun} para a próxima rodada` : null,
    otherErrors ? `${otherErrors} erro(s): ${r.errors.find((e) => !e.startsWith("lista de pagos: "))}` : null,
  ];
  return { summary: parts.filter(Boolean).join(" · "), data: { ...r, errors: r.errors.slice(0, 20) } };
}

/** Emissão de boletos no banco (src/server/finance/bank-emission.ts): só com provedor conectado. */
async function emissaoBoletos(now: Date, ctx?: SweepContext): Promise<SweepOutcome> {
  const { runBankEmissions } = await import("@/server/finance/bank-emission");
  const r = await runBankEmissions(now, { deadline: ctx?.deadline });
  if (r.skipped) return { summary: `ignorada: ${r.reason}`, data: { ...r } };
  const parts = [
    r.notReady ? `emissão parada: ${r.notReady}` : null,
    `${r.due} na janela de ${r.leadDays} dia(s)`,
    `${r.emitted} emitido(s)`,
    r.toReview ? `${r.toReview} a conferir` : null,
    r.refused ? `${r.refused} recusado(s) pelo banco` : null,
    r.uncertain ? `${r.uncertain} em dúvida` : null,
    r.staleClaims ? `${r.staleClaims} tentativa(s) interrompida(s) → dúvida` : null,
    r.waitingRetry ? `${r.waitingRetry} recusado(s) hoje (tentam amanhã)` : null,
    r.expired ? `${r.expired} vencido(s) sem boleto → emissão manual` : null,
    r.inProgress ? `${r.inProgress} em andamento` : null,
    r.leftForNextRun ? `${r.leftForNextRun} para a próxima rodada` : null,
    `${r.scheduled} agendado(s)`,
    r.errors.length ? `${r.errors.length} erro(s)` : null,
  ];
  return { summary: parts.filter(Boolean).join(" · "), data: { ...r, errors: r.errors.slice(0, 20) } };
}

/** Régua de cobrança (src/server/finance/regua.ts): desligada por padrão. */
async function reguaCobranca(now: Date): Promise<SweepOutcome> {
  const { runBillingReminders } = await import("@/server/finance/regua");
  const r = await runBillingReminders(now);
  if (r.skipped) return { summary: `ignorada: ${r.reason}`, data: { ...r } };
  return {
    summary: `${r.billings} cobrança(s) em aberto · ${r.due} marco(s) vencido(s) hoje (ou na folga de 2 dias) · ${r.sent} enviado(s) · ${r.tasks} tarefa(s) · ${r.notifications} notificação(ões) · ${r.skippedExisting} já executado(s) · ${r.notSent} não enviado(s)${r.errors.length ? ` · ${r.errors.length} erro(s)` : ""}`,
    data: { ...r, errors: r.errors.slice(0, 20) },
  };
}

/** Cobrança recorrente (D24b): horizonte rolante das mensalidades. */
async function cobrancasRecorrentes(now: Date, ctx?: SweepContext): Promise<SweepOutcome> {
  const { ensureRecurringBillings } = await import("@/server/finance/alerts");
  const r = await ensureRecurringBillings(now, { deadline: shareOfRun(ctx, 60_000) });
  return {
    summary: `${r.contracts} contrato(s) com horizonte rolante · ${r.extended} estendido(s) · ${r.created} mensalidade(s) gerada(s) (horizonte ${r.horizonMonths} mês(es))${r.left ? ` · ${r.left} contrato(s) para a próxima rodada` : ""}${r.errors.length ? ` · ${r.errors.length} erro(s)` : ""}`,
    data: { ...r, errors: r.errors.slice(0, 20) },
  };
}

/** Contas a pagar recorrentes (D28): próxima ocorrência das séries. */
async function contasRecorrentes(now: Date): Promise<SweepOutcome> {
  const { ensureRecurringPayables } = await import("@/server/commissions/payables-recurring");
  const r = await ensureRecurringPayables(now);
  return { summary: `${r.series} série(s) ativa(s) · ${r.created} título(s) criado(s) · ${r.skipped} já existente(s)${r.errors.length ? ` · ${r.errors.length} erro(s)` : ""}`, data: { ...r } };
}

/** Contas a pagar vencidas (D28): aviso ao Financeiro uma única vez por título. */
async function contasAPagarVencidas(now: Date): Promise<SweepOutcome> {
  const { notifyOverduePayables } = await import("@/server/commissions/payables-recurring");
  const r = await notifyOverduePayables(now);
  return { summary: `${r.overdue} título(s) vencido(s) · ${r.notified} aviso(s) enviado(s) · ${r.alreadyNotified} já avisado(s)`, data: { ...r } };
}

// ---------------------------------------------------------------------------
// Comissões (src/server/commissions/engine.ts)
// ---------------------------------------------------------------------------

async function comissoes(now: Date): Promise<SweepOutcome> {
  const { reconcileCommissions } = await import("@/server/commissions/engine");
  const r = await reconcileCommissions({ now });
  return {
    summary: `${r.contracts} contrato(s) reavaliado(s) · ${r.created} comissão(ões) criada(s) · ${r.released} elegível(is) · ${r.inGrace} em carência · ${r.awaiting} aguardando recebimento · ${r.cancelled} cancelada(s) · ${r.payables} título(s) gerado(s)`,
    data: { ...r, commissionIds: r.commissionIds.slice(0, 50) },
  };
}

// ---------------------------------------------------------------------------
// Arquivos em partes: envios parados e partes que sobraram de remoções
// ---------------------------------------------------------------------------

async function arquivosPendentes(now: Date, ctx?: SweepContext): Promise<SweepOutcome> {
  const { sweepStoredFiles } = await import("@/server/files/store");
  const r = await sweepStoredFiles(now, ctx?.deadline);
  return { summary: `${r.discarded} envio(s) não concluído(s) descartado(s) · ${r.purged} remoção(ões) completada(s)`, data: { ...r } };
}

// ---------------------------------------------------------------------------
// Portal do Contador: avisos de licença a vencer (D-A5)
// ---------------------------------------------------------------------------

async function avisosPortal(now: Date): Promise<SweepOutcome> {
  const { noticeCertificatesDue, noticeLicensesDue } = await import("@/server/partners/notice-triggers");
  const r = await noticeLicensesDue(now);
  const c = await noticeCertificatesDue(now);
  return {
    summary: `${r.notices} aviso(s) de licença a vencer em ${r.offices} escritório(s) · ${c.notices} de certificado a vencer em ${c.offices} · ${r.emails + c.emails} e-mail(s) de resumo`,
    data: { ...r, certificates: { ...c } },
  };
}

// ---------------------------------------------------------------------------
// Portal do Contador: tarefas do TaskInter (seção 8.2)
// ---------------------------------------------------------------------------

/**
 * Tempo próprio de cada varredura do Portal do Contador: as do banco rodam antes e podem gastar todo o prazo comum. A
 * rota tem 300 s, o que comporta.
 */
const OFFICE_SWEEP_MS = 60_000;
const officeDeadline = (ctx?: SweepContext) => (ctx?.deadline === undefined ? undefined : Math.max(ctx.deadline, Date.now() + OFFICE_SWEEP_MS));

async function tarefasEscritorios(now: Date, ctx?: SweepContext): Promise<SweepOutcome> {
  const { sweepOfficeTasks } = await import("@/server/partners/tasks");
  const r = await sweepOfficeTasks(now, { deadline: officeDeadline(ctx) });
  return {
    summary: `${r.offices} escritório(s) · ${r.created} tarefa(s) criada(s) · ${r.updated} atualizada(s) · ${r.removed} retirada(s) · ${r.notices} aviso(s)${r.failed ? ` · ${r.failed} com falha` : ""}${r.pending ? ` · ${r.pending} para a próxima rodada` : ""}`,
    data: { ...r },
  };
}

// ---------------------------------------------------------------------------
// Portal do Contador: relatórios por e-mail (seção 8.3)
// ---------------------------------------------------------------------------

async function relatoriosEscritorios(now: Date, ctx?: SweepContext): Promise<SweepOutcome> {
  const { sweepReports } = await import("@/server/partners/reports");
  const r = await sweepReports(now, { deadline: officeDeadline(ctx) });
  return {
    summary: r.emailOff ? "E-mail não conectado: nenhum relatório enviado" : `${r.sent} relatório(s) enviado(s) em ${r.offices} escritório(s)${r.empty ? ` · ${r.empty} sem nada a informar` : ""}${r.refused ? ` · ${r.refused} não saiu(ram)` : ""}${r.failed ? ` · ${r.failed} escritório(s) com falha` : ""}${r.pending ? ` · ${r.pending} escritório(s) para a próxima rodada` : ""}`,
    data: { ...r },
  };
}

// ---------------------------------------------------------------------------
// Portal do Contador: limpeza do DriveInter (seção 8.4)
// ---------------------------------------------------------------------------

async function documentosEscritorios(now: Date, ctx?: SweepContext): Promise<SweepOutcome> {
  const { sweepDrives } = await import("@/server/partners/drive");
  const r = await sweepDrives(now, { deadline: officeDeadline(ctx) });
  return {
    summary: `${r.purged} arquivo(s) saiu(ram) da lixeira · ${r.abandoned} envio(s) largado(s) · ${r.shares} link(s) antigo(s)${r.failed ? ` · ${r.failed} com falha` : ""}${r.pending ? " · o resto fica para a próxima rodada" : ""}`,
    data: { ...r },
  };
}

// ---------------------------------------------------------------------------
// Portal do Contador: pedidos e avisos do app dos clientes (AppInter, seção 8.5)
// ---------------------------------------------------------------------------

async function pedidosApp(now: Date, ctx?: SweepContext): Promise<SweepOutcome> {
  const { sweepAppAsks } = await import("@/server/partners/client-app-asks");
  const r = await sweepAppAsks(now, { deadline: officeDeadline(ctx) });
  return {
    summary: `${r.offices} escritório(s) · ${r.created} pedido(s) criado(s) · ${r.updated} atualizado(s) · ${r.removed} retirado(s)${r.failed ? ` · ${r.failed} com falha` : ""}${r.pending ? ` · ${r.pending} para a próxima rodada` : ""}`,
    data: { ...r },
  };
}

async function avisosApp(now: Date, ctx?: SweepContext): Promise<SweepOutcome> {
  const { sweepAppDigests } = await import("@/server/partners/client-app-news");
  const r = await sweepAppDigests(now, { deadline: officeDeadline(ctx) });
  return {
    summary: r.closed ? "Fim de semana ou feriado: os avisos vão no próximo dia útil" : `${r.pushed} aviso(s) no celular · ${r.emailed} e-mail(s) · ${r.offices} escritório(s)${r.failed ? ` · ${r.failed} com falha` : ""}${r.pending ? ` · ${r.pending} para a próxima rodada` : ""}`,
    data: { ...r },
  };
}

// ---------------------------------------------------------------------------
// Portal do Contador: financeiro do escritório (seção 8.6)
// ---------------------------------------------------------------------------

async function financeiroEscritorios(now: Date, ctx?: SweepContext): Promise<SweepOutcome> {
  const [{ sweepOfficeFinance }, { sweepChargeLinks }] = await Promise.all([import("@/server/partners/finance"), import("@/server/partners/finance-charges")]);
  const r = await sweepOfficeFinance(now, { deadline: officeDeadline(ctx) });
  const links = await sweepChargeLinks(now);
  return {
    summary: `${r.offices} escritório(s) · ${r.created} lançamento(s) criado(s) · ${r.updated} atualizado(s) · ${r.removed} retirado(s) · ${r.notices} aviso(s) · ${links} link(s) vencido(s)${r.failed ? ` · ${r.failed} com falha` : ""}${r.pending ? ` · ${r.pending} para a próxima rodada` : ""}`,
    data: { ...r, links },
  };
}

// ---------------------------------------------------------------------------
// Portal do Contador: Assistente de IA (seção 8.7)
// ---------------------------------------------------------------------------

async function assistenteEscritorios(now: Date, ctx?: SweepContext): Promise<SweepOutcome> {
  const { sweepAssistant } = await import("@/server/partners/assistant");
  const r = await sweepAssistant(now, { deadline: officeDeadline(ctx) });
  return {
    summary: `${r.stuck} pergunta(s) sem resposta devolvida(s) · ${r.removed} conversa(s) de quem saiu apagada(s)${r.pending ? " · o resto fica para a próxima rodada" : ""}`,
    data: { ...r },
  };
}

// ---------------------------------------------------------------------------
// Portal do Contador: notas em XML (XMLInter, seção 8.8)
// ---------------------------------------------------------------------------

async function notasEscritorios(now: Date, ctx?: SweepContext): Promise<SweepOutcome> {
  const { sweepXml } = await import("@/server/partners/xml");
  const r = await sweepXml(now, { deadline: officeDeadline(ctx) });
  return {
    summary: `${r.linked} nota(s) ligada(s) a clientes novos · ${r.closed} importação(ões) parada(s) encerrada(s)${r.failed ? ` · ${r.failed} com falha` : ""}${r.pending ? ` · ${r.pending} para a próxima rodada` : ""}`,
    data: { ...r },
  };
}

/** Licenças do ERP (src/server/erp/license-sweep.ts): fim do teste grátis e desligamento agendado na data (etapa 2c-2). */
async function licencasErp(now: Date): Promise<SweepOutcome> {
  const { erpLicenseSweep } = await import("@/server/erp/license-sweep");
  const r = await erpLicenseSweep(now);
  if (r.skipped) return { summary: `ignorada: ${r.reason}`, data: { ...r } };
  return {
    summary: `${r.licenses} licença(s) · ${r.trialEnding} tarefa(s) de teste que acaba · ${r.trialEnded} de teste que acabou · ${r.removed} módulo(s) tirado(s) do contrato${r.manual ? ` · ${r.manual} com o Financeiro` : ""}${r.errors.length ? ` · ${r.errors.length} erro(s)` : ""}`,
    data: { ...r },
  };
}

export const SWEEPS: Record<SweepKey, SweepFn> = {
  sla_alerts: slaAlerts,
  followup_vendas: followupVendas,
  oportunidades_paradas: oportunidadesParadas,
  leads_sem_contato_24h: leadsSemContato24h,
  renovacoes,
  reajustes_contratos: reajustesContratos,
  saude_clientes: saudeClientes,
  implantacoes_atrasadas: implantacoesAtrasadas,
  tarefas_recorrentes: tarefasRecorrentes,
  kpi_snapshots: kpiSnapshots,
  processos_esperas: processosEsperas,
  cobrancas_vencidas: cobrancasVencidas,
  contratos_alertas: contratosAlertas,
  licencas_erp: licencasErp,
  comissoes,
  conciliacao_bancaria: conciliacaoBancaria,
  emissao_boletos: emissaoBoletos,
  regua_cobranca: reguaCobranca,
  cobrancas_recorrentes: cobrancasRecorrentes,
  contas_recorrentes: contasRecorrentes,
  contas_a_pagar_vencidas: contasAPagarVencidas,
  indices_reajuste: indicesReajuste,
  arquivos_pendentes: arquivosPendentes,
  avisos_portal: avisosPortal,
  tarefas_escritorios: tarefasEscritorios,
  relatorios_escritorios: relatoriosEscritorios,
  documentos_escritorios: documentosEscritorios,
  pedidos_app: pedidosApp,
  avisos_app: avisosApp,
  financeiro_escritorios: financeiroEscritorios,
  assistente_escritorios: assistenteEscritorios,
  notas_escritorios: notasEscritorios,
};

/** Campos antigos (dos módulos) que também contam como "última execução" da varredura. */
export const LEGACY_LAST_RUN_FIELDS: Partial<Record<SweepKey, string>> = {
  followup_vendas: "followupLastRunAt",
  saude_clientes: "csHealthLastRunAt",
  renovacoes: "csRenewalsLastRunAt",
};

