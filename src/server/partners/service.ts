import "server-only";
/**
 * Portal do Contador — regras de escritórios, pessoas, vínculos e carteira (servidor). Um só lugar para a equipe
 * Intercert (Administração › Parceiros) e para o responsável do escritório (tela Equipe do portal). Quem chama confere a
 * permissão (requirePermission / requirePortalPermission) e passa o autor; na tela Equipe o escritório vem sempre da
 * sessão do parceiro, nunca do navegador.
 *
 * - Toda mudança de equipe trava o documento do escritório na transação (serializa as mudanças de um escritório) e
 *   avalia P1/P2 no estado resultante (src/domain/partners/team.ts).
 * - A pessoa do portal é uma só em todos os escritórios (e-mail único entre as pessoas do portal; nunca o e-mail de um
 *   usuário interno). O convite cria o login no Supabase Auth sem senha (interos_uid = pu_…) e manda a mensagem com o
 *   caminho de /ativar-conta: nenhum segredo no link.
 * - Sem vínculo ativo ou convidado em escritório nenhum, a pessoa é desativada (login desligado, sessões encerradas).
 * - Cada mudança gera um evento `partner.*` (auditoria e histórico do escritório; no vínculo com cliente, também a
 *   timeline do cliente).
 */
import { COLLECTIONS, type Client, type DomainEvent, type User, type UserRef } from "@/domain/types";
import { isValidCnpj } from "@/domain/documents";
import { formatDocument } from "@/lib/format";
import { SUBMODULE_BY_KEY, defaultSubmodules, effectiveSubmodules, type PortalSubmoduleKey } from "@/domain/partners/submodules";
import {
  CLIENT_CONSENT_CATEGORIES,
  PARTNER_EXTRAS,
  PARTNER_EXTRA_LABELS,
  PARTNER_LINK_CATEGORY_LABELS,
  PARTNER_OFFICE_STATUS_LABELS,
  PARTNER_ROLE_LABELS,
  PARTNER_USER_ID_PREFIX,
  clientLinkId,
  membershipId,
  type PartnerClientLink,
  type PartnerExtra,
  type PartnerLinkCategory,
  type PartnerLinkGrant,
  type PartnerMembership,
  type PartnerOffice,
  type PartnerOfficeStatus,
  type PartnerRole,
  type PartnerUser,
} from "@/domain/partners/types";
import { TEAM_STATUSES, inviteMessage, normalizeEmail, normalizeSubmoduleSelection, teamViolations, type TeamChange, type TeamMemberState } from "@/domain/partners/team";
import { DEFAULT_LICENSE_WINDOW_DAYS, LICENSE_WINDOW_MAX_DAYS, LICENSE_WINDOW_MIN_DAYS } from "@/domain/partners/licenses";
import { ASSISTANT_MAX_MONTHLY_QUESTIONS, ASSISTANT_MONTHLY_QUESTIONS } from "@/domain/partners/office-assistant";
import { CHAT_NUMBERS_DEFAULT, CHAT_NUMBERS_MAX } from "@/domain/partners/office-chat";
import { XML_NOTES_DEFAULT, XML_NOTES_MAX, XML_NOTES_MIN } from "@/domain/partners/xml-import";
import { DRIVE_DEFAULT_QUOTA_GB, DRIVE_MAX_QUOTA_GB } from "@/domain/partners/office-drive";
import { passwordProblem } from "@/domain/partners/password";
import { FieldValue, autoId, docdb, type Transaction } from "../docdb";
import { ORG_ID, col, create, getById, list, nowIso, txGetOwn, txList, update } from "../db";
import { AuthAdminError, authAdmin } from "../auth/auth-admin";
import { BusinessError } from "../auth/error-classes";
import { checkPassword } from "../auth/supabase-identity";
import { emitEvent } from "../events";
import { sendOrRecord, type SendOrRecordResult } from "../integrations/communications";
import { resolvePortalBaseUrl } from "../portal/service";

/** Quem age: a equipe Intercert, uma pessoa do escritório ou, no app do cliente (AppInter), uma pessoa do cliente dele. */
export interface PartnerActor {
  kind: "interno" | "parceiro" | "cliente";
  id: string;
  name: string;
}

/** Envios disparados pelo portal saem em nome do sistema (a pessoa do portal não é usuário interno). */
const PORTAL_SENDER: UserRef = { id: "system", name: "Portal do Contador" };

/** Convites (e reenvios) que um escritório dispara pelo portal em 24 h: o e-mail sai em nome da Intercert. */
export const PORTAL_INVITES_PER_DAY = 20;

const officeRef = (id: string) => col(COLLECTIONS.partnerOffices).doc(id);
const membershipRef = (id: string) => col(COLLECTIONS.partnerMemberships).doc(id);
const linkRef = (id: string) => col(COLLECTIONS.partnerClientLinks).doc(id);

function asEntity<T>(snap: { id: string; data(): unknown }): T {
  return { ...(snap.data() as object), id: snap.id } as T;
}

const toState = (m: PartnerMembership): TeamMemberState => ({ partnerUserId: m.partnerUserId, role: m.role, status: m.status });

async function loadOffice(id: string): Promise<PartnerOffice> {
  const office = await getById<PartnerOffice>(COLLECTIONS.partnerOffices, id);
  if (!office) throw new BusinessError("Escritório parceiro não encontrado.");
  return office;
}

/** Trava o escritório (primeira leitura da transação) e devolve-o com a equipe. */
async function lockOffice(tx: Transaction, officeId: string): Promise<{ office: PartnerOffice; members: PartnerMembership[] }> {
  const snap = await txGetOwn(tx, officeRef(officeId));
  if (!snap) throw new BusinessError("Escritório parceiro não encontrado.");
  const members = await txList<PartnerMembership>(tx, COLLECTIONS.partnerMemberships, [["officeId", "==", officeId]]);
  return { office: asEntity<PartnerOffice>(snap), members: members.filter((m) => m.officeId === officeId) };
}

function assertTeam(office: PartnerOffice, members: PartnerMembership[], change: TeamChange, actor: PartnerActor): void {
  const violations = teamViolations({ officeStatus: office.status, members: members.map(toState), change, actorPartnerUserId: actor.kind === "parceiro" ? actor.id : undefined });
  if (violations.length) throw new BusinessError(violations[0]);
}

async function audit(input: {
  type: Parameters<typeof emitEvent>[0]["type"];
  actor: PartnerActor;
  office: Pick<PartnerOffice, "id" | "name">;
  title: string;
  description?: string;
  payload?: Record<string, unknown>;
  clientId?: string;
}): Promise<void> {
  await emitEvent({
    type: input.type,
    actor: { id: input.actor.id, name: input.actor.name },
    entity: { type: "partner_office", id: input.office.id },
    clientId: input.clientId,
    title: input.title,
    description: input.description,
    payload: { officeId: input.office.id, officeName: input.office.name, actorKind: input.actor.kind, ...(input.payload ?? {}) },
  });
}

// ---------------------------------------------------------------------------
// Escritório
// ---------------------------------------------------------------------------

export interface PartnerOfficeInput {
  name: string;
  legalName?: string;
  document: string;
  email?: string;
  phone?: string;
  salesRepId?: string;
  /** Licenças "a vencer": dias antes do fim da vigência (1 a 180; ausente = padrão 30). */
  licenseWindowDays?: number;
  /** Espaço no DriveInter, em GB (ausente = padrão). */
  driveQuotaGb?: number;
  /** Assistente de IA: perguntas por mês (ausente = padrão). */
  assistantQuestions?: number;
  /** Notas que o escritório pode guardar no XMLInter (ausente = padrão). */
  xmlNotes?: number;
  /** Números de WhatsApp que o escritório pode ligar no ConnectInter (ausente = padrão). */
  chatNumbers?: number;
}

function cleanDocument(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (!isValidCnpj(digits)) throw new BusinessError("CNPJ inválido: confira os números.");
  return digits;
}

async function assertUniqueDocument(document: string, exceptId?: string): Promise<void> {
  const same = await list<PartnerOffice>(COLLECTIONS.partnerOffices, { where: [["document", "==", document]] });
  if (same.some((o) => o.id !== exceptId)) throw new BusinessError(`Já existe um escritório parceiro com o CNPJ ${formatDocument(document)}.`);
}

async function assertSalesRep(id: string | undefined): Promise<void> {
  if (!id) return;
  const user = await getById<User>(COLLECTIONS.users, id);
  if (!user || user.active !== true) throw new BusinessError("Vendedor responsável não encontrado ou desativado.");
}

function officeFields(input: PartnerOfficeInput) {
  const opt = (v: string | undefined) => (v && v.trim() ? v.trim() : undefined);
  return {
    name: input.name.trim(),
    legalName: opt(input.legalName),
    document: cleanDocument(input.document),
    email: input.email && input.email.trim() ? normalizeEmail(input.email) : undefined,
    phone: opt(input.phone),
    salesRepId: opt(input.salesRepId),
    licenseWindowDays: licenseWindowField(input.licenseWindowDays),
    driveQuotaGb: driveQuotaField(input.driveQuotaGb),
    assistantQuestions: assistantQuestionsField(input.assistantQuestions),
    xmlNotes: xmlNotesField(input.xmlNotes),
    chatNumbers: chatNumbersField(input.chatNumbers),
  };
}

function licenseWindowField(value: number | undefined): number | undefined {
  if (value === undefined || value === DEFAULT_LICENSE_WINDOW_DAYS) return undefined;
  if (!Number.isInteger(value) || value < LICENSE_WINDOW_MIN_DAYS || value > LICENSE_WINDOW_MAX_DAYS) {
    throw new BusinessError(`Janela de licenças a vencer: de ${LICENSE_WINDOW_MIN_DAYS} a ${LICENSE_WINDOW_MAX_DAYS} dias.`);
  }
  return value;
}

function driveQuotaField(value: number | undefined): number | undefined {
  if (value === undefined || value === DRIVE_DEFAULT_QUOTA_GB) return undefined;
  if (!Number.isInteger(value) || value < 1 || value > DRIVE_MAX_QUOTA_GB) throw new BusinessError(`Espaço no DriveInter: de 1 a ${DRIVE_MAX_QUOTA_GB} GB.`);
  return value;
}

function assistantQuestionsField(value: number | undefined): number | undefined {
  if (value === undefined || value === ASSISTANT_MONTHLY_QUESTIONS) return undefined;
  if (!Number.isInteger(value) || value < 1 || value > ASSISTANT_MAX_MONTHLY_QUESTIONS) throw new BusinessError(`Perguntas ao Assistente de IA: de 1 a ${ASSISTANT_MAX_MONTHLY_QUESTIONS} por mês.`);
  return value;
}

function xmlNotesField(value: number | undefined): number | undefined {
  if (value === undefined || value === XML_NOTES_DEFAULT) return undefined;
  if (!Number.isInteger(value) || value < XML_NOTES_MIN || value > XML_NOTES_MAX) throw new BusinessError(`Notas guardadas no XMLInter: de ${XML_NOTES_MIN.toLocaleString("pt-BR")} a ${XML_NOTES_MAX.toLocaleString("pt-BR")}.`);
  return value;
}

function chatNumbersField(value: number | undefined): number | undefined {
  if (value === undefined || value === CHAT_NUMBERS_DEFAULT) return undefined;
  if (!Number.isInteger(value) || value < 1 || value > CHAT_NUMBERS_MAX) throw new BusinessError(`Números de WhatsApp no ConnectInter: de 1 a ${CHAT_NUMBERS_MAX}.`);
  return value;
}

export async function createPartnerOffice(input: PartnerOfficeInput, actor: PartnerActor): Promise<PartnerOffice> {
  const fields = officeFields(input);
  await assertUniqueDocument(fields.document);
  await assertSalesRep(fields.salesRepId);
  const now = nowIso();
  const office = await create<PartnerOffice>(COLLECTIONS.partnerOffices, {
    ...fields,
    kind: "contabil",
    status: "implantacao",
    statusChangedAt: now,
    statusChangedBy: actor.id,
    submodules: defaultSubmodules(),
    createdBy: actor.id,
    updatedBy: actor.id,
  });
  await audit({
    type: "partner.office_created",
    actor,
    office,
    title: `Escritório parceiro ${office.name} cadastrado`,
    description: `CNPJ ${formatDocument(office.document)} · em implantação`,
    payload: { document: office.document, submodules: office.submodules },
  });
  return office;
}

const OFFICE_FIELD_LABELS: Record<keyof ReturnType<typeof officeFields>, string> = {
  name: "Nome",
  legalName: "Razão social",
  document: "CNPJ",
  email: "E-mail",
  phone: "Telefone",
  salesRepId: "Vendedor responsável",
  licenseWindowDays: "Janela de licenças a vencer",
  driveQuotaGb: "Espaço no DriveInter",
  assistantQuestions: "Perguntas por mês ao Assistente de IA",
  xmlNotes: "Notas guardadas no XMLInter",
  chatNumbers: "Números de WhatsApp no ConnectInter",
};

export async function updatePartnerOffice(id: string, input: PartnerOfficeInput, actor: PartnerActor): Promise<void> {
  const office = await loadOffice(id);
  const fields = officeFields(input);
  if (fields.document !== office.document) await assertUniqueDocument(fields.document, id);
  if (fields.salesRepId !== office.salesRepId) await assertSalesRep(fields.salesRepId);
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  const patch: Record<string, unknown> = {};
  for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
    const before = office[key] ?? undefined;
    const after = fields[key];
    if (before === after) continue;
    changes[key] = { from: before ?? null, to: after ?? null };
    patch[key] = after ?? FieldValue.delete();
  }
  if (!Object.keys(changes).length) return;
  await officeRef(id).update({ ...patch, updatedAt: nowIso(), updatedBy: actor.id });
  await audit({
    type: "partner.office_updated",
    actor,
    office: { id, name: fields.name },
    title: `Escritório parceiro ${fields.name} alterado`,
    description: Object.keys(changes)
      .map((k) => OFFICE_FIELD_LABELS[k as keyof typeof fields])
      .join(", "),
    payload: { changes },
  });
}

/** Situação do escritório. Ativar exige responsável (P1); suspender e encerrar derrubam o acesso na hora. */
export async function changePartnerOfficeStatus(id: string, status: PartnerOfficeStatus, reason: string | undefined, actor: PartnerActor): Promise<void> {
  const result = await docdb.runTransaction(async (tx) => {
    const { office, members } = await lockOffice(tx, id);
    if (office.status === status) return null;
    assertTeam(office, members, { kind: "situacao", status }, actor);
    const now = nowIso();
    tx.update(officeRef(id), { status, statusReason: reason?.trim() || FieldValue.delete(), statusChangedAt: now, statusChangedBy: actor.id, updatedAt: now, updatedBy: actor.id });
    return office;
  });
  if (!result) return;
  await audit({
    type: "partner.office_status_changed",
    actor,
    office: result,
    title: `Escritório ${result.name}: ${PARTNER_OFFICE_STATUS_LABELS[result.status]} → ${PARTNER_OFFICE_STATUS_LABELS[status]}`,
    description: reason?.trim() || undefined,
    payload: { changes: { status: { from: result.status, to: status } }, reason: reason?.trim() || undefined },
  });
}

/** Submódulos contratados: dependências explícitas e a base sempre ligada. Desligar não apaga registro nenhum. */
export async function setPartnerOfficeSubmodules(id: string, keys: readonly string[], actor: PartnerActor): Promise<void> {
  const normalized = normalizeSubmoduleSelection(keys);
  if (!normalized.ok) throw new BusinessError(normalized.error);
  const office = await loadOffice(id);
  const before = [...effectiveSubmodules(office.submodules)];
  const after = normalized.submodules;
  const on = after.filter((k) => !before.includes(k));
  const off = before.filter((k) => !after.includes(k as PortalSubmoduleKey));
  if (!on.length && !off.length && office.submodules.length === after.length) return;
  await update<PartnerOffice>(COLLECTIONS.partnerOffices, id, { submodules: after, updatedBy: actor.id });
  const label = (k: string) => SUBMODULE_BY_KEY.get(k as PortalSubmoduleKey)?.label ?? k;
  await audit({
    type: "partner.office_submodules_changed",
    actor,
    office,
    title: `Submódulos do escritório ${office.name} alterados`,
    description: [on.length ? `Ligados: ${on.map(label).join(", ")}` : "", off.length ? `Desligados: ${off.map(label).join(", ")}` : ""].filter(Boolean).join(" · ") || undefined,
    payload: { changes: { submodules: { from: before, to: after } } },
  });
}

// ---------------------------------------------------------------------------
// Pessoas e equipe
// ---------------------------------------------------------------------------

export interface InviteInput {
  officeId: string;
  name: string;
  email: string;
  phone?: string;
  role: PartnerRole;
}

export interface InviteOutcome {
  partnerUserId: string;
  /** A pessoa foi criada agora (login novo) ou já existia (outro escritório). */
  createdPerson: boolean;
  delivery: SendOrRecordResult["delivery"];
  /** E-mail não configurado: o link mailto com a mensagem pronta para quem convidou enviar. */
  manualUrl: string | null;
}

/** E-mail de usuário interno nunca vira pessoa do portal (dois públicos, dois logins). */
async function assertNotInternalEmail(email: string, raw: string): Promise<void> {
  for (const candidate of new Set([email, raw.trim()])) {
    const found = await list<User>(COLLECTIONS.users, { where: [["email", "==", candidate]], limit: 1 });
    if (found.length) throw new BusinessError("Este e-mail é de um usuário interno da Intercert. Use outro e-mail para o Portal do Contador.");
  }
}

async function findPersonByEmail(email: string): Promise<PartnerUser | null> {
  const found = await list<PartnerUser>(COLLECTIONS.partnerUsers, { where: [["email", "==", email]], limit: 1 });
  return found[0] ?? null;
}

/** Cria a pessoa e o login dela no Supabase Auth (sem senha). Sem documento, o login é desfeito. */
async function createPerson(data: { name: string; email: string; phone?: string }, actor: PartnerActor): Promise<PartnerUser> {
  const id = `${PARTNER_USER_ID_PREFIX}${autoId()}`;
  try {
    await authAdmin.createUser({ uid: id, email: data.email, displayName: data.name });
  } catch (error) {
    if (error instanceof AuthAdminError && error.code === "auth/email-already-exists") {
      throw new BusinessError("Já existe um login com este e-mail no Interos. Use outro e-mail ou fale com a Intercert.");
    }
    throw error;
  }
  try {
    return await create<PartnerUser>(COLLECTIONS.partnerUsers, { name: data.name, email: data.email, phone: data.phone, active: true, createdBy: actor.id }, id);
  } catch (error) {
    await authAdmin.deleteUser(id).catch(() => undefined);
    throw error;
  }
}

/** Pessoa desativada (ficou sem vínculo) volta a valer: documento e login religados. */
async function reactivatePerson(person: PartnerUser): Promise<void> {
  await update<PartnerUser>(COLLECTIONS.partnerUsers, person.id, { active: true });
  try {
    await authAdmin.updateUser(person.id, { disabled: false });
  } catch (error) {
    if (!(error instanceof AuthAdminError && error.code === "auth/user-not-found")) throw error;
    await authAdmin.createUser({ uid: person.id, email: person.email, displayName: person.name });
  }
}

/** Limite de convites pelo portal (contra uso do convite para mandar e-mail em massa em nome da Intercert). */
async function assertPortalInviteQuota(officeId: string, actor: PartnerActor): Promise<void> {
  if (actor.kind !== "parceiro") return;
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const events = await list<DomainEvent>(COLLECTIONS.events, {
    where: [
      ["entityType", "==", "partner_office"],
      ["entityId", "==", officeId],
    ],
  });
  const sent = events.filter((e) => (e.type === "partner.user_invited" || e.type === "partner.invite_resent") && e.occurredAt >= since && e.payload?.actorKind === "parceiro").length;
  if (sent >= PORTAL_INVITES_PER_DAY) throw new BusinessError(`Limite de ${PORTAL_INVITES_PER_DAY} convites por dia pelo portal atingido. Tente amanhã ou peça à Intercert.`);
}

async function sendInvite(office: PartnerOffice, person: Pick<PartnerUser, "id" | "name" | "email">, role: PartnerRole, actor: PartnerActor): Promise<SendOrRecordResult> {
  const baseUrl = await resolvePortalBaseUrl();
  if (!baseUrl) throw new BusinessError("Endereço do sistema não configurado (NEXT_PUBLIC_APP_URL): não dá para montar o convite.");
  const invitedByName = actor.kind === "parceiro" ? `${actor.name} (${office.name})` : `${actor.name}, da Intercert,`;
  const message = inviteMessage({ personName: person.name, email: person.email, officeName: office.name, role, baseUrl, invitedByName });
  return sendOrRecord({
    channel: "email",
    to: person.email,
    subject: message.subject,
    text: message.text,
    entity: { type: "partner_office", id: office.id },
    actor: actor.kind === "parceiro" ? PORTAL_SENDER : { id: actor.id, name: actor.name },
    whenNotConnected: "manual",
    respectOptOut: false,
  });
}

/**
 * Convida a pessoa para o escritório (vínculo convidado). A pessoa é procurada pelo e-mail: se já existe (outro
 * escritório), ganha mais um vínculo; senão é criada com o login. Vínculo desligado pode ser convidado de novo.
 */
export async function invitePartnerMember(input: InviteInput, actor: PartnerActor): Promise<InviteOutcome> {
  const email = normalizeEmail(input.email);
  const name = input.name.trim();
  const office = await loadOffice(input.officeId);
  if (office.status === "encerrado") throw new BusinessError("Escritório encerrado não recebe convites.");
  await assertPortalInviteQuota(office.id, actor);
  await assertNotInternalEmail(email, input.email);
  let person = await findPersonByEmail(email);
  const createdPerson = !person;
  person ??= await createPerson({ name, email, phone: input.phone?.trim() || undefined }, actor);
  const personId = person.id;

  await docdb.runTransaction(async (tx) => {
    const { office: locked, members } = await lockOffice(tx, office.id);
    if (locked.status === "encerrado") throw new BusinessError("Escritório encerrado não recebe convites.");
    const current = members.find((m) => m.partnerUserId === personId);
    if (current && TEAM_STATUSES.includes(current.status)) throw new BusinessError("Esta pessoa já tem acesso a este escritório (ou um convite pendente).");
    const now = nowIso();
    const ref = membershipRef(membershipId(office.id, personId));
    if (current) {
      tx.update(ref, {
        role: input.role,
        extras: FieldValue.delete(),
        status: "convidado",
        invitedAt: now,
        invitedBy: actor.id,
        invitedByKind: actor.kind,
        activatedAt: FieldValue.delete(),
        endedAt: FieldValue.delete(),
        endedBy: FieldValue.delete(),
        endReason: FieldValue.delete(),
        updatedAt: now,
      });
    } else {
      tx.create(ref, {
        organizationId: ORG_ID,
        createdAt: now,
        updatedAt: now,
        officeId: office.id,
        partnerUserId: personId,
        role: input.role,
        status: "convidado",
        invitedAt: now,
        invitedBy: actor.id,
        invitedByKind: actor.kind,
      });
    }
  });

  if (!createdPerson && person.active !== true) await reactivatePerson(person);
  const sent = await sendInvite(office, person, input.role, actor);
  await audit({
    type: "partner.user_invited",
    actor,
    office,
    title: `${person.name} convidado(a) para o escritório ${office.name}`,
    description: `${PARTNER_ROLE_LABELS[input.role]} · ${person.email}${sent.delivery === "enviada" ? "" : " · convite a enviar manualmente"}`,
    payload: { partnerUserId: person.id, email: person.email, role: input.role, createdPerson, delivery: sent.delivery },
  });
  return { partnerUserId: person.id, createdPerson, delivery: sent.delivery, manualUrl: sent.manualUrl };
}

/** Reenvia o convite (só para vínculo ainda convidado). */
export async function resendPartnerInvite(officeId: string, partnerUserId: string, actor: PartnerActor): Promise<{ delivery: SendOrRecordResult["delivery"]; manualUrl: string | null }> {
  const office = await loadOffice(officeId);
  const membership = await getById<PartnerMembership>(COLLECTIONS.partnerMemberships, membershipId(officeId, partnerUserId));
  if (!membership || membership.officeId !== officeId) throw new BusinessError("Pessoa não encontrada neste escritório.");
  if (membership.status !== "convidado") throw new BusinessError("Esta pessoa já aceitou o convite (ou foi desligada): não há convite a reenviar.");
  const person = await getById<PartnerUser>(COLLECTIONS.partnerUsers, partnerUserId);
  if (!person) throw new BusinessError("Pessoa não encontrada.");
  await assertPortalInviteQuota(office.id, actor);
  const sent = await sendInvite(office, person, membership.role, actor);
  await audit({
    type: "partner.invite_resent",
    actor,
    office,
    title: `Convite de ${person.name} reenviado`,
    description: `${person.email}${sent.delivery === "enviada" ? "" : " · a enviar manualmente"}`,
    payload: { partnerUserId, delivery: sent.delivery },
  });
  return { delivery: sent.delivery, manualUrl: sent.manualUrl };
}

// ---------------------------------------------------------------------------
// Senha sem e-mail: provisória definida pela Intercert e troca pela própria pessoa (src/domain/partners/password.ts)
// ---------------------------------------------------------------------------

const AUTH_UNAVAILABLE = "Serviço de autenticação indisponível. Tente novamente em alguns minutos.";
const TOO_MANY_ATTEMPTS = "Muitas tentativas. Aguarde alguns minutos e tente novamente.";

/**
 * Senha provisória definida pela Intercert (Administração › Parceiros › Equipe › "Definir senha"), para o primeiro
 * acesso sem depender de e-mail. Grava no Supabase Auth, encerra as sessões abertas da pessoa e liga a troca
 * obrigatória: no próximo acesso o portal só mostra "Sua senha de acesso", onde a pessoa cria a dela (e quem definiu não fica
 * sabendo a senha final) ou segue com a provisória. Só para quem está na equipe deste escritório (ativo ou convidado) e
 * com o acesso ligado.
 */
export async function setPartnerMemberPassword(officeId: string, partnerUserId: string, password: string, actor: PartnerActor): Promise<{ name: string; email: string }> {
  const problem = passwordProblem(password);
  if (problem) throw new BusinessError(problem);
  const office = await loadOffice(officeId);
  const membership = await getById<PartnerMembership>(COLLECTIONS.partnerMemberships, membershipId(officeId, partnerUserId));
  if (!membership || membership.officeId !== officeId || !TEAM_STATUSES.includes(membership.status)) throw new BusinessError("Pessoa não encontrada na equipe deste escritório.");
  const person = await getById<PartnerUser>(COLLECTIONS.partnerUsers, partnerUserId);
  if (!person) throw new BusinessError("Pessoa não encontrada.");
  if (person.active !== true) throw new BusinessError("O acesso desta pessoa está desligado: convide-a de novo para religar.");
  // Primeiro a senha e o corte (Supabase e INTEROS, em authAdmin.updateUser); só depois a troca obrigatória. Na ordem
  // inversa, uma sessão antiga ainda viva entre a marca e o corte usaria o caminho do primeiro acesso (sem senha atual)
  // para gravar a senha dela. Se a gravação ou o corte falhar, nada é marcado e o erro sobe.
  await authAdmin.updateUser(partnerUserId, { password });
  // passwordSetAt depois do corte: no primeiro acesso, só vale sessão aberta depois dela (changeOwnPartnerPassword).
  await update<PartnerUser>(COLLECTIONS.partnerUsers, partnerUserId, { mustChangePassword: true, passwordSetAt: nowIso(), passwordSetBy: actor.id });
  await audit({
    type: "partner.password_set",
    actor,
    office,
    title: `Senha provisória definida para ${person.name}`,
    description: `${person.email} · no primeiro acesso, a pessoa pode criar a própria senha ou seguir com esta`,
    payload: { partnerUserId },
  });
  return { name: person.name, email: person.email };
}

/**
 * No primeiro acesso, só vale a sessão aberta COM a senha provisória (depois dela). Sessões anteriores já foram cortadas
 * ao definir a provisória; esta conferência fecha qualquer brecha de ordem entre o corte e a marca.
 */
function assertProvisionalSession(person: PartnerUser, session: { issuedAtMs: number }, message: string): void {
  const setAt = Date.parse(person.passwordSetAt ?? "");
  if (!Number.isFinite(setAt) || session.issuedAtMs < setAt) throw new BusinessError(message);
}

const SIGN_IN_AGAIN_TO_CONTINUE = "Entre de novo com a senha provisória para continuar.";
/** Formulário de "Sua senha de acesso" aberto (outra aba, outro aparelho) depois de a pessoa já ter seguido com a senha. */
const PASSWORD_ALREADY_SET = "Sua senha já está definida. Use o botão “Continuar com a senha atual” para entrar; depois, se quiser trocá-la, vá em Perfil e segurança.";

/**
 * Desliga a troca obrigatória sem mexer na senha nem nas sessões: a pessoa segue com a provisória. Com a linha travada,
 * só desliga se ainda for a mesma provisória lida no começo do pedido: se a Intercert definiu outra no meio (o que já
 * encerrou as sessões da pessoa), a marca da nova fica e a pessoa entra de novo com ela. Já desligada, não faz nada.
 */
async function keepProvisionalPassword(person: PartnerUser, office: Pick<PartnerOffice, "id" | "name">): Promise<void> {
  const ref = col(COLLECTIONS.partnerUsers).doc(person.id);
  const kept = await docdb.runTransaction(async (tx) => {
    const current = (await txGetOwn(tx, ref))?.data() as PartnerUser | undefined;
    if (current?.mustChangePassword !== true) return false;
    if (current.passwordSetAt !== person.passwordSetAt) throw new BusinessError(SIGN_IN_AGAIN_TO_CONTINUE);
    tx.update(ref, { mustChangePassword: false, updatedAt: nowIso() });
    return true;
  });
  if (!kept) return;
  await audit({
    type: "partner.password_kept",
    actor: { kind: "parceiro", id: person.id, name: person.name },
    office,
    title: `${person.name} seguiu com a senha provisória (primeiro acesso)`,
    payload: { partnerUserId: person.id },
  }).catch((error: unknown) => console.error("[portal-contador] senha provisória mantida, mas o evento não foi registrado", error));
}

/**
 * "Continuar com a senha atual" no primeiro acesso: a pessoa fica com a senha provisória que a Intercert definiu, sem
 * criar outra (quem definiu continua sabendo a senha; dá para trocar depois em Perfil e segurança). Só para quem entrou
 * com a provisória; sem a troca obrigatória ligada, não faz nada.
 */
export async function keepProvisionalPartnerPassword(person: PartnerUser, office: Pick<PartnerOffice, "id" | "name">, session: { issuedAtMs: number }): Promise<void> {
  if (person.mustChangePassword !== true) return;
  assertProvisionalSession(person, session, SIGN_IN_AGAIN_TO_CONTINUE);
  await keepProvisionalPassword(person, office);
}

/**
 * A própria pessoa cria a senha (primeiro acesso, com a provisória da Intercert) ou troca a dela (Perfil e segurança, com
 * a senha atual), sem e-mail. A senha atual é conferida no Supabase Auth; no primeiro acesso, repetir a provisória vale
 * como seguir com ela ("kept": nada é gravado e nenhuma sessão cai). Gravar ("changed") encerra todas as sessões da
 * pessoa (inclusive a desta tela: quem chama reemite o cookie deste navegador) e desliga a troca obrigatória.
 */
export async function changeOwnPartnerPassword(
  person: PartnerUser,
  office: Pick<PartnerOffice, "id" | "name">,
  input: { password: string; currentPassword?: string },
  session: { issuedAtMs: number },
): Promise<"kept" | "changed"> {
  const problem = passwordProblem(input.password);
  if (problem) throw new BusinessError(problem);
  const firstAccess = person.mustChangePassword === true;
  if (firstAccess) {
    assertProvisionalSession(person, session, "Entre de novo com a senha provisória para criar a sua.");
    const same = await checkPassword(person.email, input.password);
    // Digitou a própria senha provisória: é o mesmo que "Continuar com a senha atual" (nada a gravar no login).
    if (same === "confere") {
      await keepProvisionalPassword(person, office);
      return "kept";
    }
    if (same === "limite") throw new BusinessError(TOO_MANY_ATTEMPTS);
    if (same === "indisponivel") throw new BusinessError(AUTH_UNAVAILABLE);
  } else {
    // Sem a senha atual, o pedido só pode vir de "Sua senha de acesso" aberta depois de a pessoa já ter seguido (outra aba).
    if (!input.currentPassword) throw new BusinessError(PASSWORD_ALREADY_SET);
    if (input.currentPassword === input.password) throw new BusinessError("A nova senha precisa ser diferente da atual.");
    const current = await checkPassword(person.email, input.currentPassword);
    if (current === "nao-confere") throw new BusinessError("Senha atual incorreta.");
    if (current === "limite") throw new BusinessError(TOO_MANY_ATTEMPTS);
    if (current === "indisponivel") throw new BusinessError(AUTH_UNAVAILABLE);
  }
  await authAdmin.updateUser(person.id, { password: input.password });
  // A senha já valeu (e as sessões caíram): daqui em diante nada derruba a resposta, para quem chama reemitir o cookie
  // deste navegador. Falha em desligar a marca só faz a tela "Sua senha de acesso" voltar; fica no log.
  await update<PartnerUser>(COLLECTIONS.partnerUsers, person.id, { mustChangePassword: false, passwordChangedAt: nowIso() }).catch((error: unknown) =>
    console.error("[portal-contador] senha gravada, mas a troca obrigatória não foi desligada", error),
  );
  await audit({
    type: "partner.password_changed",
    actor: { kind: "parceiro", id: person.id, name: person.name },
    office,
    title: firstAccess ? `${person.name} criou a própria senha (primeiro acesso)` : `${person.name} trocou a senha`,
    payload: { partnerUserId: person.id, firstAccess },
  }).catch((error: unknown) => console.error("[portal-contador] senha gravada, mas o evento não foi registrado", error));
  return "changed";
}

/**
 * Entrada por link de e-mail ("Ativar minha conta", "Esqueci minha senha"): a pessoa acabou de definir a senha dela
 * pelo Supabase, então a troca obrigatória da senha provisória não vale mais.
 */
export async function clearPasswordChangeAfterEmailLink(person: PartnerUser): Promise<void> {
  if (person.mustChangePassword !== true) return;
  await update<PartnerUser>(COLLECTIONS.partnerUsers, person.id, { mustChangePassword: false, passwordChangedAt: nowIso() });
}

/** Muda a função (P1: o escritório ativo não fica sem responsável; P2: ninguém muda a própria função pelo portal). */
export async function changePartnerMemberRole(officeId: string, partnerUserId: string, role: PartnerRole, actor: PartnerActor): Promise<void> {
  const result = await docdb.runTransaction(async (tx) => {
    const { office, members } = await lockOffice(tx, officeId);
    const current = members.find((m) => m.partnerUserId === partnerUserId);
    if (!current || !TEAM_STATUSES.includes(current.status)) throw new BusinessError("Pessoa não encontrada na equipe deste escritório.");
    if (current.role === role) return null;
    assertTeam(office, members, { kind: "funcao", partnerUserId, role }, actor);
    tx.update(membershipRef(current.id), { role, extras: FieldValue.delete(), updatedAt: nowIso() });
    return { office, from: current.role };
  });
  if (!result) return;
  const person = await getById<PartnerUser>(COLLECTIONS.partnerUsers, partnerUserId);
  await audit({
    type: "partner.membership_changed",
    actor,
    office: result.office,
    title: `${person?.name ?? "Pessoa"}: ${PARTNER_ROLE_LABELS[result.from]} → ${PARTNER_ROLE_LABELS[role]}`,
    payload: { partnerUserId, changes: { role: { from: result.from, to: role } } },
  });
}

/** Libera ou tira de um operador algo que a função não dá (o financeiro do escritório). Vale na próxima requisição dele. */
export async function setPartnerMemberExtra(officeId: string, partnerUserId: string, extra: PartnerExtra, on: boolean, actor: PartnerActor): Promise<void> {
  const office = await docdb.runTransaction(async (tx) => {
    const { office, members } = await lockOffice(tx, officeId);
    const current = members.find((m) => m.partnerUserId === partnerUserId);
    if (!current || !TEAM_STATUSES.includes(current.status)) throw new BusinessError("Pessoa não encontrada na equipe deste escritório.");
    if (current.role !== "operador") throw new BusinessError("Só dá para liberar isso a um operador.");
    const now = new Set(current.extras);
    if (now.has(extra) === on) return null;
    if (on) now.add(extra);
    else now.delete(extra);
    const extras = PARTNER_EXTRAS.filter((e) => now.has(e));
    tx.update(membershipRef(current.id), { extras: extras.length ? extras : FieldValue.delete(), updatedAt: nowIso() });
    return office;
  });
  if (!office) return;
  const person = await getById<PartnerUser>(COLLECTIONS.partnerUsers, partnerUserId);
  await audit({
    type: "partner.membership_changed",
    actor,
    office,
    title: `${person?.name ?? "Pessoa"}: ${PARTNER_EXTRA_LABELS[extra]} ${on ? "liberado" : "retirado"}`,
    payload: { partnerUserId, changes: { [`extra_${extra}`]: { from: !on, to: on } } },
  });
}

/**
 * Desliga a pessoa do escritório (P1/P2). O acesso àquele escritório cai na próxima requisição (o vínculo é conferido a
 * cada uma); sem nenhum outro vínculo ativo ou convidado, a pessoa é desativada e as sessões dela são encerradas.
 */
export async function endPartnerMembership(officeId: string, partnerUserId: string, reason: string | undefined, actor: PartnerActor): Promise<{ personDeactivated: boolean }> {
  const result = await docdb.runTransaction(async (tx) => {
    const { office, members } = await lockOffice(tx, officeId);
    const current = members.find((m) => m.partnerUserId === partnerUserId);
    if (!current || !TEAM_STATUSES.includes(current.status)) throw new BusinessError("Pessoa não encontrada na equipe deste escritório.");
    assertTeam(office, members, { kind: "desligar", partnerUserId }, actor);
    const now = nowIso();
    tx.update(membershipRef(current.id), { status: "desligado", endedAt: now, endedBy: actor.id, endReason: reason?.trim() || FieldValue.delete(), updatedAt: now });
    return { office, membership: current };
  });
  const person = await getById<PartnerUser>(COLLECTIONS.partnerUsers, partnerUserId);
  const remaining = await list<PartnerMembership>(COLLECTIONS.partnerMemberships, {
    where: [
      ["partnerUserId", "==", partnerUserId],
      ["status", "in", [...TEAM_STATUSES]],
    ],
  });
  let personDeactivated = false;
  if (person && person.active && !remaining.length) {
    await update<PartnerUser>(COLLECTIONS.partnerUsers, partnerUserId, { active: false });
    try {
      // Desliga o login e encerra as sessões (no Supabase e no Interos, em partner_users).
      await authAdmin.updateUser(partnerUserId, { disabled: true });
    } catch (error) {
      if (!(error instanceof AuthAdminError && error.code === "auth/user-not-found")) throw error;
    }
    personDeactivated = true;
  }
  await audit({
    type: "partner.membership_ended",
    actor,
    office: result.office,
    title: `${person?.name ?? "Pessoa"} desligado(a) do escritório ${result.office.name}`,
    description: [reason?.trim(), personDeactivated ? "Sem outro escritório: acesso ao portal desativado" : ""].filter(Boolean).join(" · ") || undefined,
    payload: { partnerUserId, role: result.membership.role, changes: { status: { from: result.membership.status, to: "desligado" } }, reason: reason?.trim() || undefined, personDeactivated },
  });
  return { personDeactivated };
}

// ---------------------------------------------------------------------------
// Carteira (vínculo escritório ↔ cliente)
// ---------------------------------------------------------------------------

export interface ClientLinkInput {
  officeId: string;
  clientId: string;
  categories: readonly PartnerLinkCategory[];
  /** Quem autorizou pelo cliente (nome e, se houver, como): fica em cada categoria. */
  authorizedBy: string;
}

function grantsFor(categories: readonly PartnerLinkCategory[], authorizedBy: string, now: string, keep: readonly PartnerLinkGrant[] = []): PartnerLinkGrant[] {
  const unique = [...new Set(categories)];
  return unique.map((category) => keep.find((g) => g.category === category) ?? { category, authorizedBy: authorizedBy.trim(), authorizedByKind: "intercert" as const, authorizedAt: now });
}

const categoryList = (grants: readonly { category: PartnerLinkCategory }[]) => grants.map((g) => PARTNER_LINK_CATEGORY_LABELS[g.category]).join(", ") || "nenhuma";

/** D3: fiscal, financeiro e folha só com a autorização do próprio cliente; a Intercert não as concede. */
function assertIntercertGrantable(categories: readonly PartnerLinkCategory[], keep: readonly PartnerLinkGrant[] = []): void {
  const blocked = categories.filter((c) => CLIENT_CONSENT_CATEGORIES.includes(c) && !keep.some((g) => g.category === c && g.authorizedByKind === "cliente"));
  if (blocked.length) {
    throw new BusinessError(`${blocked.map((c) => PARTNER_LINK_CATEGORY_LABELS[c]).join(", ")}: só com o aceite do próprio cliente (pelo Portal do Cliente), não pela Intercert.`);
  }
}

/** Vincula o cliente ao escritório (ativo, com as categorias autorizadas). Vínculo encerrado pode ser reaberto. */
export async function createPartnerClientLink(input: ClientLinkInput, actor: PartnerActor): Promise<void> {
  if (!input.categories.length) throw new BusinessError("Escolha ao menos uma categoria de dados autorizada.");
  assertIntercertGrantable(input.categories);
  if (!input.authorizedBy.trim()) throw new BusinessError("Informe quem autorizou pelo cliente.");
  const client = await getById<Client>(COLLECTIONS.clients, input.clientId);
  if (!client) throw new BusinessError("Cliente não encontrado.");
  const result = await docdb.runTransaction(async (tx) => {
    const { office } = await lockOffice(tx, input.officeId);
    if (office.status === "encerrado") throw new BusinessError("Escritório encerrado não recebe clientes.");
    const ref = linkRef(clientLinkId(office.id, client.id));
    const snap = await txGetOwn(tx, ref);
    const now = nowIso();
    const grants = grantsFor(input.categories, input.authorizedBy, now);
    if (snap) {
      const current = asEntity<PartnerClientLink>(snap);
      if (current.status !== "encerrado") throw new BusinessError("Este cliente já está na carteira do escritório.");
      tx.update(ref, { status: "ativo", grants, origin: "cadastro_intercert", startedAt: now, endedAt: FieldValue.delete(), endedBy: FieldValue.delete(), endReason: FieldValue.delete(), updatedAt: now });
      return { office, reopened: true, grants };
    }
    tx.create(ref, { organizationId: ORG_ID, createdAt: now, updatedAt: now, officeId: office.id, clientId: client.id, status: "ativo", origin: "cadastro_intercert", grants, startedAt: now, createdBy: actor.id });
    return { office, reopened: false, grants };
  });
  await audit({
    type: "partner.client_link_created",
    actor,
    office: result.office,
    clientId: client.id,
    title: `${client.tradeName} vinculado(a) ao escritório parceiro ${result.office.name}`,
    description: `Categorias autorizadas: ${categoryList(result.grants)} · autorizado por ${input.authorizedBy.trim()}${result.reopened ? " · vínculo reaberto" : ""}`,
    payload: { clientId: client.id, categories: result.grants.map((g) => g.category), authorizedBy: input.authorizedBy.trim(), reopened: result.reopened },
  });
}

/**
 * Cliente novo de uma venda pelo portal entra na carteira do escritório que vendeu [PROPOSTA]: a venda é o motivo do
 * vínculo. Certificado (seção 7.7): cadastro e certificados; sistema (seção 7.9): cadastro e licenças. Cliente que já tem
 * vínculo com o escritório (ativo, suspenso ou encerrado) fica como está; escritório encerrado não recebe clientes.
 */
export async function linkClientFromPortalSale(
  input: { officeId: string; clientId: string; reference: string; categories?: readonly PartnerLinkCategory[]; saleLabel?: string },
  actor: PartnerActor,
): Promise<boolean> {
  const categories = input.categories ?? (["cadastro", "certificados"] as const);
  const saleLabel = input.saleLabel ?? "Venda de certificado";
  const client = await getById<Client>(COLLECTIONS.clients, input.clientId);
  if (!client) return false;
  const result = await docdb.runTransaction(async (tx) => {
    const { office } = await lockOffice(tx, input.officeId);
    if (office.status === "encerrado") return null;
    const ref = linkRef(clientLinkId(office.id, client.id));
    if (await txGetOwn(tx, ref)) return null;
    const now = nowIso();
    const grants = grantsFor(categories, `${saleLabel} pelo Portal do Contador (${input.reference})`, now);
    tx.create(ref, { organizationId: ORG_ID, createdAt: now, updatedAt: now, officeId: office.id, clientId: client.id, status: "ativo", origin: "venda_portal", grants, startedAt: now, createdBy: actor.id });
    return { office, grants };
  });
  if (!result) return false;
  await audit({
    type: "partner.client_link_created",
    actor,
    office: result.office,
    clientId: client.id,
    title: `${client.tradeName} entrou na carteira do escritório parceiro ${result.office.name} pela ${saleLabel.toLowerCase()}`,
    description: `Categorias autorizadas: ${categoryList(result.grants)} · ${input.reference}`,
    payload: { clientId: client.id, categories: result.grants.map((g) => g.category), origin: "venda_portal", reference: input.reference },
  });
  return true;
}

/** Muda as categorias autorizadas e/ou suspende ou reativa o vínculo. */
export async function updatePartnerClientLink(
  input: { officeId: string; clientId: string; categories?: readonly PartnerLinkCategory[]; status?: "ativo" | "suspenso"; authorizedBy?: string },
  actor: PartnerActor,
): Promise<void> {
  if (input.categories && !input.categories.length) throw new BusinessError("Escolha ao menos uma categoria de dados autorizada.");
  const result = await docdb.runTransaction(async (tx) => {
    const { office } = await lockOffice(tx, input.officeId);
    const ref = linkRef(clientLinkId(office.id, input.clientId));
    const snap = await txGetOwn(tx, ref);
    if (!snap) throw new BusinessError("Este cliente não está na carteira do escritório.");
    const current = asEntity<PartnerClientLink>(snap);
    if (current.status === "encerrado") throw new BusinessError("Vínculo encerrado: vincule o cliente de novo para reabrir.");
    const now = nowIso();
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    const patch: Record<string, unknown> = {};
    if (input.categories) {
      assertIntercertGrantable(input.categories, current.grants);
      const added = input.categories.filter((c) => !current.grants.some((g) => g.category === c));
      if (added.length && !input.authorizedBy?.trim()) throw new BusinessError("Informe quem autorizou pelo cliente as categorias novas.");
      const grants = grantsFor(input.categories, input.authorizedBy ?? "", now, current.grants);
      const before = current.grants.map((g) => g.category).sort();
      const after = grants.map((g) => g.category).sort();
      if (before.join() !== after.join()) {
        changes.categories = { from: before, to: after };
        patch.grants = grants;
      }
    }
    if (input.status && input.status !== current.status && (current.status === "ativo" || current.status === "suspenso")) {
      changes.status = { from: current.status, to: input.status };
      patch.status = input.status;
    }
    if (!Object.keys(patch).length) return null;
    tx.update(ref, { ...patch, updatedAt: now });
    return { office, changes };
  });
  if (!result) return;
  const client = await getById<Client>(COLLECTIONS.clients, input.clientId);
  await audit({
    type: "partner.client_link_changed",
    actor,
    office: result.office,
    clientId: input.clientId,
    title: `Vínculo de ${client?.tradeName ?? "cliente"} com o escritório ${result.office.name} alterado`,
    description: [
      result.changes.status ? `Situação: ${result.changes.status.from} → ${result.changes.status.to}` : "",
      result.changes.categories ? `Categorias: ${(result.changes.categories.to as PartnerLinkCategory[]).map((c) => PARTNER_LINK_CATEGORY_LABELS[c]).join(", ")}` : "",
    ]
      .filter(Boolean)
      .join(" · "),
    payload: { clientId: input.clientId, changes: result.changes, authorizedBy: input.authorizedBy?.trim() || undefined },
  });
}

/** Encerra o vínculo (o cliente some da carteira do escritório; o histórico fica). */
export async function endPartnerClientLink(input: { officeId: string; clientId: string; reason?: string }, actor: PartnerActor): Promise<void> {
  const result = await docdb.runTransaction(async (tx) => {
    const { office } = await lockOffice(tx, input.officeId);
    const ref = linkRef(clientLinkId(office.id, input.clientId));
    const snap = await txGetOwn(tx, ref);
    if (!snap) throw new BusinessError("Este cliente não está na carteira do escritório.");
    const current = asEntity<PartnerClientLink>(snap);
    if (current.status === "encerrado") return null;
    const now = nowIso();
    tx.update(ref, { status: "encerrado", endedAt: now, endedBy: actor.id, endReason: input.reason?.trim() || FieldValue.delete(), updatedAt: now });
    return { office, from: current.status };
  });
  if (!result) return;
  const client = await getById<Client>(COLLECTIONS.clients, input.clientId);
  await audit({
    type: "partner.client_link_ended",
    actor,
    office: result.office,
    clientId: input.clientId,
    title: `Vínculo de ${client?.tradeName ?? "cliente"} com o escritório ${result.office.name} encerrado`,
    description: input.reason?.trim() || undefined,
    payload: { clientId: input.clientId, changes: { status: { from: result.from, to: "encerrado" } }, reason: input.reason?.trim() || undefined },
  });
}
