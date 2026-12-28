"use server";
/**
 * Portal do Contador — ações de "Meus clientes" (seção 8.1). O escritório é sempre o da sessão; o `officeId` da tela só
 * recusa quando o escritório ativo mudou em outra aba.
 */
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import type { ActionResult } from "@/domain/types";
import { MAX_IMPORT_ROWS, MAX_OFFICE_CLIENTS, OFFICE_CLIENT_STATUSES, type SheetReading } from "@/domain/partners/office-clients";
import { BusinessError, failAction } from "../auth/errors";
import { requirePortalPermission, type PartnerContext } from "../auth/partner-session";
import { syncOfficeAsks } from "../partners/client-app-asks";
import { syncOfficeFinance } from "../partners/finance";
import { changeClientGroup, createOfficeClient, importOfficeClients, referOfficeClient, setOfficeClientStatus, updateOfficeClient, type ImportOutcome } from "../partners/office-clients";
import { readClientsFile } from "../partners/office-clients-sheet";
import type { PartnerActor } from "../partners/service";
import { syncOfficeTasks } from "../partners/tasks";
import { listOfficeClients } from "./office-clients";
import { scopeOf } from "./scope";

const PATH = "/portal-contador/meus-clientes";
const officeOf = z.object({ officeId: z.string().trim().min(1).max(200) }).passthrough();
const idOf = z.object({ id: z.string().trim().min(1).max(300) });
const cell = z.string().max(500).optional();
const draftSchema = z.object({ document: cell, tradeName: cell, legalName: cell, taxRegime: cell, contactName: cell, email: cell, phone: cell, city: cell, state: cell, externalCode: cell, tags: cell });
const actorOf = (ctx: PartnerContext): PartnerActor => ({ kind: "parceiro", id: ctx.user.id, name: ctx.user.name });

function refresh() {
  revalidatePath(PATH);
  revalidatePath("/portal-contador");
}

/**
 * O cadastro decide quem entra em cada rotina do TaskInter, em cada pedido que se repete do AppInter e o que se repete no
 * financeiro: depois de responder, põe todos em dia. Se falhar, a varredura diária corrige.
 */
function syncAfter(ctx: PartnerContext, clientIds?: string[]) {
  const officeId = ctx.office.id;
  const run = (what: string, sync: () => Promise<unknown>) => after(() => sync().then(() => undefined, (error) => console.error(`[portal-contador] ${what} não acompanharam o cadastro de clientes`, error)));
  if (ctx.submodules.has("tarefas")) run("tarefas", () => syncOfficeTasks(officeId, new Date(), clientIds));
  if (ctx.submodules.has("app-cliente")) run("pedidos do app", () => syncOfficeAsks(officeId));
  if (ctx.submodules.has("financeiro-escritorio")) run("lançamentos do financeiro", () => syncOfficeFinance(officeId, new Date(), clientIds));
}

export async function saveOfficeClientAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.meus-clientes.gerir", { officeId });
    const { id } = idOf.partial().parse(input);
    const draft = draftSchema.parse(input);
    const actor = actorOf(ctx);
    const clientId = id ?? (await createOfficeClient(ctx.office.id, draft, actor)).id;
    if (id) await updateOfficeClient(ctx.office.id, id, draft, actor);
    syncAfter(ctx, [clientId]);
    refresh();
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível salvar o cliente", "portal-contador");
  }
}

export async function setOfficeClientStatusAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.meus-clientes.gerir", { officeId });
    const { id, status } = idOf.extend({ status: z.enum(OFFICE_CLIENT_STATUSES) }).parse(input);
    await setOfficeClientStatus(ctx.office.id, id, status, actorOf(ctx));
    syncAfter(ctx, [id]);
    refresh();
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível mudar a situação", "portal-contador");
  }
}

/** Põe a etiqueta em alguns clientes e tira de outros. */
export async function tagOfficeClientsAction(input: unknown): Promise<ActionResult<{ changed: number }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.meus-clientes.gerir", { officeId });
    const ids = z.array(idOf.shape.id).max(MAX_OFFICE_CLIENTS);
    const { tag, add, drop } = z.object({ tag: z.string().trim().min(1, "Informe a etiqueta").max(100), add: ids, drop: ids }).parse(input);
    const changed = await changeClientGroup(ctx.office.id, { kind: "etiqueta", tag }, { add, drop }, actorOf(ctx));
    if (changed) syncAfter(ctx, [...add, ...drop]);
    refresh();
    revalidatePath("/portal-contador/tarefas", "layout");
    return { ok: true, data: { changed } };
  } catch (error) {
    return failAction(error, "Não foi possível etiquetar os clientes", "portal-contador");
  }
}

export interface ImportPreview extends SheetReading {
  /** Documentos já cadastrados no escritório que aparecem no arquivo ou podem ser digitados na revisão. */
  existing: string[];
}

/** Lê o arquivo e devolve as linhas para revisão. Não grava nada. */
export async function readOfficeClientsFileAction(form: FormData): Promise<ActionResult<ImportPreview>> {
  try {
    const ctx = await requirePortalPermission("contador.meus-clientes.importar", { officeId: String(form.get("officeId") ?? "") });
    const file = form.get("arquivo");
    if (!file || typeof file === "string" || !file.size) throw new BusinessError("Escolha a planilha (.xlsx ou .csv).");
    const reading = await readClientsFile(file.name, Buffer.from(await file.arrayBuffer()));
    const existing = (await listOfficeClients(scopeOf(ctx))).map((c) => c.document);
    return { ok: true, data: { ...reading, existing } };
  } catch (error) {
    return failAction(error, "Não foi possível ler a planilha", "portal-contador");
  }
}

/** Grava as linhas revisadas (tudo é conferido de novo no servidor). */
export async function importOfficeClientsAction(input: unknown): Promise<ActionResult<ImportOutcome>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.meus-clientes.importar", { officeId });
    const data = z.object({ rows: z.array(draftSchema).min(1, "Nenhum cliente para importar").max(MAX_IMPORT_ROWS), updateExisting: z.boolean() }).parse(input);
    const outcome = await importOfficeClients(ctx.office.id, data.rows, { updateExisting: data.updateExisting }, actorOf(ctx));
    if (outcome.created + outcome.updated) syncAfter(ctx);
    refresh();
    return { ok: true, data: outcome };
  } catch (error) {
    return failAction(error, "Não foi possível importar os clientes", "portal-contador");
  }
}

export async function referOfficeClientAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.meus-clientes.indicar", { officeId });
    const { id, note } = idOf.extend({ note: z.string().trim().max(1000).optional() }).parse(input);
    await referOfficeClient(ctx.office.id, id, note, actorOf(ctx));
    refresh();
    revalidatePath("/portal-contador/clientes");
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível indicar o cliente", "portal-contador");
  }
}
