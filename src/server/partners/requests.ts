import "server-only";
/**
 * Portal do Contador — pedidos do escritório à Intercert (docs/portal-contador/03-especificacao.md, seção 7.2):
 * - cadastro de cliente: fica na carteira do escritório, fora do funil, até a Intercert aprovar (D-C2); aprovado, vira
 *   lead com origem "contador" (Contador parceiro) e o escritório como autor; recusado com motivo — "já em atendimento
 *   pela Intercert" sem dizer de quem;
 * - correção de cadastro: só de cliente com vínculo ativo e a categoria cadastro; a Intercert aprova antes de gravar no
 *   cadastro mestre (D-C1), que gera `client.updated` na timeline do cliente.
 * Decidir é um "claim" na transação (pendente → decidido): duas pessoas na fila não decidem o mesmo pedido duas vezes.
 */
import { COLLECTIONS, type Client, type Lead } from "@/domain/types";
import { isValidCnpj, isValidCpf } from "@/domain/documents";
import { formatDocument } from "@/lib/format";
import { correctionDiff, hasCorrection, linkAllows } from "@/domain/partners/links";
import {
  CORRECTABLE_FIELD_LABELS,
  clientLinkId,
  type CorrectableField,
  type PartnerClientLink,
  type PartnerCorrectionData,
  type PartnerOffice,
  type PartnerRegistrationData,
  type PartnerRequest,
} from "@/domain/partners/types";
import { FieldValue, docdb } from "../docdb";
import { col, create, getById, list, nowIso, txGetOwn, update } from "../db";
import { BusinessError } from "../auth/errors";
import { emitEvent } from "../events";
import { createLead } from "../marketing/service";
import { createLeadSchema } from "../marketing/schemas";
import type { PartnerActor } from "./service";

const requestRef = (id: string) => col(COLLECTIONS.partnerRequests).doc(id);

async function loadOffice(id: string): Promise<PartnerOffice> {
  const office = await getById<PartnerOffice>(COLLECTIONS.partnerOffices, id);
  if (!office) throw new BusinessError("Escritório parceiro não encontrado.");
  return office;
}

function cleanDocument(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  const valid = digits.length === 11 ? isValidCpf(digits) : digits.length === 14 ? isValidCnpj(digits) : false;
  if (!valid) throw new BusinessError("CPF ou CNPJ inválido: confira os números.");
  return digits;
}

const opt = (v: string | undefined) => (v && v.trim() ? v.trim() : undefined);

async function audit(type: "partner.request_created" | "partner.request_approved" | "partner.request_rejected", actor: PartnerActor, office: Pick<PartnerOffice, "id" | "name">, request: PartnerRequest, title: string, description?: string, extra: Record<string, unknown> = {}) {
  await emitEvent({
    type,
    actor: { id: actor.id, name: actor.name },
    entity: { type: "partner_office", id: office.id },
    title,
    description,
    payload: { officeId: office.id, officeName: office.name, actorKind: actor.kind, requestId: request.id, kind: request.kind, clientId: request.clientId, ...extra },
  });
}

// ---------------------------------------------------------------------------
// Pedidos do escritório
// ---------------------------------------------------------------------------

export interface RegistrationInput {
  tradeName: string;
  legalName?: string;
  document: string;
  contactName: string;
  email?: string;
  phone?: string;
  city?: string;
  state?: string;
  note?: string;
}

/** Cadastro de cliente pelo escritório: fica pendente (na carteira, fora do funil) até a Intercert decidir. */
export async function createRegistrationRequest(officeId: string, input: RegistrationInput, actor: PartnerActor): Promise<PartnerRequest> {
  const office = await loadOffice(officeId);
  const registration: PartnerRegistrationData = {
    tradeName: input.tradeName.trim(),
    legalName: opt(input.legalName),
    document: cleanDocument(input.document),
    contactName: input.contactName.trim(),
    email: opt(input.email)?.toLowerCase(),
    phone: opt(input.phone),
    city: opt(input.city),
    state: opt(input.state)?.toUpperCase(),
  };
  if (!registration.email && !registration.phone) throw new BusinessError("Informe o telefone ou o e-mail do contato do cliente.");
  const pending = await list<PartnerRequest>(COLLECTIONS.partnerRequests, {
    where: [
      ["officeId", "==", office.id],
      ["kind", "==", "cadastro"],
      ["status", "==", "pendente"],
    ],
  });
  if (pending.some((r) => r.registration?.document === registration.document)) throw new BusinessError("Este cliente já foi enviado e está aguardando a Intercert.");
  const request = await create<PartnerRequest>(COLLECTIONS.partnerRequests, {
    officeId: office.id,
    kind: "cadastro",
    status: "pendente",
    requestedBy: actor.id,
    requestedByName: actor.name,
    registration,
    note: opt(input.note),
  });
  await audit("partner.request_created", actor, office, request, `${office.name} cadastrou o cliente ${registration.tradeName}`, `${formatDocument(registration.document)} · aguardando a Intercert`);
  return request;
}

/** Pedido de correção: só de cliente com vínculo ativo e a categoria cadastro; só o que muda. */
export async function createCorrectionRequest(officeId: string, clientId: string, requested: PartnerCorrectionData, note: string | undefined, actor: PartnerActor): Promise<PartnerRequest> {
  const office = await loadOffice(officeId);
  const link = await getById<PartnerClientLink>(COLLECTIONS.partnerClientLinks, clientLinkId(office.id, clientId));
  if (!link || link.officeId !== office.id || !linkAllows(link, "cadastro")) throw new BusinessError("Cliente não encontrado na carteira do escritório.");
  const client = await getById<Client>(COLLECTIONS.clients, clientId);
  if (!client) throw new BusinessError("Cliente não encontrado na carteira do escritório.");
  const correction = correctionDiff(client, requested);
  if (!hasCorrection(correction)) throw new BusinessError("Nada mudou em relação ao cadastro atual.");
  const pending = await list<PartnerRequest>(COLLECTIONS.partnerRequests, {
    where: [
      ["officeId", "==", office.id],
      ["clientId", "==", clientId],
      ["status", "==", "pendente"],
    ],
  });
  if (pending.some((r) => r.kind === "correcao")) throw new BusinessError("Já existe um pedido de correção deste cliente aguardando a Intercert.");
  const request = await create<PartnerRequest>(COLLECTIONS.partnerRequests, {
    officeId: office.id,
    kind: "correcao",
    status: "pendente",
    requestedBy: actor.id,
    requestedByName: actor.name,
    clientId,
    clientName: client.tradeName,
    correction,
    note: opt(note),
  });
  const fields = (Object.keys(correction) as CorrectableField[]).map((f) => CORRECTABLE_FIELD_LABELS[f]).join(", ");
  await audit("partner.request_created", actor, office, request, `${office.name} pediu correção do cadastro de ${client.tradeName}`, fields);
  return request;
}

// ---------------------------------------------------------------------------
// Decisão da Intercert
// ---------------------------------------------------------------------------

/** Passa o pedido de pendente para decidido na transação; já decidido = erro (ninguém decide duas vezes). */
async function claim(requestId: string, patch: Record<string, unknown>): Promise<PartnerRequest> {
  return docdb.runTransaction(async (tx) => {
    const snap = await txGetOwn(tx, requestRef(requestId));
    if (!snap) throw new BusinessError("Pedido não encontrado.");
    const current = { ...(snap.data() as object), id: snap.id } as PartnerRequest;
    if (current.status !== "pendente") throw new BusinessError("Este pedido já foi decidido.");
    tx.update(requestRef(requestId), { ...patch, updatedAt: nowIso() });
    return current;
  });
}

/** Devolve o pedido à fila quando a aplicação falhou depois do claim (nada fica "aprovado" sem efeito). */
async function release(requestId: string): Promise<void> {
  await requestRef(requestId).update({
    status: "pendente",
    reviewedBy: FieldValue.delete(),
    reviewedByName: FieldValue.delete(),
    reviewedAt: FieldValue.delete(),
    decisionNote: FieldValue.delete(),
    updatedAt: nowIso(),
  });
}

/** Aprova: cadastro vira lead no funil (origem contador); correção grava no cadastro mestre. */
export async function approvePartnerRequest(requestId: string, decisionNote: string | undefined, actor: PartnerActor): Promise<{ leadId?: string }> {
  const now = nowIso();
  const request = await claim(requestId, { status: "aprovada", reviewedBy: actor.id, reviewedByName: actor.name, reviewedAt: now, decisionNote: opt(decisionNote) ?? FieldValue.delete() });
  try {
    const office = await loadOffice(request.officeId);
    if (request.kind === "cadastro" && request.registration) {
      const r = request.registration;
      const input = createLeadSchema.parse({
        name: r.contactName,
        company: r.tradeName,
        phone: r.phone,
        email: r.email,
        city: r.city,
        state: r.state,
        origin: "contador",
        productInterestIds: [],
        consent: false,
        notes: `Cadastrado pelo escritório parceiro ${office.name} (${request.requestedByName}) no Portal do Contador. ${r.legalName ? `Razão social: ${r.legalName}. ` : ""}Documento: ${formatDocument(r.document)}.${request.note ? ` Observação do escritório: ${request.note}` : ""}`,
      });
      const lead = await createLead(input, { id: actor.id, name: actor.name });
      // D4: a venda que nascer deste lead é do escritório que indicou (o motor de comissões lê daqui).
      await update<Lead>(COLLECTIONS.leads, lead.id, { partnerReferral: { officeId: office.id, requestId } });
      await update<PartnerRequest>(COLLECTIONS.partnerRequests, requestId, { leadId: lead.id });
      await audit("partner.request_approved", actor, office, request, `Cadastro de ${r.tradeName} aprovado: lead no funil`, opt(decisionNote), { leadId: lead.id, document: r.document });
      return { leadId: lead.id };
    }
    if (request.kind === "correcao" && request.clientId && request.correction) {
      await applyCorrection(office, request, actor);
      await audit("partner.request_approved", actor, office, request, "Correção de cadastro aprovada e gravada", opt(decisionNote));
      return {};
    }
    throw new BusinessError("Pedido sem dados para aplicar.");
  } catch (error) {
    await release(requestId).catch((e) => console.error("[parceiros] falha ao devolver o pedido à fila", e));
    throw error;
  }
}

/** Grava a correção no cadastro mestre (endereço campo a campo) e registra `client.updated` com o de → para. */
async function applyCorrection(office: PartnerOffice, request: PartnerRequest, actor: PartnerActor): Promise<void> {
  const client = await getById<Client>(COLLECTIONS.clients, request.clientId!);
  if (!client) throw new BusinessError("Cliente não encontrado.");
  // O que ainda difere hoje (o cadastro pode ter mudado desde o pedido).
  const correction = correctionDiff(client, request.correction!);
  if (!hasCorrection(correction)) throw new BusinessError("O cadastro já está como o pedido: recuse o pedido com esse motivo.");
  const { address, ...fields } = correction;
  const patch: Partial<Client> = { ...fields, ...(address ? { address: { ...(client.address ?? {}), ...address } } : {}) };
  await update<Client>(COLLECTIONS.clients, client.id, patch);
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const [key, value] of Object.entries(fields)) changes[key] = { from: (client as unknown as Record<string, unknown>)[key] ?? null, to: value };
  if (address) changes.address = { from: client.address ?? null, to: patch.address };
  const labels = (Object.keys(correction) as CorrectableField[]).map((f) => CORRECTABLE_FIELD_LABELS[f]);
  await emitEvent({
    type: "client.updated",
    actor: { id: actor.id, name: actor.name },
    clientId: client.id,
    entity: { type: "client", id: client.id },
    title: "Cadastro do cliente corrigido a pedido do escritório parceiro",
    description: `${office.name}: ${labels.join(", ")}`,
    payload: { changed: labels, changes, partnerOfficeId: office.id, partnerRequestId: request.id },
  });
}

/** Recusa com motivo; `duplicate` = o cliente já está em atendimento pela Intercert (o escritório não sabe de quem). */
export async function rejectPartnerRequest(requestId: string, decisionNote: string, duplicate: boolean, actor: PartnerActor): Promise<void> {
  const note = decisionNote.trim();
  if (note.length < 3) throw new BusinessError("Informe o motivo da recusa (o escritório vai ler).");
  const request = await claim(requestId, { status: "recusada", reviewedBy: actor.id, reviewedByName: actor.name, reviewedAt: nowIso(), decisionNote: note, duplicate });
  const office = await loadOffice(request.officeId);
  const subject = request.kind === "cadastro" ? `Cadastro de ${request.registration?.tradeName ?? "cliente"}` : "Correção de cadastro";
  await audit("partner.request_rejected", actor, office, request, `${subject} recusado`, note, { duplicate });
}

/** Para quem revisa: clientes com o mesmo documento e leads com o mesmo e-mail ou telefone (nunca vai ao escritório). */
export async function registrationDuplicates(registration: PartnerRegistrationData): Promise<{ clients: { id: string; tradeName: string; status: string }[]; leads: { id: string; name: string; status: string }[] }> {
  const clients = await list<Client>(COLLECTIONS.clients, { where: [["document", "==", registration.document]] });
  const leadMatches: Lead[] = [];
  if (registration.email) leadMatches.push(...(await list<Lead>(COLLECTIONS.leads, { where: [["email", "==", registration.email]] })));
  if (registration.phone) leadMatches.push(...(await list<Lead>(COLLECTIONS.leads, { where: [["phone", "==", registration.phone]] })));
  const leads = [...new Map(leadMatches.map((l) => [l.id, l])).values()];
  return { clients: clients.map((c) => ({ id: c.id, tradeName: c.tradeName, status: c.status })), leads: leads.map((l) => ({ id: l.id, name: l.name, status: l.status })) };
}
