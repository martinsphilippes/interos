import "server-only";
/** Portal do Contador — o que acompanha o cadastro de clientes do escritório (seção 8.1). */
import { after } from "next/server";
import type { PartnerContext } from "../auth/partner-session";
import { syncOfficeAsks } from "../partners/client-app-asks";
import { syncOfficeFinance } from "../partners/finance";
import { syncOfficeTasks } from "../partners/tasks";
import { relinkXmls, untilFree } from "../partners/xml";

/**
 * O cadastro decide quem entra em cada rotina do TaskInter, em cada pedido que se repete do AppInter e o que se repete no
 * financeiro: depois de responder, põe todos em dia. Se falhar, a varredura diária corrige.
 */
export function syncAfter(ctx: PartnerContext, clientIds?: string[]): void {
  const officeId = ctx.office.id;
  if (ctx.submodules.has("tarefas")) run("tarefas", () => syncOfficeTasks(officeId, new Date(), clientIds));
  if (ctx.submodules.has("app-cliente")) run("pedidos do app", () => syncOfficeAsks(officeId));
  if (ctx.submodules.has("financeiro-escritorio")) run("lançamentos do financeiro", () => syncOfficeFinance(officeId, new Date(), clientIds));
}

/** As notas do XMLInter que esperavam por estes clientes passam a ser deles. Se falhar, a varredura diária refaz. */
export function relinkAfter(ctx: PartnerContext, documents: readonly string[]): void {
  if (!documents.length || !ctx.submodules.has("xml")) return;
  run("notas do XMLInter", async () => {
    while (!(await untilFree(() => relinkXmls(ctx.office.id, documents))).done);
  });
}

function run(what: string, sync: () => Promise<unknown>): void {
  after(() => sync().then(() => undefined, (error) => console.error(`[portal-contador] ${what} não acompanharam o cadastro de clientes`, error)));
}
