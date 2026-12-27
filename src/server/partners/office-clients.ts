import "server-only";
/**
 * Portal do Contador — clientes próprios do escritório (seção 8.1): cadastrar, editar, inativar, importar e indicar à
 * Intercert. O escritório vem sempre da sessão do parceiro (quem chama confere a permissão).
 *
 * Privacidade: a base é do escritório (controlador) e a Intercert só a guarda (operadora). Os eventos de auditoria,
 * que a equipe Intercert lê, levam só o escritório, quem fez e a quantidade — nunca nome ou documento de cliente. Só a
 * indicação, um ato explícito do escritório, manda os dados do cliente para a Intercert.
 */
import { COLLECTIONS } from "@/domain/types";
import {
  MAX_IMPORT_ROWS,
  MAX_OFFICE_CLIENTS,
  checkOfficeClient,
  officeClientId,
  reviewImport,
  type OfficeClient,
  type OfficeClientDraft,
  type OfficeClientStatus,
} from "@/domain/partners/office-clients";
import { FieldValue } from "../docdb";
import { ORG_ID, batchSet, col, createIfAbsent, getById, list, nowIso, update } from "../db";
import { BusinessError } from "../auth/error-classes";
import { emitEvent } from "../events";
import { createRegistrationRequest } from "./requests";
import type { PartnerActor } from "./service";

const NOT_FOUND = "Cliente não encontrado.";

const ownClients = async (officeId: string) => (await list<OfficeClient>(COLLECTIONS.partnerOfficeClients, { where: [["officeId", "==", officeId]] })).filter((c) => c.officeId === officeId);

async function ownClient(officeId: string, id: string): Promise<OfficeClient> {
  const c = await getById<OfficeClient>(COLLECTIONS.partnerOfficeClients, id);
  if (!c || c.officeId !== officeId) throw new BusinessError(NOT_FOUND);
  return c;
}

async function audit(officeId: string, actor: PartnerActor, title: string, payload: Record<string, unknown>) {
  await emitEvent({ type: "partner.office_clients_changed", actor: { id: actor.id, name: actor.name }, entity: { type: "partner_office", id: officeId }, title, payload: { officeId, actorKind: actor.kind, ...payload } });
}

function dataOf(draft: OfficeClientDraft) {
  const { data, errors } = checkOfficeClient(draft);
  if (!data) throw new BusinessError(`${Object.values(errors).join(". ")}.`);
  return data;
}

export async function createOfficeClient(officeId: string, draft: OfficeClientDraft, actor: PartnerActor): Promise<OfficeClient> {
  const data = dataOf(draft);
  if ((await ownClients(officeId)).length >= MAX_OFFICE_CLIENTS) throw new BusinessError(`O escritório chegou ao limite de ${MAX_OFFICE_CLIENTS} clientes. Fale com a Intercert.`);
  const { created, doc } = await createIfAbsent<OfficeClient>(COLLECTIONS.partnerOfficeClients, officeClientId(officeId, data.document), { ...data, officeId, status: "ativo", source: "manual", createdBy: actor.id, updatedBy: actor.id });
  if (!created) throw new BusinessError(`Este documento já está cadastrado${doc.status === "inativo" ? " (inativo): reative o cliente" : ""}.`);
  await audit(officeId, actor, "Escritório cadastrou um cliente próprio", { action: "criar", count: 1 });
  return doc;
}

/** Edita o cadastro. O documento não muda (é a identidade do cliente no escritório). */
export async function updateOfficeClient(officeId: string, id: string, draft: OfficeClientDraft, actor: PartnerActor): Promise<void> {
  const current = await ownClient(officeId, id);
  const { document, ...data } = dataOf({ ...draft, document: current.document });
  void document;
  // Campo apagado na tela sai do cadastro (undefined seria ignorado na gravação).
  const patch = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v ?? FieldValue.delete()]));
  await col(COLLECTIONS.partnerOfficeClients).doc(id).update({ ...patch, updatedBy: actor.id, updatedAt: nowIso() });
  await audit(officeId, actor, "Escritório alterou um cliente próprio", { action: "editar", count: 1 });
}

export async function setOfficeClientStatus(officeId: string, id: string, status: OfficeClientStatus, actor: PartnerActor): Promise<void> {
  const current = await ownClient(officeId, id);
  if (current.status === status) return;
  await update<OfficeClient>(COLLECTIONS.partnerOfficeClients, id, { status, updatedBy: actor.id });
  await audit(officeId, actor, status === "ativo" ? "Escritório reativou um cliente próprio" : "Escritório inativou um cliente próprio", { action: status, count: 1 });
}

export interface ImportOutcome {
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  failed: number;
}

/**
 * Grava as linhas revisadas. Confere tudo de novo (o navegador não é confiável): linha com erro ou repetida não entra;
 * já cadastrada só muda com `updateExisting`, e célula vazia nunca apaga o que está no cadastro.
 */
export async function importOfficeClients(officeId: string, drafts: readonly OfficeClientDraft[], options: { updateExisting: boolean }, actor: PartnerActor): Promise<ImportOutcome> {
  if (!drafts.length) throw new BusinessError("Nenhum cliente para importar.");
  if (drafts.length > MAX_IMPORT_ROWS) throw new BusinessError(`No máximo ${MAX_IMPORT_ROWS} clientes por vez. Divida a planilha.`);
  const existing = new Map((await ownClients(officeId)).map((c) => [c.document, c]));
  const reviewed = reviewImport(drafts, new Set(existing.keys()));
  const news = reviewed.filter((r) => r.situation === "novo");
  if (existing.size + news.length > MAX_OFFICE_CLIENTS) throw new BusinessError(`A importação passaria do limite de ${MAX_OFFICE_CLIENTS} clientes do escritório. Fale com a Intercert.`);
  const now = nowIso();
  const outcome: ImportOutcome = { created: 0, updated: 0, unchanged: 0, skipped: 0, failed: 0 };
  const writes: Parameters<typeof batchSet>[0] = [];
  for (const { situation, data } of reviewed) {
    if (situation === "erro" || !data) outcome.failed++;
    else if (situation === "repetido" || (situation === "existente" && !options.updateExisting)) outcome.skipped++;
    else if (situation === "novo") {
      outcome.created++;
      writes.push({ collection: COLLECTIONS.partnerOfficeClients, id: officeClientId(officeId, data.document), data: { ...data, officeId, organizationId: ORG_ID, status: "ativo", source: "importacao", createdAt: now, updatedAt: now, createdBy: actor.id, updatedBy: actor.id } });
    } else {
      const current = existing.get(data.document)!;
      const changes = Object.fromEntries(Object.entries(data).filter(([k, v]) => v !== undefined && v !== current[k as keyof OfficeClient]));
      if (!Object.keys(changes).length) outcome.unchanged++;
      else {
        outcome.updated++;
        writes.push({ collection: COLLECTIONS.partnerOfficeClients, id: current.id, data: { ...changes, updatedAt: now, updatedBy: actor.id }, merge: true });
      }
    }
  }
  if (writes.length) {
    await batchSet(writes);
    await audit(officeId, actor, `Escritório importou clientes próprios (${outcome.created} novos, ${outcome.updated} atualizados)`, { action: "importar", ...outcome });
  }
  return outcome;
}

/** Indica o cliente à Intercert: cria o pedido de cadastro de sempre (aprovado, vira lead com o escritório como autor). */
export async function referOfficeClient(officeId: string, id: string, note: string | undefined, actor: PartnerActor): Promise<void> {
  const c = await ownClient(officeId, id);
  if (!c.contactName) throw new BusinessError("Antes de indicar, informe no cadastro o contato do cliente.");
  const request = await createRegistrationRequest(officeId, { tradeName: c.tradeName, legalName: c.legalName, document: c.document, contactName: c.contactName, email: c.email, phone: c.phone, city: c.city, state: c.state, note }, actor);
  await update<OfficeClient>(COLLECTIONS.partnerOfficeClients, id, { referralRequestId: request.id, referredAt: request.createdAt, updatedBy: actor.id });
}
