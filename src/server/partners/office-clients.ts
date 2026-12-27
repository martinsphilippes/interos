import "server-only";
/**
 * Portal do Contador — clientes próprios do escritório (seção 8.1): cadastrar, editar, inativar, importar, etiquetar,
 * definir quem cuida de cada um e indicar à Intercert. O escritório vem sempre da sessão do parceiro (quem chama confere
 * a permissão).
 *
 * Privacidade: a base é do escritório (controlador) e a Intercert só a guarda (operadora). Os eventos de auditoria,
 * que a equipe Intercert lê, levam só o escritório, quem fez e a quantidade — nunca nome ou documento de cliente. Só a
 * indicação, um ato explícito do escritório, manda os dados do cliente para a Intercert.
 */
import { COLLECTIONS } from "@/domain/types";
import {
  MAX_CLIENT_TAGS,
  MAX_IMPORT_ROWS,
  MAX_OFFICE_CLIENTS,
  MAX_TAG_LENGTH,
  checkOfficeClient,
  hasTag,
  officeClientId,
  parseTags,
  reviewImport,
  type OfficeClient,
  type OfficeClientDraft,
  type OfficeClientStatus,
  type OfficeDepartment,
} from "@/domain/partners/office-clients";
import { FieldValue, docdb } from "../docdb";
import { ORG_ID, batchSet, col, createIfAbsent, getById, list, nowIso, orgQuery, stripUndefined, update } from "../db";
import { BusinessError } from "../auth/error-classes";
import { emitEvent } from "../events";
import { activeOfficePerson } from "./office-people";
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
      const changes = Object.fromEntries(Object.entries(data).filter(([k, v]) => v !== undefined && String(v) !== String(current[k as keyof OfficeClient] ?? "")));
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

// ---------------------------------------------------------------------------
// Vários clientes de uma vez: etiqueta e responsável do departamento
// ---------------------------------------------------------------------------

export type ClientGroup = { kind: "etiqueta"; tag: string } | { kind: "responsavel"; department: OfficeDepartment; personId: string };

function withTag(c: OfficeClient, tag: string, put: boolean): OfficeClient | null {
  if (put === hasTag(c, tag)) return null;
  const tags = put ? [...(c.tags ?? []), tag] : (c.tags ?? []).filter((t) => !hasTag({ tags: [t] }, tag));
  if (tags.length > MAX_CLIENT_TAGS) throw new BusinessError(`${c.tradeName} já tem ${MAX_CLIENT_TAGS} etiquetas.`);
  return { ...c, tags: tags.length ? tags : undefined };
}

function withOwner(c: OfficeClient, department: OfficeDepartment, personId: string, put: boolean): OfficeClient | null {
  const { [department]: current, ...others } = c.owners ?? {};
  // Só tira de quem é da pessoa: outro pode ter mudado o responsável enquanto a tela estava aberta.
  if (put ? current === personId : current !== personId) return null;
  const owners = put ? { ...others, [department]: personId } : others;
  return { ...c, owners: Object.keys(owners).length ? owners : undefined };
}

/**
 * Põe clientes num grupo e tira outros, sem tocar nos demais: duas pessoas mudando ao mesmo tempo não se atropelam.
 * Devolve quantos mudaram.
 */
export async function changeClientGroup(officeId: string, group: ClientGroup, change: { add: readonly string[]; drop: readonly string[] }, actor: PartnerActor): Promise<number> {
  const [tag] = group.kind === "etiqueta" ? parseTags(group.tag) : [""];
  if (group.kind === "etiqueta" && (!tag || tag.length > MAX_TAG_LENGTH)) throw new BusinessError(`Informe a etiqueta, com até ${MAX_TAG_LENGTH} letras.`);
  if (group.kind === "responsavel") await activeOfficePerson(officeId, group.personId);
  const [add, drop] = [new Set(change.add), new Set(change.drop)];
  const now = nowIso();
  const count = await docdb.runTransaction(async (tx) => {
    const snap = await tx.get(orgQuery(COLLECTIONS.partnerOfficeClients, [["officeId", "==", officeId]]));
    const changed = snap.docs.flatMap((d) => {
      const put = add.has(d.id);
      if (put === drop.has(d.id)) return [];
      const client = { ...(d.data() as unknown as OfficeClient), id: d.id };
      return (group.kind === "etiqueta" ? withTag(client, tag, put) : withOwner(client, group.department, group.personId, put)) ?? [];
    });
    for (const { id, ...data } of changed) tx.set(col(COLLECTIONS.partnerOfficeClients).doc(id), stripUndefined({ ...data, updatedAt: now, updatedBy: actor.id }));
    return changed.length;
  });
  if (count) await audit(officeId, actor, group.kind === "etiqueta" ? "Escritório etiquetou clientes próprios" : "Escritório definiu quem cuida de clientes próprios", { action: group.kind, count });
  return count;
}
