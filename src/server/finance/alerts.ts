import "server-only";
/**
 * Varreduras do circuito de receita (D8), chamadas pelo motor de automações (src/server/automations/sweeps.ts):
 *
 * - `sweepAllOpenBillings`: marca como vencidas TODAS as cobranças em aberto que passaram do vencimento (antes, as
 *   vencidas só eram detectadas quando alguém abria uma tela do Financeiro) e emite payment.overdue uma única vez por
 *   cobrança (`markOverdue`). A de boleto do banco espera a confirmação dos pagamentos do vencimento (`isUnpaid`). Quando são muitas, os envolvidos recebem um aviso só, com a quantidade e o total.
 * - `contractAlerts`: contratos parados, com prazos do setting "financeiro_alertas":
 *   1. aguardando assinatura há mais de N dias → tarefa de follow-up para o vendedor;
 *   1b. aditivo que já vale e espera a assinatura do cliente (módulo ligado no ERP, etapa 2b) há mais de N dias
 *      (`diasAditivoSemAssinatura`, padrão 7) → tarefa de follow-up para o vendedor, uma por aditivo;
 *   1c. cobrado antes da assinatura com o prazo para assinar vencido → tarefa para o vendedor, uma por prazo (as
 *      cobranças não param); este contrato não entra no 1;
 *   2. pago e não liberado há mais de N horas → tarefa (e aviso) para o gestor financeiro;
 *   3. liberado com projeto de implantação "aguardando início" há mais de N dias → aviso ao responsável e ao
 *      gestor de implantação.
 *   Tudo idempotente: tarefa por processo (contrato) + título (o do aditivo leva o número dele); aviso uma única vez
 *   por projeto.
 */
import { getManyByIds, list, listLatest, orgQuery } from "@/server/db";
import { notify } from "@/server/notifications";
import { createTaskInternal } from "@/server/tasks/service";
import { getDepartmentManager } from "@/server/workflow/service";
import { getSetting } from "@/server/admin/queries";
import { SETTING_DEFAULTS, type FinanceiroAlertasConfig } from "@/server/admin/schemas";
import { dateKey, formatCurrency, formatDate, formatDateKey, formatDateTime, formatNumber } from "@/lib/format";
import { inPoolBy } from "@/lib/pool";
import { COLLECTIONS, type Billing, type Client, type Contract, type ContractAmendment, type DomainEvent, type ImplementationProject, type Notification, type Opportunity, type Task, type User } from "@/domain/types";
import { AMENDABLE_CONTRACT_STATUSES, amendmentAwaitsLateSignature } from "@/domain/contract-snapshot";
import { isBillingBeforeSignature, isSignatureLate, keepsRecurringBillings, LATE_SIGNATURE_TASK_PREFIX } from "@/domain/contract-billing-early";
import { notifyFinanceGroup } from "./bank-emission";
import { dueIso, isUnpaid, markOverdue, ONE_BY_ONE_MAX, round2, SYSTEM_ACTOR, todayKey } from "./billing";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export async function getFinanceAlertSettings(): Promise<FinanceiroAlertasConfig> {
  const value = await getSetting<FinanceiroAlertasConfig>("financeiro_alertas", SETTING_DEFAULTS.financeiro_alertas);
  const pick = (key: keyof FinanceiroAlertasConfig) => (Number(value[key]) > 0 ? Number(value[key]) : SETTING_DEFAULTS.financeiro_alertas[key]);
  return { diasSemAssinatura: pick("diasSemAssinatura"), diasAditivoSemAssinatura: pick("diasAditivoSemAssinatura"), horasPagoSemLiberacao: pick("horasPagoSemLiberacao"), diasLiberadoSemInicio: pick("diasLiberadoSemInicio"), horizonteCobrancasMeses: pick("horizonteCobrancasMeses") };
}

// ---------------------------------------------------------------------------
// cobrancas_vencidas
// ---------------------------------------------------------------------------

export interface OverdueSweepResult {
  /** Marcadas como vencidas nesta rodada. */
  flipped: number;
  /** Ficaram para a próxima rodada (prazo). */
  left: number;
  errors: string[];
}

/** Um aviso por pessoa com as cobranças dela: gestor do Financeiro, responsável pelo contrato e vendedor do cliente. */
async function notifyOverdueGroup(marked: Billing[]): Promise<void> {
  const [contracts, clients] = await Promise.all([
    getManyByIds<Contract>(COLLECTIONS.contracts, marked.map((b) => b.contractId)),
    getManyByIds<Client>(COLLECTIONS.clients, marked.map((b) => b.clientId)),
  ]);
  await notifyFinanceGroup(marked, (b) => [contracts.get(b.contractId ?? "")?.ownerId, clients.get(b.clientId)?.ownerSalesId], (own) => {
    const total = formatCurrency(round2(own.reduce((sum, b) => sum + b.amount, 0)));
    const days = own.map((b) => dateKey(b.dueDate)).sort();
    const due = days[0] === days.at(-1) ? `vencimento em ${formatDateKey(days[0])}` : `vencimento de ${formatDateKey(days[0])} a ${formatDateKey(days.at(-1)!)}`;
    return {
      title: own.length === 1 ? "1 cobrança venceu sem pagamento" : `${formatNumber(own.length)} cobranças venceram sem pagamento`,
      body: `Total de ${total}, com ${due}. A lista está em Cobranças, no filtro Vencida.`,
      href: "/financeiro/cobrancas?status=vencida",
    };
  });
}

export async function sweepAllOpenBillings(options: { deadline?: number } = {}): Promise<OverdueSweepResult> {
  const today = todayKey();
  // Só as que podem ter vencido: o vencimento fica ao meio-dia UTC, e `isUnpaid` confere o dia no fuso da operação.
  const snap = await orgQuery(COLLECTIONS.billing, [["status", "==", "aberta"]]).where("dueDate", "<", dueIso(today)).get();
  const due = snap.docs
    .map((d) => ({ ...(d.data() as Omit<Billing, "id">), id: d.id }) as Billing)
    .filter((b) => isUnpaid(b, today))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id));
  const marked: Billing[] = [];
  const errors: string[] = [];
  let left = 0;
  try {
    left = await markOverdue(due, { deadline: options.deadline, onMarked: (batch) => marked.push(...batch), onError: (b, error) => errors.push(`${b.id}: ${error instanceof Error ? error.message : String(error)}`) });
  } finally {
    if (due.length > ONE_BY_ONE_MAX && marked.length > 0) await notifyOverdueGroup(marked);
  }
  return { flipped: marked.length, left, errors };
}

// ---------------------------------------------------------------------------
// cobrancas_recorrentes (D24b): horizonte rolante das mensalidades
// ---------------------------------------------------------------------------

export interface RecurringBillingsResult {
  /** Contratos com horizonte rolante (renovação automática ou prazo indeterminado) avaliados. */
  contracts: number;
  extended: number;
  created: number;
  horizonMonths: number;
  /** Contratos com mensalidade a gerar que ficaram para a próxima rodada (prazo). */
  left: number;
  errors: string[];
}

/** Contratos estendidos ao mesmo tempo (os do mesmo cliente, um depois do outro). */
const RECURRING_CONCURRENCY = 4;

/**
 * Contratos liberados/pagos com renovação automática ou prazo indeterminado sem mensalidade gerada para os próximos
 * N meses (`financeiro_alertas.horizonteCobrancasMeses`) recebem as parcelas que faltam via `generateNextBillings`
 * (ids determinísticos: rodar duas vezes não duplica). O cobrado antes da assinatura entra depois do primeiro
 * pagamento. Contratos de prazo fixo não entram: o plano inteiro já foi
 * gerado na assinatura e a renovação (aditivo) é quem estende. Os contratos cujas cobranças acabam antes vão primeiro;
 * o que não couber no prazo fica para a próxima rodada, que recomeça do que falta.
 */
export async function ensureRecurringBillings(now: Date = new Date(), options: { deadline?: number } = {}): Promise<RecurringBillingsResult> {
  const settings = await getFinanceAlertSettings();
  const { generateNextBillings } = await import("./service");
  const { hasRollingBilling, isContractExpired, pendingRecurringInstallments } = await import("./billing");
  const today = dateKey(now);
  const rolling = (await list<Contract>(COLLECTIONS.contracts)).filter((c) => keepsRecurringBillings(c, true) && c.recurrence !== "unico" && c.monthlyTotal > 0 && hasRollingBilling(c) && !isContractExpired(c, today));
  const early = rolling.filter(isBillingBeforeSignature).map((c) => c.id);
  const paid = early.length > 0 ? await listLatest<Billing>(COLLECTIONS.billing, "contractId", early, "dueDate", 1, [["status", "==", "paga"]]) : new Map<string, Billing[]>();
  const contracts = rolling.filter((c) => keepsRecurringBillings(c, (paid.get(c.id)?.length ?? 0) > 0));
  const horizonMonths = settings.horizonteCobrancasMeses;
  const result: RecurringBillingsResult = { contracts: contracts.length, extended: 0, created: 0, horizonMonths, left: 0, errors: [] };
  if (contracts.length === 0) return result;
  // Só a última mensalidade de cada contrato (a maior parcela não cancelada) diz o que falta gerar.
  const last = await listLatest<Billing>(COLLECTIONS.billing, "contractId", contracts.map((c) => c.id), "installment", 1, [["type", "==", "mensalidade"], ["status", "!=", "cancelada"]]);
  const lastDue = (c: Contract) => last.get(c.id)?.[0]?.dueDate ?? "";
  const pending = contracts
    .filter((c) => pendingRecurringInstallments(c, last.get(c.id) ?? [], { horizonMonths, today }).length > 0)
    .sort((a, b) => lastDue(a).localeCompare(lastDue(b)) || a.id.localeCompare(b.id));
  result.left = await inPoolBy(
    pending,
    RECURRING_CONCURRENCY,
    (c) => c.clientId,
    async (c) => {
      try {
        const r = await generateNextBillings(c.id, SYSTEM_ACTOR, { horizonMonths, source: "horizonte", reason: `Horizonte de ${horizonMonths} mês(es) da cobrança recorrente` });
        if (r.created.length > 0) {
          result.extended += 1;
          result.created += r.created.length;
        }
      } catch (error) {
        result.errors.push(`${c.number}: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
    () => options.deadline === undefined || Date.now() < options.deadline,
  );
  return result;
}

// ---------------------------------------------------------------------------
// contratos_alertas
// ---------------------------------------------------------------------------

export interface ContractAlertsResult {
  awaitingSignature: number;
  followupTasks: number;
  /** Aditivos que já valem e seguem sem a assinatura do cliente além do prazo (etapa 2b-2). */
  amendmentsAwaitingSignature: number;
  amendmentFollowupTasks: number;
  /** Cobrados antes da assinatura com o prazo para assinar vencido. */
  lateSignatures: number;
  lateSignatureTasks: number;
  paidNotReleased: number;
  releaseTasks: number;
  releasedNotStarted: number;
  implementationNotices: number;
}

/** Cria a tarefa só se ainda não existe uma (não cancelada) com o mesmo título no processo do contrato. */
async function ensureContractTask(existing: Task[], input: Parameters<typeof createTaskInternal>[0]): Promise<boolean> {
  if (existing.some((t) => t.processId === input.processId && t.title === input.title && t.status !== "cancelada")) return false;
  const task = await createTaskInternal(input, SYSTEM_ACTOR);
  existing.push(task);
  return true;
}

export async function contractAlerts(now: Date = new Date()): Promise<ContractAlertsResult> {
  const settings = await getFinanceAlertSettings();
  const [allContracts, appliedEarly] = await Promise.all([
    list<Contract>(COLLECTIONS.contracts),
    list<ContractAmendment>(COLLECTIONS.contractAmendments, { where: [["appliedBeforeSignature", "==", true]] }),
  ]);
  const contracts = allContracts.filter((c) => c.status === "aguardando_assinatura" || c.status === "pago" || c.status === "liberado");
  // Aditivo aplicado antes da assinatura e ainda sem ela, num contrato que segue valendo (cancelado não cobra mais nada).
  const contractById = new Map(allContracts.map((c) => [c.id, c]));
  const lateAmendments = appliedEarly
    .filter(amendmentAwaitsLateSignature)
    .map((a) => ({ amendment: a, contract: contractById.get(a.contractId) }))
    .filter((x): x is { amendment: ContractAmendment; contract: Contract } => Boolean(x.contract && AMENDABLE_CONTRACT_STATUSES.includes(x.contract.status)));
  const result: ContractAlertsResult = { awaitingSignature: 0, followupTasks: 0, amendmentsAwaitingSignature: 0, amendmentFollowupTasks: 0, lateSignatures: 0, lateSignatureTasks: 0, paidNotReleased: 0, releaseTasks: 0, releasedNotStarted: 0, implementationNotices: 0 };
  // Cobrado antes da assinatura e com o prazo vencido, em qualquer situação menos cancelado.
  const today = dateKey(now);
  const lateSigning = allContracts.filter((c) => isSignatureLate(c, today));
  if (contracts.length === 0 && lateAmendments.length === 0 && lateSigning.length === 0) return result;

  // O cobrado antes da assinatura tem prazo próprio (1c): uma tarefa só para o mesmo assunto.
  const awaiting = contracts.filter((c) => c.status === "aguardando_assinatura" && !isBillingBeforeSignature(c));
  // Venda simples paga (certificado, seção 7.6) já terminou: não há liberação a cobrar.
  const paid = contracts.filter((c) => c.status === "pago" && c.saleMode !== "venda_simples");
  const released = contracts.filter((c) => c.status === "liberado");
  const involved = [...contracts, ...lateAmendments.map((x) => x.contract), ...lateSigning];
  const [clients, opps, sentEvents, contractTasks, paidBillings, projects, users] = await Promise.all([
    getManyByIds<Client>(COLLECTIONS.clients, involved.map((c) => c.clientId)),
    getManyByIds<Opportunity>(COLLECTIONS.opportunities, involved.map((c) => c.opportunityId ?? "")),
    awaiting.length > 0 ? list<DomainEvent>(COLLECTIONS.events, { where: [["type", "==", "contract.sent_for_signature"]] }) : Promise.resolve([] as DomainEvent[]),
    list<Task>(COLLECTIONS.tasks, { where: [["processType", "==", "contract"]] }),
    paid.length > 0 ? list<Billing>(COLLECTIONS.billing, { where: [["contractId", "in", paid.map((c) => c.id)]] }) : Promise.resolve([] as Billing[]),
    released.length > 0 ? list<ImplementationProject>(COLLECTIONS.implementationProjects, { where: [["status", "==", "aguardando_inicio"]] }) : Promise.resolve([] as ImplementationProject[]),
    list<User>(COLLECTIONS.users),
  ]);
  const activeUser = (id: string | undefined) => (id && users.find((u) => u.id === id && u.active !== false) ? id : undefined);
  const name = (c: Contract) => clients.get(c.clientId)?.tradeName ?? c.number;
  // Vendedor do contrato, da oportunidade ou o dono comercial do cliente (só usuários ativos); senão o gestor de vendas.
  const salesManager = awaiting.length > 0 || lateAmendments.length > 0 || lateSigning.length > 0 ? await getDepartmentManager("vendas") : null;
  const sellerOf = (c: Contract) => activeUser(c.sellerId) ?? activeUser(c.opportunityId ? opps.get(c.opportunityId)?.ownerId : undefined) ?? activeUser(clients.get(c.clientId)?.ownerSalesId) ?? salesManager?.id;

  // 1. Aguardando assinatura há mais de N dias → follow-up do vendedor.
  const lastSent = new Map<string, string>();
  for (const e of sentEvents) if (e.entityId && e.occurredAt > (lastSent.get(e.entityId) ?? "")) lastSent.set(e.entityId, e.occurredAt);
  const signatureLimit = new Date(now.getTime() - settings.diasSemAssinatura * DAY_MS).toISOString();
  for (const c of awaiting) {
    const since = lastSent.get(c.id) ?? c.updatedAt;
    if (since > signatureLimit) continue;
    result.awaitingSignature += 1;
    const sellerId = sellerOf(c);
    const days = Math.floor((now.getTime() - new Date(since).getTime()) / DAY_MS);
    const pendingSigners = c.signers.filter((s) => s.status !== "assinado").map((s) => s.name);
    const created = await ensureContractTask(contractTasks, {
      title: `Follow-up de assinatura: ${name(c)} (${c.number})`,
      description: `Contrato ${c.number} aguarda assinatura há ${days} dia(s) (documento gerado em ${formatDate(since)}). Pendentes: ${pendingSigners.join(", ") || "—"}. Fale com o cliente e registre o retorno; o Financeiro registra a assinatura com a evidência.`,
      clientId: c.clientId,
      assigneeId: sellerId,
      departmentId: "vendas",
      priority: "alta",
      dueAt: new Date(now.getTime() + 8 * HOUR_MS).toISOString(),
      processType: "contract",
      processId: c.id,
      origin: "automacao",
      tags: ["contrato", "assinatura", "follow-up"],
    });
    if (created) result.followupTasks += 1;
  }

  // 1b. Aditivo que já vale (contrato e cobrança já mudaram) sem a assinatura do cliente há mais de N dias → vendedor.
  // Conta desde o envio para assinatura; uma tarefa por aditivo (o título leva o número), mesmo depois de concluída.
  const amendmentLimit = new Date(now.getTime() - settings.diasAditivoSemAssinatura * DAY_MS).toISOString();
  for (const { amendment: a, contract: c } of lateAmendments) {
    const since = a.sentAt ?? a.appliedAt ?? a.createdAt;
    if (since > amendmentLimit) continue;
    result.amendmentsAwaitingSignature += 1;
    const days = Math.floor((now.getTime() - new Date(since).getTime()) / DAY_MS);
    const pendingSigners = (a.signers ?? []).filter((s) => s.status !== "assinado").map((s) => s.name);
    const origin = a.source === "erp" ? " (módulo ligado no ERP)" : "";
    const created = await ensureContractTask(contractTasks, {
      title: `Assinatura do aditivo: ${name(c)} (${a.number})`,
      description: `O aditivo ${a.number}${origin} foi aplicado em ${formatDate(a.appliedAt ?? since)} (vale a partir de ${formatDateKey(a.effectiveFrom)}) e aguarda a assinatura do cliente há ${days} dia(s) (termo gerado em ${formatDate(since)}). Pendentes: ${pendingSigners.join(", ") || "—"}. Fale com o cliente e peça a assinatura; o Financeiro registra cada assinatura com a evidência no cartão «Aditivos» do contrato.`,
      clientId: c.clientId,
      assigneeId: sellerOf(c),
      departmentId: "vendas",
      priority: "alta",
      dueAt: new Date(now.getTime() + 8 * HOUR_MS).toISOString(),
      processType: "contract",
      processId: c.id,
      origin: "automacao",
      tags: ["contrato", "aditivo", "assinatura", "follow-up"],
    });
    if (created) result.amendmentFollowupTasks += 1;
  }

  // 1c. Cobrado antes da assinatura e o prazo para assinar venceu → vendedor. O título leva o prazo: estendido e vencido
  // de novo, gera outra tarefa.
  for (const c of lateSigning) {
    const early = c.billingBeforeSignature!;
    result.lateSignatures += 1;
    const pendingSigners = c.signers.filter((s) => s.status !== "assinado").map((s) => s.name);
    const created = await ensureContractTask(contractTasks, {
      title: `${LATE_SIGNATURE_TASK_PREFIX}: ${name(c)} (${c.number}) · prazo ${formatDateKey(early.signBy)}`,
      description: `O contrato ${c.number} está sendo cobrado sem assinatura, e o prazo para o cliente assinar venceu em ${formatDateKey(early.signBy)}. Motivo informado por ${early.authorizedByName}: ${early.reason}. Pendentes: ${pendingSigners.join(", ") || "nenhum signatário cadastrado"}. Colha a assinatura com o cliente; se ele já assinou fora do INTEROS, peça ao Financeiro para anexar o arquivo no contrato. As cobranças continuam.`,
      clientId: c.clientId,
      assigneeId: sellerOf(c),
      departmentId: "vendas",
      priority: "alta",
      dueAt: new Date(now.getTime() + 8 * HOUR_MS).toISOString(),
      processType: "contract",
      processId: c.id,
      origin: "automacao",
      tags: ["contrato", "assinatura", "follow-up"],
    });
    if (created) result.lateSignatureTasks += 1;
  }

  // 2. Pago e não liberado há mais de N horas → gestor financeiro.
  const paidLimit = new Date(now.getTime() - settings.horasPagoSemLiberacao * HOUR_MS).toISOString();
  const financeManager = paid.length > 0 ? await getDepartmentManager("financeiro") : null;
  for (const c of paid) {
    const paidAt = paidBillings
      .filter((b) => b.contractId === c.id && b.status === "paga")
      .map((b) => b.updatedAt)
      .sort()
      .pop();
    const since = paidAt ?? c.updatedAt;
    if (since > paidLimit) continue;
    result.paidNotReleased += 1;
    const assigneeId = financeManager?.id ?? activeUser(c.ownerId);
    const hours = Math.floor((now.getTime() - new Date(since).getTime()) / HOUR_MS);
    const title = `Liberar contrato pago: ${name(c)} (${c.number})`;
    const created = await ensureContractTask(contractTasks, {
      title,
      description: `Pagamento exigido registrado em ${formatDateTime(since)} (há ${hours}h) e o contrato ainda não foi liberado para a implantação. Confira o gate e libere.`,
      clientId: c.clientId,
      assigneeId,
      departmentId: "financeiro",
      priority: "alta",
      dueAt: new Date(now.getTime() + 4 * HOUR_MS).toISOString(),
      processType: "contract",
      processId: c.id,
      origin: "automacao",
      tags: ["contrato", "liberacao"],
    });
    if (created) {
      result.releaseTasks += 1;
      if (assigneeId) {
        await notify({ userIds: [assigneeId], kind: "atencao", title: `Contrato pago sem liberação: ${name(c)}`, body: `${c.number} · pago há ${hours}h`, href: `/financeiro/contratos/${c.id}`, entity: { type: "contract", id: c.id } });
      }
    }
  }

  // 3. Liberado com implantação ainda não iniciada há mais de N dias → responsável e gestor de implantação.
  const startLimit = new Date(now.getTime() - settings.diasLiberadoSemInicio * DAY_MS).toISOString();
  const byContract = new Map(projects.filter((p) => p.contractId).map((p) => [p.contractId!, p]));
  const implManager = released.length > 0 ? await getDepartmentManager("implantacao") : null;
  const prefix = "Implantação não iniciada";
  for (const c of released) {
    const project = byContract.get(c.id);
    if (!project) continue;
    const since = c.releasedAt ?? project.createdAt;
    if (since > startLimit) continue;
    result.releasedNotStarted += 1;
    const already = await list<Notification>(COLLECTIONS.notifications, { where: [["entityId", "==", project.id]] });
    const targets = [activeUser(project.ownerId), implManager?.id].filter((id, i, arr): id is string => Boolean(id) && arr.indexOf(id) === i && !already.some((n) => n.userId === id && n.title.startsWith(prefix)));
    if (targets.length === 0) continue;
    const days = Math.floor((now.getTime() - new Date(since).getTime()) / DAY_MS);
    await notify({
      userIds: targets,
      kind: "atencao",
      title: `${prefix}: ${name(c)}`,
      body: `Contrato ${c.number} liberado em ${formatDate(since)} (há ${days} dia(s)) e o projeto segue aguardando início. Agende o kickoff.`,
      href: `/implantacao/${project.id}`,
      entity: { type: "project", id: project.id },
    });
    result.implementationNotices += targets.length;
  }
  return result;
}

