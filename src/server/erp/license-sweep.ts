import "server-only";
/**
 * Rotina diária das licenças do ERP (varredura `licencas_erp`; etapa 2c-2 da seção 22.1 de
 * docs/central-de-produtos.md), para as empresas vinculadas no ambiente do ERP configurado:
 * - teste grátis que acaba em até 3 dias → tarefa para o vendedor, com prazo no fim do teste (decisão 2 de 30/12/2026);
 * - teste que acabou sem o cliente contratar → outra tarefa para o vendedor, no dia em que o módulo desliga;
 * - desligamento agendado que chegou à data → o módulo cobrado à parte sai do contrato por aditivo de retirada, sem
 *   assinatura, com o autor e o motivo da alteração que agendou (`removeErpModules`, a mesma da etapa 2c-1).
 *
 * O que decidir: `planLicenseSweep` (src/domain/erp/license-sweep.ts). Tarefas com id fixo por unidade e data: rodar de
 * novo, ou duas rodadas ao mesmo tempo, não repete a tarefa. Uma licença com erro não para as outras. Sem ERP
 * configurado, a varredura é ignorada.
 */
import { COLLECTIONS, type Client, type Contract, type UserRef } from "@/domain/types";
import type { ErpChangeRequest, ErpLicenseRecord, ErpLink } from "@/domain/erp/types";
import { contractErpUnits } from "@/domain/erp/contract-items";
import { planLicenseSweep, type LicenseSweepPlan } from "@/domain/erp/license-sweep";
import { currentErpContract } from "@/domain/erp/pricing";
import { getById, list } from "@/server/db";
import { dateKey, formatDateKey } from "@/lib/format";
import { listCommercialModules } from "@/server/products/service";
import { getCurrentCatalog } from "./catalog-store";
import { getErpConfig } from "./config";
import { removalSourceOf, removeErpModules, type ModuleRemovalSource } from "./contract-sync";
import { commercialTask } from "./tasks";

const SWEEP_ACTOR: UserRef = { id: "system", name: "INTEROS (rotina das licenças do ERP)" };

export interface ErpLicenseSweepResult {
  skipped: boolean;
  reason?: string;
  /** Licenças olhadas (empresas vinculadas com licença confirmada). */
  licenses: number;
  /** Tarefas criadas nesta rodada. */
  trialEnding: number;
  trialEnded: number;
  /** Módulos que saíram do contrato nesta rodada. */
  removed: number;
  /** Módulos que ficaram com o Financeiro (outro aditivo em andamento, contrato vazio). */
  manual: number;
  errors: string[];
}

/** Nome da unidade: ficha comercial, senão o catálogo, senão o código. */
async function unitNames(environment: ErpLicenseRecord["environment"]): Promise<(code: string) => string> {
  const [modules, catalog] = await Promise.all([listCommercialModules(), getCurrentCatalog(environment).catch(() => null)]);
  const byCode = new Map(modules.map((m) => [m.id, m.name]));
  return (code) => byCode.get(code) ?? catalog?.index.byCode.get(code)?.name ?? code;
}

const inDays = (n: number) => (n === 0 ? "hoje" : n === 1 ? "amanhã" : `em ${n} dias`);

/** Tarefas do vendedor: teste que acaba e teste que acabou sem contratar. */
async function trialTasks(record: ErpLicenseRecord, plan: LicenseSweepPlan, clientName: string, nameOf: (code: string) => string, out: ErpLicenseSweepResult): Promise<void> {
  for (const t of plan.trialEnding) {
    const label = `${t.code} ${nameOf(t.code)}`;
    const task = await commercialTask({
      clientId: record.clientId,
      key: `erp-teste-acaba:${record.id}:${t.code}:${t.day}`,
      title: `Teste grátis de ${nameOf(t.code)} acaba em ${formatDateKey(t.day)} — ${clientName}`,
      description: `O teste grátis de ${label} acaba em ${formatDateKey(t.day)} (${inDays(t.daysLeft)}). Fale com o cliente: se ele quiser continuar, contrate o módulo pela aba Módulos ERP antes do fim do teste (o valor entra no contrato por aditivo). Sem contratar, o módulo desliga sozinho no fim do teste.`,
      dueAt: new Date(t.until).toISOString(),
      origin: "automacao",
      actor: SWEEP_ACTOR,
    });
    if (task.created) out.trialEnding += 1;
  }
  for (const t of plan.trialEnded) {
    const label = `${t.code} ${nameOf(t.code)}`;
    const task = await commercialTask({
      clientId: record.clientId,
      key: `erp-teste-acabou:${record.id}:${t.code}:${t.day}`,
      title: `Teste grátis de ${nameOf(t.code)} acabou sem contratar — ${clientName}`,
      description: `O teste grátis de ${label} acabou em ${formatDateKey(t.day)} e o cliente não contratou: o módulo desligou no ERP. Fale com o cliente; se ele quiser o módulo, contrate pela aba Módulos ERP (o valor entra no contrato por aditivo).`,
      origin: "automacao",
      actor: SWEEP_ACTOR,
    });
    if (task.created) out.trialEnded += 1;
  }
}

/** A alteração aplicada que agendou o desligamento da unidade (a da mesma data; senão, a mais nova). */
function schedulingChange(changes: readonly ErpChangeRequest[], code: string, effectiveAt: string): ErpChangeRequest | null {
  const scheduling = changes.filter((c) => c.plan.some((p) => p.code === code && p.to === "suspension_scheduled"));
  const newest = (list: ErpChangeRequest[]) => [...list].sort((a, b) => (b.licenseVersion ?? 0) - (a.licenseVersion ?? 0))[0] ?? null;
  return newest(scheduling.filter((c) => c.plan.some((p) => p.code === code && p.to === "suspension_scheduled" && p.effectiveAt === effectiveAt))) ?? newest(scheduling);
}

/** Desligamento agendado que chegou: módulo cobrado à parte sai do contrato (uma retirada por alteração que agendou). */
async function scheduledRemovals(record: ErpLicenseRecord, plan: LicenseSweepPlan, out: ErpLicenseSweepResult): Promise<void> {
  const contract = currentErpContract(await list<Contract>(COLLECTIONS.contracts, { where: [["clientId", "==", record.clientId]] }));
  if (!contract) return;
  const units = contractErpUnits(contract.items);
  const due = plan.scheduledOff.filter((s) => units.has(s.code) && units.get(s.code) === null);
  if (due.length === 0) return;
  const changes = (await list<ErpChangeRequest>(COLLECTIONS.erpChangeRequests, { where: [["clientId", "==", record.clientId]] })).filter(
    (c) => c.environment === record.environment && c.kind === "licenca" && c.status === "aplicada",
  );
  const groups = new Map<string, { change: ErpChangeRequest | null; items: LicenseSweepPlan["scheduledOff"] }>();
  for (const s of due) {
    const change = schedulingChange(changes, s.code, s.effectiveAt);
    const key = change?.id ?? "";
    const group = groups.get(key) ?? { change, items: [] };
    group.items.push(s);
    groups.set(key, group);
  }
  for (const { change, items } of groups.values()) {
    const codes = items.map((s) => s.code);
    const day = items.map((s) => s.day).sort()[0];
    const owner = { id: `licença ${record.id}`, clientId: record.clientId, taskKey: `erp-retirada-agendada:${record.id}:${codes.join(",")}:${day}`, scheduledDay: day };
    const source: ModuleRemovalSource = change
      ? { ...removalSourceOf(change), ...owner }
      : { ...owner, actor: SWEEP_ACTOR, changeId: null, licenseVersion: null, reason: "Desligamento agendado no ERP chegou à data." };
    const r = await removeErpModules(source, contract.id, codes);
    if (r.status === "aditivo") out.removed += codes.length;
    else if (r.status === "manual") out.manual += codes.length;
    else if (r.status === "falhou") out.errors.push(`${record.id}: ${r.message}`);
  }
}

export async function erpLicenseSweep(now: Date = new Date()): Promise<ErpLicenseSweepResult> {
  const out: ErpLicenseSweepResult = { skipped: false, licenses: 0, trialEnding: 0, trialEnded: 0, removed: 0, manual: 0, errors: [] };
  const config = getErpConfig();
  if (!config) return { ...out, skipped: true, reason: "integração com o ERP não configurada" };
  const environment = config.environment;
  const today = dateKey(now);
  const [records, links] = await Promise.all([
    list<ErpLicenseRecord>(COLLECTIONS.erpLicenses, { where: [["environment", "==", environment]] }),
    list<ErpLink>(COLLECTIONS.erpLinks, { where: [["environment", "==", environment]] }),
  ]);
  // Vínculo encerrado: a empresa não usa mais o ERP pelo INTEROS (nada a avisar nem a tirar).
  const linked = new Set(links.filter((l) => l.status === "ativo").map((l) => l.id));
  let nameOf: ((code: string) => string) | null = null;
  for (const record of records) {
    if (!record.current || !linked.has(record.linkId)) continue;
    out.licenses += 1;
    const plan = planLicenseSweep({ items: record.current.items, now, today, dateOf: (iso) => dateKey(iso) });
    if (!plan.trialEnding.length && !plan.trialEnded.length && !plan.scheduledOff.length) continue;
    try {
      nameOf ??= await unitNames(environment);
      if (plan.trialEnding.length || plan.trialEnded.length) {
        const client = await getById<Client>(COLLECTIONS.clients, record.clientId);
        await trialTasks(record, plan, client?.tradeName ?? "cliente", nameOf, out);
      }
      if (plan.scheduledOff.length) await scheduledRemovals(record, plan, out);
    } catch (error) {
      console.error(`[erp] rotina das licenças: falha na licença ${record.id}`, error);
      out.errors.push(`${record.id}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300));
    }
  }
  return out;
}
