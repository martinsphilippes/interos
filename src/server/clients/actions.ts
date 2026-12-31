"use server";

import { revalidatePath } from "next/cache";
import { BusinessError, PermissionError, can, failAction, requirePermission, requireUser } from "@/server/auth/session";
import { create, getById, getManyByIds, list, remove, update, nowIso, type CreateInput } from "@/server/db";
import { emitEvent } from "@/server/events";
import { auditChanges } from "@/server/audit";
import { formatCurrency, formatPhone } from "@/lib/format";
import { CLIENT_STATUS_LABELS } from "@/domain/constants";
import {
  COLLECTIONS,
  type ActionResult,
  type BaseEntity,
  type Client,
  type CollectionName,
  type ClientProduct,
  type Communication,
  type Contact,
  type CurrentUser,
  type Document,
  type Opportunity,
  type Product,
  type User,
  type UserRef,
} from "@/domain/types";
import {
  changeStatusSchema,
  contactEventSchema,
  contactSchema,
  createClientSchema,
  documentSchema,
  findDuplicatesSchema,
  noteSchema,
  removeContactSchema,
  removeDocumentSchema,
  updateDocumentSchema,
  updateClientSchema,
  updateContactSchema,
  upsellSchema,
} from "./schemas";
import { createWorkflowInstanceForClient } from "@/server/workflow/service";
import { syncContractSignersFromContact } from "@/server/finance/service";
import { canSeeClient, clientScope, scopeClients } from "./access";
import { createContact } from "./contacts";
import { documentViewer, nextDocumentVersion, removeClientDocument, updateClientDocument } from "./documents";

/**
 * Server Actions do módulo Clientes 360º.
 *
 * Padrão: requirePermission(chave do catálogo operacao.clientes.*) → validação zod → cliente dentro do escopo do
 * usuário (canSeeClient; fora dele = acesso negado) → mutação via db.ts → emitEvent (alimenta a timeline do cliente)
 * → revalidatePath das rotas afetadas. Falhas por failAction (ZodError, PermissionError e BusinessError viram
 * { ok: false, error } com a mensagem para o usuário).
 */

const actor = (user: CurrentUser): UserRef => ({ id: user.id, name: user.name });

function fail(error: unknown, fallback: string): { ok: false; error: string } {
  return failAction(error, fallback, "clients");
}

function revalidateClient(id?: string) {
  revalidatePath("/clientes");
  if (id) revalidatePath(`/clientes/${id}`);
}

/** Carrega o cliente e confere o escopo do usuário (Clientes 360º): fora dele = acesso negado. */
async function loadClient(user: CurrentUser, id: string): Promise<Client> {
  const client = await getById<Client>(COLLECTIONS.clients, id);
  if (!client) throw new BusinessError("Cliente não encontrado");
  if (!(await canSeeClient(user, client))) throw new PermissionError();
  return client;
}

/**
 * Regrava o documento inteiro (set sem merge). Diferente de `update`, campos opcionais que ficaram
 * `undefined` no patch são removidos do Firestore em vez de mantidos.
 */
async function replaceDoc<T extends BaseEntity>(name: CollectionName, current: T, patch: Partial<T>): Promise<void> {
  const { id, updatedAt: _previousUpdatedAt, ...rest } = current;
  void _previousUpdatedAt;
  await create<T>(name, { ...rest, ...patch } as CreateInput<T>, id);
}

// ---------------------------------------------------------------------------
// Duplicidade
// ---------------------------------------------------------------------------

export interface DuplicateMatch {
  id: string;
  tradeName: string;
  legalName: string;
  status: Client["status"];
  document?: string;
  phone?: string;
  email?: string;
  /** Motivos em português (ex.: "mesmo CNPJ"). */
  reasons: string[];
}

/** Procura clientes com o mesmo CNPJ/CPF, telefone, WhatsApp ou e-mail. */
export async function findDuplicates(input: unknown): Promise<ActionResult<{ matches: DuplicateMatch[] }>> {
  try {
    // Leitura chamada pelo formulário: exige ver a tela (viewGuard) e só compara com clientes do escopo do usuário.
    const user = await requirePermission("operacao.clientes.ver");
    const data = findDuplicatesSchema.parse(input);
    if (!data.document && !data.phone && !data.whatsapp && !data.whatsapp2 && !data.email) return { ok: true, data: { matches: [] } };
    const clients = scopeClients(await list<Client>(COLLECTIONS.clients), await clientScope(user));
    const digits = (v?: string) => (v ?? "").replace(/\D/g, "");
    const phones = [data.phone, data.whatsapp, data.whatsapp2].filter((p): p is string => Boolean(p));
    const matches: DuplicateMatch[] = [];
    for (const c of clients) {
      if (c.id === data.excludeId) continue;
      const reasons: string[] = [];
      if (data.document && digits(c.document) === data.document) reasons.push("mesmo CNPJ/CPF");
      const clientPhones = [digits(c.phone), digits(c.whatsapp), digits(c.whatsapp2)].filter(Boolean);
      if (phones.some((p) => clientPhones.includes(p))) reasons.push("mesmo telefone/WhatsApp");
      if (data.email && c.email?.toLowerCase() === data.email) reasons.push("mesmo e-mail");
      if (reasons.length > 0) {
        matches.push({ id: c.id, tradeName: c.tradeName, legalName: c.legalName, status: c.status, document: c.document, phone: c.phone ?? c.whatsapp, email: c.email, reasons });
      }
    }
    return { ok: true, data: { matches } };
  } catch (error) {
    return fail(error, "Não foi possível verificar duplicidade");
  }
}

// ---------------------------------------------------------------------------
// Cadastro e edição
// ---------------------------------------------------------------------------

export async function createClient(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const user = await requirePermission("operacao.clientes.criar");
    const data = createClientSchema.parse(input);
    const client = await create<Client>(COLLECTIONS.clients, {
      legalName: data.legalName,
      tradeName: data.tradeName,
      document: data.document,
      segment: data.segment,
      status: data.status,
      origin: data.origin,
      campaignId: data.campaignId,
      phone: data.phone,
      whatsapp: data.whatsapp,
      whatsapp2: data.whatsapp2,
      email: data.email,
      website: data.website,
      address: data.address,
      ownerSalesId: data.ownerSalesId ?? (user.departmentId === "vendas" ? user.id : undefined),
      ownerCsId: data.ownerCsId,
      mrr: 0,
      tags: data.tags,
      notes: data.notes,
      currentStage: data.status === "lead" ? "marketing" : "vendas",
      createdBy: user.id,
    });

    await emitEvent({
      type: "client.created",
      actor: actor(user),
      clientId: client.id,
      entity: { type: "client", id: client.id },
      title: `Cliente ${client.tradeName} cadastrado`,
      description: `Status inicial: ${CLIENT_STATUS_LABELS[client.status]}${client.origin ? ` · origem: ${client.origin}` : ""}`,
      department: user.departmentId,
      payload: { status: client.status, origin: client.origin, segment: client.segment },
    });

    // Jornada do cliente (template "jornada-cliente"). O serviço grava workflowInstanceId/currentStage
    // no cliente. Falha aqui não impede o cadastro.
    try {
      await createWorkflowInstanceForClient({ clientId: client.id, clientName: client.tradeName, actor: { ...actor(user), role: user.role } });
    } catch (error) {
      console.error("[clients] falha ao iniciar a jornada do cliente", error);
    }

    revalidateClient(client.id);
    return { ok: true, data: { id: client.id } };
  } catch (error) {
    return fail(error, "Não foi possível cadastrar o cliente");
  }
}

const TRACKED_FIELDS: { key: keyof Client; label: string }[] = [
  { key: "legalName", label: "razão social" },
  { key: "tradeName", label: "nome fantasia" },
  { key: "document", label: "CNPJ/CPF" },
  { key: "segment", label: "segmento" },
  { key: "origin", label: "origem" },
  { key: "phone", label: "telefone" },
  { key: "whatsapp", label: "WhatsApp" },
  { key: "whatsapp2", label: "segundo WhatsApp" },
  { key: "email", label: "e-mail" },
  { key: "website", label: "site" },
  { key: "ownerSalesId", label: "responsável comercial" },
  { key: "ownerCsId", label: "responsável de CS" },
  { key: "notes", label: "observações" },
];

export async function updateClient(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const user = await requirePermission("operacao.clientes.editar");
    const data = updateClientSchema.parse(input);
    const current = await loadClient(user, data.id);
    const patch: Partial<Client> = {
      legalName: data.legalName,
      tradeName: data.tradeName,
      document: data.document,
      segment: data.segment,
      origin: data.origin,
      campaignId: data.campaignId,
      phone: data.phone,
      whatsapp: data.whatsapp,
      whatsapp2: data.whatsapp2,
      email: data.email,
      website: data.website,
      address: data.address,
      ownerSalesId: data.ownerSalesId,
      ownerCsId: data.ownerCsId,
      tags: data.tags,
      notes: data.notes,
      // Opt-out: só muda quando o formulário envia o bloco (cadastros antigos continuam sem o campo).
      ...(data.communicationOptOut ? { communicationOptOut: data.communicationOptOut } : {}),
    };
    const changed = TRACKED_FIELDS.filter(({ key }) => (current[key] ?? "") !== (patch[key] ?? "")).map((f) => f.label);
    const addressChanged = JSON.stringify(current.address ?? {}) !== JSON.stringify(data.address ?? {});
    if (addressChanged) changed.push("endereço");
    if (data.communicationOptOut && JSON.stringify(current.communicationOptOut ?? {}) !== JSON.stringify(data.communicationOptOut)) changed.push("opt-out de comunicação");
    const tagsChanged = JSON.stringify([...(current.tags ?? [])].sort()) !== JSON.stringify([...data.tags].sort());
    if (tagsChanged) changed.push("tags");

    await replaceDoc<Client>(COLLECTIONS.clients, current, patch);

    // Auditoria (D29): valor anterior → novo; responsáveis gravados pelo NOME (legível no relatório e na timeline).
    const ownerIds = [current.ownerSalesId, current.ownerCsId, patch.ownerSalesId, patch.ownerCsId].filter((x): x is string => Boolean(x));
    const owners = await getManyByIds<User>(COLLECTIONS.users, ownerIds);
    const ownerName = (id: string | undefined): string | undefined => (id ? (owners.get(id)?.name ?? id) : undefined);
    const view = (c: Partial<Client>): Partial<Client> => ({ ...c, ownerSalesId: ownerName(c.ownerSalesId), ownerCsId: ownerName(c.ownerCsId), tags: c.tags && c.tags.length ? [...c.tags].sort() : undefined });
    const audit = auditChanges<Client>(view(current), view({ ...current, ...patch }), [...TRACKED_FIELDS.map((f) => f.key), "address", "tags", "communicationOptOut"]);

    await emitEvent({
      type: "client.updated",
      actor: actor(user),
      clientId: data.id,
      entity: { type: "client", id: data.id },
      title: "Cadastro do cliente atualizado",
      description: changed.length > 0 ? `Campos alterados: ${changed.join(", ")}` : "Sem alterações relevantes",
      department: user.departmentId,
      payload: { changed, labels: Object.fromEntries(TRACKED_FIELDS.map((f) => [f.key, f.label])), ...audit },
    });

    revalidateClient(data.id);
    return { ok: true, data: { id: data.id } };
  } catch (error) {
    return fail(error, "Não foi possível salvar o cliente");
  }
}

export async function changeClientStatus(input: unknown): Promise<ActionResult<{ status: Client["status"] }>> {
  try {
    const user = await requirePermission("operacao.clientes.alterar-status");
    const data = changeStatusSchema.parse(input);
    const client = await loadClient(user, data.clientId);
    if (client.status === data.status) return { ok: false, error: `O cliente já está com status ${CLIENT_STATUS_LABELS[data.status]}` };
    const now = nowIso();
    const patch: Partial<Client> = { status: data.status };
    if (data.status === "ativo" && !client.activatedAt) patch.activatedAt = now;
    await update<Client>(COLLECTIONS.clients, client.id, patch);

    await emitEvent({
      type: "client.status_changed",
      actor: actor(user),
      clientId: client.id,
      entity: { type: "client", id: client.id },
      title: `Status alterado de ${CLIENT_STATUS_LABELS[client.status]} para ${CLIENT_STATUS_LABELS[data.status]}`,
      description: `Motivo: ${data.reason}`,
      department: user.departmentId,
      payload: { from: client.status, to: data.status, reason: data.reason },
    });

    revalidateClient(client.id);
    return { ok: true, data: { status: data.status } };
  } catch (error) {
    return fail(error, "Não foi possível alterar o status");
  }
}

// ---------------------------------------------------------------------------
// Contatos
// ---------------------------------------------------------------------------

async function clearPrimaryContact(clientId: string, exceptId?: string) {
  const contacts = await list<Contact>(COLLECTIONS.contacts, { where: [["clientId", "==", clientId]] });
  await Promise.all(contacts.filter((c) => c.isPrimary && c.id !== exceptId).map((c) => update<Contact>(COLLECTIONS.contacts, c.id, { isPrimary: false })));
}

export async function addContact(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const user = await requirePermission("operacao.clientes.contatos.editar");
    const data = contactSchema.parse(input);
    const client = await loadClient(user, data.clientId);
    if (data.isPrimary) await clearPrimaryContact(client.id);
    const contact = await createContact({ ...data, clientId: client.id }, actor(user), user.departmentId);
    revalidateClient(client.id);
    return { ok: true, data: { id: contact.id } };
  } catch (error) {
    return fail(error, "Não foi possível adicionar o contato");
  }
}

export async function updateContact(input: unknown): Promise<ActionResult<{ id: string; contractsUpdated?: number }>> {
  try {
    const user = await requirePermission("operacao.clientes.contatos.editar");
    const data = updateContactSchema.parse(input);
    await loadClient(user, data.clientId);
    const contact = await getById<Contact>(COLLECTIONS.contacts, data.id);
    if (!contact || contact.clientId !== data.clientId) return { ok: false, error: "Contato não encontrado" };
    if (data.isPrimary) await clearPrimaryContact(data.clientId, data.id);
    await replaceDoc<Contact>(COLLECTIONS.contacts, contact, {
      name: data.name,
      role: data.role,
      phone: data.phone,
      whatsapp: data.whatsapp,
      email: data.email,
      document: data.document,
      isPrimary: data.isPrimary,
      isDecisionMaker: data.isDecisionMaker,
    });
    await emitEvent({
      type: "client.updated",
      actor: actor(user),
      clientId: data.clientId,
      entity: { type: "contact", id: data.id },
      title: `Contato atualizado: ${data.name}`,
      department: user.departmentId,
      payload: { contactId: data.id },
    });
    // Contratos ainda não enviados para assinatura passam a ter o nome/e-mail novos em quem é este contato.
    const identityChanged = data.name.trim() !== contact.name.trim() || (data.email ?? "").trim().toLowerCase() !== (contact.email ?? "").trim().toLowerCase();
    const contractsUpdated = identityChanged
      ? await syncContractSignersFromContact({ id: contact.id, clientId: data.clientId, name: data.name, email: data.email }, { name: contact.name, email: contact.email }, actor(user))
      : 0;
    revalidateClient(data.clientId);
    if (contractsUpdated > 0) revalidatePath("/financeiro", "layout");
    return { ok: true, data: { id: data.id, contractsUpdated } };
  } catch (error) {
    return fail(error, "Não foi possível salvar o contato");
  }
}

export async function removeContact(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const user = await requirePermission("operacao.clientes.contatos.excluir");
    const data = removeContactSchema.parse(input);
    await loadClient(user, data.clientId);
    const contact = await getById<Contact>(COLLECTIONS.contacts, data.id);
    if (!contact || contact.clientId !== data.clientId) return { ok: false, error: "Contato não encontrado" };
    await remove(COLLECTIONS.contacts, data.id);
    await emitEvent({
      type: "client.updated",
      actor: actor(user),
      clientId: data.clientId,
      entity: { type: "contact", id: data.id },
      title: `Contato removido: ${contact.name}`,
      department: user.departmentId,
      payload: { contactId: data.id, removed: true },
    });
    revalidateClient(data.clientId);
    return { ok: true, data: { id: data.id } };
  } catch (error) {
    return fail(error, "Não foi possível remover o contato");
  }
}

// ---------------------------------------------------------------------------
// Notas, documentos e contatos registrados manualmente
// ---------------------------------------------------------------------------

export async function addNote(input: unknown): Promise<ActionResult<{ eventId: string }>> {
  try {
    const user = await requirePermission("operacao.clientes.registrar");
    const data = noteSchema.parse(input);
    const client = await loadClient(user, data.clientId);
    const event = await emitEvent({
      type: "note.added",
      actor: actor(user),
      clientId: client.id,
      entity: { type: "client", id: client.id },
      title: `Nota registrada por ${user.name.split(" ")[0]}`,
      description: data.body,
      department: user.departmentId,
    });
    revalidateClient(client.id);
    return { ok: true, data: { eventId: event.id } };
  } catch (error) {
    return fail(error, "Não foi possível registrar a nota");
  }
}

export async function addDocument(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const user = await requirePermission("operacao.clientes.documentos.anexar");
    const data = documentSchema.parse(input);
    const client = await loadClient(user, data.clientId);
    // Versão: incrementa quando já existe documento com o mesmo nome para o cliente (link ou arquivo).
    const version = await nextDocumentVersion(client.id, data.name);
    // Link registrado pela aba Documentos: sempre do próprio cliente (vínculo com contrato, cobrança… é de outras telas).
    const doc = await create<Document>(COLLECTIONS.documents, {
      clientId: client.id,
      entityType: "client",
      entityId: client.id,
      name: data.name,
      url: data.url,
      version,
      uploadedBy: user.id,
      category: data.category,
      createdBy: user.id,
    });
    await emitEvent({
      type: "document.added",
      actor: actor(user),
      clientId: client.id,
      entity: { type: "document", id: doc.id },
      title: `Documento registrado: ${doc.name}${version > 1 ? ` (v${version})` : ""}`,
      description: doc.category ? `Categoria: ${doc.category}` : undefined,
      department: user.departmentId,
      payload: { url: doc.url, category: doc.category, version },
    });
    revalidateClient(client.id);
    return { ok: true, data: { id: doc.id } };
  } catch (error) {
    return fail(error, "Não foi possível registrar o documento");
  }
}

/**
 * Remove um documento da aba Documentos (link ou arquivo enviado), com motivo; fica o registro. Com
 * operacao.clientes.documentos.remover, qualquer documento da aba; sem ela, operacao.clientes.documentos.anexar basta
 * para o que a própria pessoa enviou, até 1 hora depois (o serviço confere).
 */
export async function removeClientDocumentAction(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const viewer = await requireUser();
    const user = can(viewer, "operacao.clientes.documentos.remover")
      ? await requirePermission("operacao.clientes.documentos.remover")
      : await requirePermission("operacao.clientes.documentos.anexar");
    const data = removeDocumentSchema.parse(input);
    const client = await loadClient(user, data.clientId);
    await removeClientDocument(client.id, data.documentId, data.reason, { ...actor(user), departmentId: user.departmentId }, documentViewer(user));
    revalidateClient(client.id);
    return { ok: true, data: { id: data.documentId } };
  } catch (error) {
    return fail(error, "Não foi possível remover o documento");
  }
}

/** Edita nome e categoria de um documento da aba: quem enviou (o próprio) ou quem tem a chave de editar (qualquer). */
export async function updateClientDocumentAction(input: unknown): Promise<ActionResult<{ id: string; version: number }>> {
  try {
    const viewer = await requireUser();
    const user = can(viewer, "operacao.clientes.documentos.editar")
      ? await requirePermission("operacao.clientes.documentos.editar")
      : await requirePermission("operacao.clientes.documentos.anexar");
    const data = updateDocumentSchema.parse(input);
    const client = await loadClient(user, data.clientId);
    const doc = await updateClientDocument(client.id, data.documentId, { title: data.title, category: data.category ?? null }, { ...actor(user), departmentId: user.departmentId }, documentViewer(user));
    revalidateClient(client.id);
    return { ok: true, data: { id: doc.id, version: doc.version } };
  } catch (error) {
    return fail(error, "Não foi possível editar o documento");
  }
}

/** Ligação ou mensagem de WhatsApp registrada manualmente (integração real fica para depois). */
export async function registerContactEvent(input: unknown): Promise<ActionResult<{ eventId: string }>> {
  try {
    const user = await requirePermission("operacao.clientes.registrar");
    const data = contactEventSchema.parse(input);
    const client = await loadClient(user, data.clientId);
    const contact = data.contactId ? await getById<Contact>(COLLECTIONS.contacts, data.contactId) : null;
    const who = contact?.name ?? client.tradeName;
    const isCall = data.channel === "ligacao";
    const outcomeLabel = data.outcome === "nao_atendeu" ? "não atendeu" : data.outcome === "mensagem_enviada" ? "mensagem enviada" : "atendeu";

    await create<Communication>(COLLECTIONS.communications, {
      clientId: client.id,
      contactId: contact?.id,
      channel: isCall ? "voip" : "whatsapp",
      direction: "saida",
      userId: user.id,
      entityType: "client",
      entityId: client.id,
      body: data.notes,
      // Registro manual: a ligação/mensagem aconteceu no discador ou no app do usuário.
      status: "manual",
      durationSeconds: data.durationMinutes !== undefined ? data.durationMinutes * 60 : undefined,
      provider: "manual",
      createdBy: user.id,
    });

    const event = await emitEvent({
      type: isCall ? "call.completed" : "whatsapp.message.sent",
      actor: actor(user),
      clientId: client.id,
      entity: contact ? { type: "contact", id: contact.id } : { type: "client", id: client.id },
      title: isCall ? `Ligação para ${who} (${outcomeLabel})` : `WhatsApp enviado para ${who}`,
      description: [data.phone ? formatPhone(data.phone) : null, data.durationMinutes ? `${data.durationMinutes} min` : null, data.notes].filter(Boolean).join(" · ") || undefined,
      department: user.departmentId,
      payload: { channel: data.channel, outcome: data.outcome, phone: data.phone, contactId: contact?.id, durationMinutes: data.durationMinutes, simulated: true },
    });
    revalidateClient(client.id);
    return { ok: true, data: { eventId: event.id } };
  } catch (error) {
    return fail(error, "Não foi possível registrar o contato");
  }
}

// ---------------------------------------------------------------------------
// Oportunidade de upsell / cross-sell
// ---------------------------------------------------------------------------

export async function createUpsellOpportunity(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const user = await requirePermission("operacao.clientes.criar-oportunidade");
    const data = upsellSchema.parse(input);
    const client = await loadClient(user, data.clientId);
    const product = await getById<Product>(COLLECTIONS.products, data.productId);
    if (!product || product.active === false) return { ok: false, error: "Produto não encontrado no catálogo" };
    const owned = await list<ClientProduct>(COLLECTIONS.clientProducts, { where: [["clientId", "==", client.id]] });
    if (owned.some((p) => p.productId === product.id && p.status !== "cancelado")) return { ok: false, error: `O cliente já tem ${product.name} contratado` };

    const line = {
      productId: product.id,
      productName: product.name,
      quantity: data.quantity,
      setupValue: product.setupPrice * data.quantity,
      monthlyValue: product.monthlyPrice * data.quantity,
      hardwareValue: product.hardwarePrice * data.quantity,
    };
    const now = nowIso();
    const opportunity = await create<Opportunity>(COLLECTIONS.opportunities, {
      clientId: client.id,
      title: `${data.kind === "upsell" ? "Upsell" : "Cross-sell"} ${product.name} — ${client.tradeName}`,
      stage: "qualificacao",
      stageChangedAt: now,
      ownerId: client.ownerSalesId ?? user.id,
      temperature: "morno",
      probability: 10,
      products: [line],
      setupTotal: line.setupValue,
      monthlyTotal: line.monthlyValue,
      hardwareTotal: line.hardwareValue,
      need: data.need,
      diagnosis: data.notes,
      nextAction: "Qualificar a oportunidade com o cliente",
      nextActionAt: new Date(Date.now() + 48 * 3600_000).toISOString(),
      lastActivityAt: now,
      originDepartment: user.departmentId,
      originUserId: user.id,
      kind: data.kind,
      createdBy: user.id,
    });

    await emitEvent({
      type: "upsell.created",
      actor: actor(user),
      clientId: client.id,
      entity: { type: "opportunity", id: opportunity.id },
      title: `Oportunidade de ${data.kind === "upsell" ? "upsell" : "cross-sell"} criada: ${product.name}`,
      description: `${data.need}${line.monthlyValue > 0 ? ` · ${formatCurrency(line.monthlyValue)}/mês` : ""}${line.setupValue > 0 ? ` · adesão ${formatCurrency(line.setupValue)}` : ""}`,
      department: user.departmentId,
      payload: { productId: product.id, kind: data.kind, monthlyTotal: line.monthlyValue, setupTotal: line.setupValue, ownerId: opportunity.ownerId },
    });

    revalidateClient(client.id);
    revalidatePath("/vendas/oportunidades");
    return { ok: true, data: { id: opportunity.id } };
  } catch (error) {
    return fail(error, "Não foi possível criar a oportunidade");
  }
}
