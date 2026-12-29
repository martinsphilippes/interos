"use server";
/**
 * Portal do Contador — ações do XMLInter (seção 8.8). O envio dos XML e os downloads são rotas
 * (src/app/api/portal-contador/xml): o conteúdo não cabe numa Server Action.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/domain/types";
import type { XmlDetails } from "@/domain/partners/fiscal-xml";
import { MAX_IMPORT_ROWS, MAX_OFFICE_CLIENTS } from "@/domain/partners/office-clients";
import { XML_LAYOUTS } from "@/domain/partners/xml-export";
import { MAX_PROBLEMS } from "@/domain/partners/xml-import";
import { BusinessError, failAction } from "../auth/errors";
import { requirePortalPermission } from "../auth/partner-session";
import { importOfficeClients } from "../partners/office-clients";
import { XML_MAX_SELECTION, excuseNumbers, finishImport, markAsked, relinkXmls, removeOrphans, removeXmls, restoreNumbers, setNoMovement, startExport, undoImport } from "../partners/xml";
import { syncAfter } from "./client-sync";
import { actorOf } from "./http";
import { scopeOf } from "./scope";
import { checkXmlKeys, clientsWithNotes, getXmlImportRow, readXmlNote, type XmlImportRow, type XmlKeysCheck } from "./xml";

const id = z.string().trim().min(1).max(300);
const officeOf = z.object({ officeId: id }).passthrough();
const clientIds = z.array(id).min(1, "Escolha ao menos um cliente").max(MAX_OFFICE_CLIENTS);
const month = z.string().max(10);
const total = z.number().int().min(0).max(10_000_000);

function refresh() {
  revalidatePath("/portal-contador/xml");
  revalidatePath("/portal-contador");
}

// ---------------------------------------------------------------------------
// Importar
// ---------------------------------------------------------------------------

/** Encerra a importação depois do último lote e devolve o resumo dela. */
export async function finishXmlImportAction(input: unknown): Promise<ActionResult<XmlImportRow>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.xml.importar", { officeId });
    const { code, ...left } = z.object({ code: id, skipped: total, refused: total, problems: z.array(z.object({ file: z.string().max(500), reason: z.string().max(500) })).max(MAX_PROBLEMS) }).parse(input);
    const move = await finishImport(ctx.office.id, code, left, actorOf(ctx));
    refresh();
    return { ok: true, data: await getXmlImportRow(scopeOf(ctx), move) };
  } catch (error) {
    return failAction(error, "Não foi possível encerrar a importação", "portal-contador");
  }
}

export interface XmlTurn {
  /** Falso: ainda há notas, e a tela chama de novo. */
  done: boolean;
  notes: number;
}

export async function undoXmlImportAction(input: unknown): Promise<ActionResult<XmlTurn>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.xml.excluir", { officeId });
    const data = z.object({ id }).parse(input);
    const turn = await undoImport(ctx.office.id, data.id, actorOf(ctx));
    refresh();
    return { ok: true, data: turn };
  } catch (error) {
    return failAction(error, "Não foi possível desfazer a importação", "portal-contador");
  }
}

// ---------------------------------------------------------------------------
// Notas
// ---------------------------------------------------------------------------

/** O que só está no XML: produtos, serviço e observações. */
export async function readXmlNoteAction(input: unknown): Promise<ActionResult<XmlDetails>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.xml.ver", { officeId });
    const data = z.object({ id }).parse(input);
    return { ok: true, data: await readXmlNote(scopeOf(ctx), data.id) };
  } catch (error) {
    return failAction(error, "Não foi possível abrir a nota", "portal-contador");
  }
}

export async function removeXmlNotesAction(input: unknown): Promise<ActionResult<{ notes: number }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.xml.excluir", { officeId });
    const { ids } = z.object({ ids: z.array(id).max(XML_MAX_SELECTION) }).parse(input);
    const notes = await removeXmls(ctx.office.id, ids, actorOf(ctx));
    refresh();
    return { ok: true, data: { notes } };
  } catch (error) {
    return failAction(error, "Não foi possível excluir as notas", "portal-contador");
  }
}

/** Compara a relação de chaves (do Fisco ou do sistema do cliente) com as notas guardadas. Não grava nada. */
export async function checkXmlKeysAction(input: unknown): Promise<ActionResult<XmlKeysCheck>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.xml.ver", { officeId });
    const { keys } = z.object({ keys: z.array(z.string().max(60)).min(1, "Nenhuma chave de acesso encontrada").max(5_000, "Confira até 5.000 chaves por vez") }).parse(input);
    return { ok: true, data: await checkXmlKeys(scopeOf(ctx), keys) };
  } catch (error) {
    return failAction(error, "Não foi possível conferir as chaves", "portal-contador");
  }
}

// ---------------------------------------------------------------------------
// Conferir
// ---------------------------------------------------------------------------

/** O escritório abriu a conversa para pedir o que falta: fica anotado quem pediu e quando. */
export async function markXmlAskedAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.xml.conferir", { officeId });
    const data = z.object({ clientId: id, months: z.array(month).min(1).max(120) }).parse(input);
    await markAsked(ctx.office.id, data.clientId, data.months, actorOf(ctx));
    refresh();
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível anotar o pedido", "portal-contador");
  }
}

export async function setXmlNoMovementAction(input: unknown): Promise<ActionResult<{ changed: number }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.xml.conferir", { officeId });
    const data = z.object({ clientIds, month, on: z.boolean() }).parse(input);
    const changed = await setNoMovement(ctx.office.id, data.clientIds, data.month, data.on, actorOf(ctx));
    refresh();
    return { ok: true, data: { changed } };
  } catch (error) {
    return failAction(error, "Não foi possível marcar o mês", "portal-contador");
  }
}

const rangeSchema = z.object({ seriesId: id, from: z.number().int().positive(), to: z.number().int().positive() });

export async function excuseXmlNumbersAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.xml.conferir", { officeId });
    const data = rangeSchema.extend({ reason: z.string().max(500) }).parse(input);
    await excuseNumbers(ctx.office.id, data, actorOf(ctx));
    refresh();
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível dispensar os números", "portal-contador");
  }
}

export async function restoreXmlNumbersAction(input: unknown): Promise<ActionResult<null>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.xml.conferir", { officeId });
    await restoreNumbers(ctx.office.id, rangeSchema.parse(input));
    refresh();
    return { ok: true, data: null };
  } catch (error) {
    return failAction(error, "Não foi possível voltar a cobrar os números", "portal-contador");
  }
}

// ---------------------------------------------------------------------------
// Sem cliente
// ---------------------------------------------------------------------------

export interface XmlRegistration extends XmlTurn {
  created: number;
  /** CNPJ ou CPF que não são válidos. */
  failed: number;
}

/** Cadastra quem aparece nas notas e já liga as notas a ele. Quem já é cliente só tem as notas ligadas. */
export async function registerXmlClientsAction(input: unknown): Promise<ActionResult<XmlRegistration>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.meus-clientes.gerir", { officeId });
    const { clients } = z
      .object({ clients: z.array(z.object({ document: z.string().trim().max(20), name: z.string().trim().min(1, "Informe o nome do cliente").max(200) })).min(1, "Escolha ao menos um").max(MAX_IMPORT_ROWS) })
      .parse(input);
    const drafts = clients.map(({ document, name }) => ({ document, tradeName: name, legalName: document.length === 14 ? name : undefined }));
    const { created, failed } = await importOfficeClients(ctx.office.id, drafts, { updateExisting: false }, actorOf(ctx));
    if (created) {
      syncAfter(ctx);
      revalidatePath("/portal-contador/meus-clientes");
    }
    const turn = await relinkXmls(
      ctx.office.id,
      clients.map((c) => c.document),
    );
    refresh();
    return { ok: true, data: { created, failed, ...turn } };
  } catch (error) {
    return failAction(error, "Não foi possível cadastrar", "portal-contador");
  }
}

/** Exclui as notas em que este CNPJ ou CPF aparece e ninguém é cliente. */
export async function removeXmlOrphansAction(input: unknown): Promise<ActionResult<XmlTurn>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.xml.excluir", { officeId });
    const { document } = z.object({ document: z.string().trim().min(1).max(20) }).parse(input);
    const turn = await removeOrphans(ctx.office.id, document, actorOf(ctx));
    refresh();
    return { ok: true, data: turn };
  } catch (error) {
    return failAction(error, "Não foi possível excluir as notas", "portal-contador");
  }
}

// ---------------------------------------------------------------------------
// Exportar
// ---------------------------------------------------------------------------

/** Abre a exportação: o arquivo desce pela rota `exportar/<id>`. `clientIds: null` = todos os que têm nota nestes meses. */
export async function startXmlExportAction(input: unknown): Promise<ActionResult<{ id: string; notes: number }>> {
  try {
    const { officeId } = officeOf.parse(input);
    const ctx = await requirePortalPermission("contador.xml.exportar", { officeId });
    const data = z.object({ clientIds: clientIds.nullable(), months: z.array(month).min(1, "Escolha ao menos um mês").max(12, "Escolha até 12 meses por vez"), layout: z.enum(XML_LAYOUTS), onlyNew: z.boolean() }).parse(input);
    const chosen = data.clientIds ?? (await clientsWithNotes(scopeOf(ctx), data.months));
    if (!chosen.length) throw new BusinessError("Nenhuma nota para exportar.");
    const move = await startExport(ctx.office.id, { ...data, clientIds: chosen }, actorOf(ctx));
    return { ok: true, data: { id: move.id, notes: move.notes } };
  } catch (error) {
    return failAction(error, "Não foi possível exportar as notas", "portal-contador");
  }
}
