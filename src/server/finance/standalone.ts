/**
 * Cobrança sem contrato (domain/standalone-billing.ts): criada pelo Financeiro direto para um cliente. Depois de criada
 * é uma cobrança como as outras: boleto no banco, envio, régua, baixa, estorno, nota e cancelamento.
 */
import "server-only";
import { COLLECTIONS, type Billing, type Client, type UserRef } from "@/domain/types";
import { boletoPayerMissingFields, PAYER_FIELD_LABELS } from "@/domain/bradesco-cobranca";
import { monthlyDueDates } from "@/domain/standalone-billing";
import type { DataScope } from "@/server/auth/scope";
import { BusinessError } from "@/server/auth/error-classes";
import { batchSet, getById, list, newId, nextNumber, nowIso } from "@/server/db";
import { emitEvent } from "@/server/events";
import { billingProviderConnected } from "@/server/integrations/billing-provider";
import { dateKey, formatCurrency, formatDate } from "@/lib/format";
import { clientOwners, ownersPredicate } from "./access";
import { dueIso } from "./billing";
import { initialChargeStatus } from "./bank-emission";
import type { StandaloneBillingInput } from "./schemas";

export interface StandaloneClientOption {
  value: string;
  label: string;
  /** O que falta no cadastro para o banco registrar o boleto (só com o banco conectado). */
  missing: string[];
}

/** Clientes que podem ser cobrados sem contrato, no escopo da tela Cobranças (vendedor do cliente). */
export async function listStandaloneClients(scope: DataScope): Promise<StandaloneClientOption[]> {
  const [clients, allows] = await Promise.all([list<Client>(COLLECTIONS.clients), ownersPredicate(scope)]);
  const connected = billingProviderConnected();
  return clients
    .filter((c) => c.status !== "cancelado" && allows(clientOwners(c)))
    .map((c) => ({ value: c.id, label: c.document ? `${c.tradeName} · ${c.document}` : c.tradeName, missing: connected ? boletoPayerMissingFields(c).map((f) => PAYER_FIELD_LABELS[f]) : [] }))
    .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
}

export async function createStandaloneBillings(input: StandaloneBillingInput, actor: UserRef): Promise<Billing[]> {
  const client = await getById<Client>(COLLECTIONS.clients, input.clientId);
  if (!client) throw new BusinessError("Cliente não encontrado");
  if (client.status === "cancelado") throw new BusinessError("Cliente cancelado não recebe cobrança nova");
  if (input.dueDate < dateKey(new Date())) throw new BusinessError("O vencimento não pode ser no passado");
  const dueDates = monthlyDueDates(input.dueDate, input.months);
  // Clique repetido ou duas pessoas cobrando a mesma coisa: mesmo cliente, valor e vencimento, ainda em aberto.
  const same = (await list<Billing>(COLLECTIONS.billing, { where: [["clientId", "==", client.id]] })).find(
    (b) => !b.contractId && b.status !== "cancelada" && b.amount === input.amount && dueDates.includes(dateKey(b.dueDate)) && b.description?.toLowerCase() === input.description.toLowerCase(),
  );
  if (same) throw new BusinessError(`Este cliente já tem a cobrança ${same.reference} igual a esta (${input.description}, ${formatCurrency(same.amount)}, vence ${formatDate(same.dueDate)})`);

  const reference = await nextNumber("AV", { initFrom: { collection: COLLECTIONS.billing, field: "reference" } });
  const now = nowIso();
  const created = dueDates.map(
    (due, i): Billing => ({
      id: newId(COLLECTIONS.billing),
      organizationId: client.organizationId,
      clientId: client.id,
      reference,
      description: input.description,
      type: input.type,
      competence: due.slice(0, 7),
      ...(dueDates.length > 1 ? { installment: i + 1 } : {}),
      amount: input.amount,
      dueDate: dueIso(due),
      status: "aberta",
      method: "boleto",
      chargeStatus: initialChargeStatus(),
      createdAt: now,
      updatedAt: now,
      createdBy: actor.id,
    }),
  );
  await batchSet(created.map(({ id, ...data }) => ({ collection: COLLECTIONS.billing, id, data: data as Record<string, unknown> })));
  await emitEvent({
    type: "billing.created",
    actor,
    clientId: client.id,
    entity: { type: "billing", id: created[0].id },
    title: `Cobrança sem contrato ${reference}: ${input.description}`,
    description: `${created.length > 1 ? `${created.length} cobranças mensais de ` : ""}${formatCurrency(input.amount)} · ${created.length > 1 ? "1º vencimento" : "vence"} ${formatDate(created[0].dueDate)}`,
    department: "financeiro",
    payload: { clientId: client.id, reference, standalone: true, billingIds: created.map((b) => b.id), count: created.length, amount: input.amount, total: Math.round(input.amount * created.length * 100) / 100 },
  });
  return created;
}
