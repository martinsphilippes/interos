import "server-only";
/**
 * Tarefas que o ERP gera no INTEROS, com id fixo por chave: a mesma entrega do ERP, a mesma alteração ou a mesma rodada
 * de rotina nunca viram duas tarefas (nem depois de concluída a primeira).
 *
 * - Comercial (`commercialTask`): pedido de módulo e limite atingido (eventos do ERP, src/server/erp/inbound.ts); teste
 *   grátis que acaba ou acabou sem contratar (rotina diária, src/server/erp/license-sweep.ts, etapa 2c-2).
 * - Implantação (`implementationTask`): módulo cobrado com implantação ligado no ERP (etapa 2c da seção 22.1 de
 *   docs/central-de-produtos.md).
 */
import { createHash } from "node:crypto";
import { COLLECTIONS, type Client, type Task, type User, type UserRef } from "@/domain/types";
import type { DepartmentKey } from "@/domain/constants";
import { getById } from "@/server/db";
import { createTaskInternal } from "@/server/tasks/service";
import { getDepartmentManager } from "@/server/workflow/service";

const DAY_MS = 86_400_000;
const sha = (value: string, size: number) => createHash("sha256").update(value, "utf8").digest("hex").slice(0, size);

/** Id fixo da tarefa de uma chave (o mesmo pedido, ou o mesmo limite no mês, nunca vira duas tarefas). */
export function erpTaskId(key: string): string {
  return `tsk_erp_${sha(key, 32)}`;
}

/**
 * Tarefa comercial (uma por chave, com id fixo: entregas simultâneas não duplicam) para o comercial do cliente, ou o CS
 * se não houver; sem responsável ativo, fica sem responsável no departamento de vendas. O responsável é avisado pela
 * notificação padrão de tarefa atribuída. Prazo padrão: 2 dias (`dueAt` troca; ex.: o fim do teste grátis).
 */
export async function commercialTask(input: {
  clientId: string;
  key: string;
  title: string;
  description: string;
  actor: UserRef;
  dueAt?: string;
  origin?: "evento" | "automacao";
}): Promise<{ created: boolean; outcome: string }> {
  const id = erpTaskId(input.key);
  const existing = await getById<Task>(COLLECTIONS.tasks, id);
  if (existing) return { created: false, outcome: `tarefa de ${existing.assigneeName ?? "vendas, sem responsável"}.` };
  const client = await getById<Client>(COLLECTIONS.clients, input.clientId);
  const candidates: { id: string | undefined; department: DepartmentKey }[] = [
    { id: client?.ownerSalesId, department: "vendas" },
    { id: client?.ownerCsId, department: "cs" },
  ];
  let assignee: User | null = null;
  let department: DepartmentKey = "vendas";
  for (const c of candidates) {
    if (!c.id) continue;
    const user = await getById<User>(COLLECTIONS.users, c.id);
    if (user && user.active !== false) {
      assignee = user;
      department = c.department;
      break;
    }
  }
  const task = await createTaskInternal(
    {
      id,
      title: input.title.slice(0, 200),
      description: input.description,
      clientId: input.clientId,
      assigneeId: assignee?.id,
      departmentId: department,
      priority: "alta",
      dueAt: input.dueAt ?? new Date(Date.now() + 2 * DAY_MS).toISOString(),
      origin: input.origin ?? "evento",
      sourceEventId: input.key,
      tags: ["erp", "oportunidade"],
    },
    input.actor,
  );
  return { created: true, outcome: `Tarefa criada para ${task.assigneeName ?? "vendas (cliente sem responsável comercial)"}.` };
}

/**
 * Módulo cobrado com implantação ligado no ERP (decisão 4 de 30/12/2026): tarefa para o gestor da Implantação agendar
 * com o cliente, uma por chave (a alteração). Sem gestor cadastrado, fica sem responsável no departamento. Sem valores:
 * quem agenda a implantação não precisa ver o preço.
 */
export async function implementationTask(input: { clientId: string; key: string; title: string; description: string; contractId: string | null; actor: UserRef }): Promise<{ created: boolean }> {
  const id = erpTaskId(input.key);
  if (await getById<Task>(COLLECTIONS.tasks, id)) return { created: false };
  const manager = await getDepartmentManager("implantacao");
  await createTaskInternal(
    {
      id,
      title: input.title.slice(0, 200),
      description: input.description,
      clientId: input.clientId,
      assigneeId: manager?.id,
      departmentId: "implantacao",
      priority: "media",
      dueAt: new Date(Date.now() + 2 * DAY_MS).toISOString(),
      ...(input.contractId ? { processType: "contract" as const, processId: input.contractId } : {}),
      origin: "automacao",
      sourceEventId: input.key,
      tags: ["erp", "implantacao"],
    },
    input.actor,
  );
  return { created: true };
}
