import "server-only";
/**
 * Portal do Contador — AppInter (seção 8.5): o app do escritório (endereço e marca) e quem entra nele. O escritório vem
 * sempre da sessão do parceiro (quem chama confere a permissão); a pessoa do cliente, do cookie do app.
 *
 * Não há senha. Entra-se por convite (link de uso único, do WhatsApp ou do e-mail) ou por um código enviado ao e-mail
 * cadastrado pelo escritório. O banco guarda só o hash dos dois.
 *
 * Concorrência: criar o app e dar acesso travam o documento do escritório. Dois convites ao mesmo tempo não criam a
 * mesma pessoa duas vezes, e dois escritórios não ficam com o mesmo endereço. Quem está entrando muda só o próprio
 * registro: por isso a pessoa é lida de novo, travada, antes de ser gravada.
 */
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { COLLECTIONS } from "@/domain/types";
import {
  APP_CODES_PER_DAY,
  APP_PERSON_PREFIX,
  CODE_ATTEMPTS,
  CODE_MINUTES,
  INVITE_DAYS,
  MAX_DEVICES,
  MAX_INVITES,
  MAX_PERSON_CLIENTS,
  appPath,
  checkAppSettings,
  checkPerson,
  codeSlots,
  contactDraft,
  contactReplaced,
  inviteHold,
  inviteMessage,
  logoProblem,
  openFolders,
  sameAccess,
  samePerson,
  type AppDevice,
  type AppPerson,
  type AppPersonData,
  type AppPersonDraft,
  type AppSettingsInput,
  type ClientApp,
  type ClientAppLogo,
  type InviteHold,
} from "@/domain/partners/client-app";
import type { OfficeClient } from "@/domain/partners/office-clients";
import { hiddenFolders, reservedFolders, type OfficeDrive } from "@/domain/partners/office-drive";
import { emailIdentity } from "@/domain/phone";
import type { PartnerOffice } from "@/domain/partners/types";
import { dateKey } from "@/lib/format";
import { BusinessError } from "../auth/error-classes";
import { ORG_ID, col, getById, getManyByIds, list, newId, orgQuery, stripUndefined, txGetOwn, txList } from "../db";
import { FieldValue, docdb, type Transaction } from "../docdb";
import { emitEvent } from "../events";
import { sendEmails } from "../integrations/providers";
import { isConnected } from "../integrations/status";
import { isPushEndpoint, isPushKeys } from "../integrations/web-push";
import { generatePortalToken, hashPortalToken, portalLinkIdFor } from "../portal/token";
import { resolvePortalBaseUrl } from "../portal/service";
import { appEmail } from "./client-app-mail";
import type { DriveAccess } from "./drive";
import type { PartnerActor } from "./service";

const appRef = (slug: string) => col(COLLECTIONS.partnerApps).doc(slug);
const logoRef = (slug: string) => col(COLLECTIONS.partnerAppLogos).doc(slug);
const personRef = (id: string) => col(COLLECTIONS.partnerAppPeople).doc(id);
const entityOf = <T>(snap: { id: string; data(): unknown }): T => ({ ...(snap.data() as object), id: snap.id }) as T;
const LOCK_TIMEOUT_MS = 10_000;
const PERSON_NOT_FOUND = "Pessoa não encontrada. Recarregue a página.";
export const NO_APP = "O app do escritório ainda não foi criado.";

/** Privacidade: o evento leva autor e quantidades, nunca nome de cliente ou de pessoa. */
export async function auditApp(officeId: string, actor: PartnerActor, title: string, payload: Record<string, unknown>) {
  await emitEvent({ type: "partner.app_changed", actor: { id: actor.id, name: actor.name }, entity: { type: "partner_office", id: officeId }, title, payload: { officeId, actorKind: actor.kind, ...payload } });
}

export async function appOf(officeId: string): Promise<ClientApp | null> {
  return (await list<ClientApp>(COLLECTIONS.partnerApps, { where: [["officeId", "==", officeId]], limit: 1 }))[0] ?? null;
}

/** Trava o escritório (primeira leitura da transação) e lê o app dele. */
async function lockOffice(tx: Transaction, officeId: string): Promise<{ office: PartnerOffice; app: ClientApp | null }> {
  await tx.lockTimeout(LOCK_TIMEOUT_MS);
  const snap = await txGetOwn(tx, col(COLLECTIONS.partnerOffices).doc(officeId));
  if (!snap) throw new BusinessError("Escritório parceiro não encontrado.");
  return { office: entityOf<PartnerOffice>(snap), app: (await txList<ClientApp>(tx, COLLECTIONS.partnerApps, [["officeId", "==", officeId]]))[0] ?? null };
}
async function lockApp(tx: Transaction, officeId: string): Promise<{ office: PartnerOffice; app: ClientApp }> {
  const { office, app } = await lockOffice(tx, officeId);
  if (!app) throw new BusinessError(NO_APP);
  return { office, app };
}

// ---------------------------------------------------------------------------
// Endereço e marca
// ---------------------------------------------------------------------------

/** Cria ou altera o app. `logo`: ausente = a de hoje; null = sem logo. O endereço só muda antes do primeiro convite. */
export async function saveApp(officeId: string, input: AppSettingsInput & { logo?: string | null }, actor: PartnerActor, now: Date = new Date()): Promise<{ slug: string; created: boolean }> {
  const checked = checkAppSettings(input);
  if ("error" in checked) throw new BusinessError(checked.error);
  const badLogo = input.logo ? logoProblem(input.logo) : null;
  if (badLogo) throw new BusinessError(badLogo);
  const { slug, ...data } = checked.data;
  const at = now.toISOString();
  const created = await docdb.runTransaction(async (tx) => {
    const { app } = await lockOffice(tx, officeId);
    const moved = app?.id !== slug;
    if (moved && app?.invitedAt) throw new BusinessError("O endereço não muda mais: ele já está no celular dos clientes.");
    if (moved && (await tx.get(appRef(slug))).exists) throw new BusinessError("Este endereço já é de outro escritório. Escolha outro.");
    const kept = app && input.logo === undefined ? ((await tx.get(logoRef(app.id))).get("dataUrl") as string | undefined) : undefined;
    const dataUrl = input.logo ?? kept;
    const base = { organizationId: ORG_ID, officeId, createdAt: app?.createdAt ?? at, updatedAt: at };
    if (app && moved) {
      tx.delete(appRef(app.id));
      tx.delete(logoRef(app.id));
    }
    tx.set(appRef(slug), stripUndefined({ ...base, ...data, invitedAt: app?.invitedAt, codes: app?.codes, logoVersion: input.logo ? String(now.getTime()) : dataUrl ? app?.logoVersion : undefined, updatedBy: actor.id }));
    if (dataUrl) tx.set(logoRef(slug), { ...base, dataUrl });
    else if (app && !moved) tx.delete(logoRef(slug));
    return !app;
  });
  await auditApp(officeId, actor, created ? "Escritório criou o app dos clientes" : "Escritório alterou a marca do app", { action: created ? "criar" : "marca" });
  return { slug, created };
}

/** Imagem da logo, para o topo do app e o ícone do celular. */
export async function appLogo(slug: string): Promise<{ mimeType: string; bytes: Buffer } | null> {
  const logo = await getById<ClientAppLogo>(COLLECTIONS.partnerAppLogos, slug);
  const found = logo && /^data:(image\/(?:png|jpeg));base64,(.+)$/.exec(logo.dataUrl);
  return found ? { mimeType: found[1], bytes: Buffer.from(found[2], "base64") } : null;
}

// ---------------------------------------------------------------------------
// Quem tem acesso
// ---------------------------------------------------------------------------

export interface AppPersonInput extends AppPersonDraft {
  id?: string;
  clientIds: readonly string[];
}

/** Um convite pronto para mandar. O endereço só existe aqui: não dá para recuperar depois. */
export interface Invited {
  personId: string;
  personName: string;
  phone?: string;
  email?: string;
  clientIds: string[];
  url: string;
  message: string;
  /** Já foi por e-mail. */
  emailed: boolean;
}

async function ownClients(officeId: string, ids: readonly string[]): Promise<Map<string, OfficeClient>> {
  const found = await getManyByIds<OfficeClient>(COLLECTIONS.partnerOfficeClients, [...ids]);
  return new Map([...found].filter(([, c]) => c.officeId === officeId));
}

/** Clientes escolhidos para uma pessoa: do escritório e ativos. */
async function clientsFor(officeId: string, ids: readonly string[]): Promise<string[]> {
  const unique = [...new Set(ids)];
  if (!unique.length) throw new BusinessError("Escolha ao menos um cliente.");
  if (unique.length > MAX_PERSON_CLIENTS) throw new BusinessError(`Uma pessoa pode acompanhar até ${MAX_PERSON_CLIENTS} clientes.`);
  const found = await ownClients(officeId, unique);
  if (unique.some((id) => found.get(id)?.status !== "ativo")) throw new BusinessError("Um dos clientes não está mais ativo. Recarregue a página.");
  return unique;
}

/** Todos os que têm ou já tiveram acesso, sem travar: serve para procurar, não para gravar. */
const everyoneOf = (tx: Transaction, officeId: string) => txList<AppPerson>(tx, COLLECTIONS.partnerAppPeople, [["officeId", "==", officeId]]);
const peopleOf = async (tx: Transaction, officeId: string) => (await everyoneOf(tx, officeId)).filter((p) => p.status === "ativo");

async function lockPeople(tx: Transaction, officeId: string, ids: readonly string[]): Promise<Map<string, AppPerson>> {
  const snaps = await tx.getAll(...ids.map(personRef));
  return new Map(snaps.filter((s) => s.exists && s.get("organizationId") === ORG_ID && s.get("officeId") === officeId).map((s) => [s.id, entityOf<AppPerson>(s)]));
}
async function lockPerson(tx: Transaction, officeId: string, id: string): Promise<AppPerson> {
  const person = (await lockPeople(tx, officeId, [id])).get(id);
  if (!person) throw new BusinessError(PERSON_NOT_FOUND);
  return person;
}

/** Confere a pessoa e diz quais pastas são reservadas: elas não existem para quem não é responsável, e só ele as libera. */
async function checkedPerson(officeId: string, input: AppPersonInput, access: DriveAccess): Promise<{ data: AppPersonData; reserved: ReadonlySet<string> }> {
  const folders = (await getById<OfficeDrive>(COLLECTIONS.partnerDrives, officeId))?.folders ?? [];
  const hidden = hiddenFolders(folders, access.restricted);
  const checked = checkPerson(
    input,
    folders.filter((f) => !hidden.includes(f.id)),
  );
  if ("error" in checked) throw new BusinessError(checked.error);
  if (checked.data.reserved && !access.restricted) throw new BusinessError("Só o responsável pelo escritório libera as pastas reservadas.");
  return { data: checked.data, reserved: reservedFolders(folders) };
}

/** Quem convida recebe o link, e com ele entra como a pessoa: no acesso de quem vê pasta reservada, só o responsável mexe. */
function assertManages(person: AppPerson, access: DriveAccess) {
  if (person.reserved && !access.restricted) throw new BusinessError(`Só o responsável pelo escritório muda o acesso de ${person.name}.`);
}

/** O acesso recomeça: nada do que valia antes abre o app, e só conta como quem usa quem entrar de novo. */
const restarted = (person: AppPerson, at: string): AppPerson => ({ ...person, invite: undefined, code: undefined, devices: undefined, sessionsRevokedAt: at, firstAccessAt: undefined });

/** Token novo para cada pessoa; o convite anterior dela deixa de valer. Só escreve. */
function issue(tx: Transaction, app: ClientApp, people: readonly AppPerson[], actor: PartnerActor, now: Date): { person: AppPerson; token: string }[] {
  const at = now.toISOString();
  const expiresAt = new Date(now.getTime() + INVITE_DAYS * 86_400_000).toISOString();
  if (people.length && !app.invitedAt) tx.update(appRef(app.id), { invitedAt: at, updatedAt: at });
  return people.map((person) => {
    const token = generatePortalToken();
    const next: AppPerson = { ...person, invite: { hash: hashPortalToken(token), expiresAt, at, byName: actor.name }, updatedAt: at };
    const { id, ...data } = next;
    tx.set(personRef(id), stripUndefined(data));
    return { person: next, token };
  });
}

const newPerson = (officeId: string, data: Pick<AppPerson, "name" | "phone" | "email" | "folders" | "clientIds">, actor: PartnerActor, at: string): AppPerson => ({ ...data, id: `${APP_PERSON_PREFIX}${newId(COLLECTIONS.partnerAppPeople)}`, organizationId: ORG_ID, officeId, status: "ativo", createdAt: at, updatedAt: at, createdBy: actor.id });

const FOOTER = (app: ClientApp) => `Você recebeu este e-mail porque ${app.name} deu a você acesso ao aplicativo dela. Se não esperava, ignore.`;

/** Monta os endereços e manda por e-mail a quem tem. */
async function deliver(app: ClientApp, office: PartnerOffice, issued: readonly { person: AppPerson; token: string }[]): Promise<Invited[]> {
  const base = await resolvePortalBaseUrl();
  if (!base) throw new BusinessError("Endereço do sistema não configurado. Fale com a Intercert.");
  const invites = issued.map(({ person, token }) => {
    const url = `${base}${appPath(app.id, `/convite/${token}`)}`;
    return { person, url, message: inviteMessage({ appName: app.name, personName: person.name, url }) };
  });
  const withEmail = isConnected("email") ? invites.filter((i) => i.person.email) : [];
  const results = withEmail.length
    ? await sendEmails(
        withEmail.map(({ person, url }) =>
          appEmail(
            app,
            person.email!,
            {
              subject: `Seu acesso ao aplicativo da ${app.name}`,
              title: `Olá, ${person.name.split(/\s+/)[0]}!`,
              lines: ["Agora você recebe guias, folhas e documentos pelo nosso aplicativo, e manda por lá o que a gente precisar.", "Não precisa de senha. Abra no celular em que quer usar.", `O link é só seu e vale por ${INVITE_DAYS} dias.`],
              button: { label: "Entrar", url },
              footer: FOOTER(app),
            },
            office.email,
          ),
        ),
      )
    : [];
  const emailed = new Set(withEmail.filter((_, i) => results[i]?.ok).map((i) => i.person.id));
  return invites.map(({ person, url, message }) => ({ personId: person.id, personName: person.name, phone: person.phone, email: person.email, clientIds: person.clientIds, url, message, emailed: emailed.has(person.id) }));
}

/**
 * Dá acesso a alguém e devolve o convite. Se a pessoa já entra no app deste escritório (mesmo e-mail ou celular) com o
 * mesmo nome e as mesmas pastas, as empresas novas entram no acesso que ela tem: ela não precisa de dois.
 */
export async function grantAccess(officeId: string, input: AppPersonInput, actor: PartnerActor, access: DriveAccess, now: Date = new Date()): Promise<Invited & { existing: boolean }> {
  const { data, reserved } = await checkedPerson(officeId, input, access);
  const clientIds = await clientsFor(officeId, input.clientIds);
  const { app, office, issued, existing } = await docdb.runTransaction(async (tx) => {
    const { app, office } = await lockApp(tx, officeId);
    const found = (await peopleOf(tx, officeId)).find((p) => samePerson(p, data));
    const known = found ? await lockPerson(tx, officeId, found.id) : null;
    if (known) {
      assertManages(known, access);
      assertSameAccess({ ...known, folders: openFolders(known, reserved) }, data);
    }
    const person = known ? merged(known, data, clientIds) : newPerson(officeId, { ...data, clientIds }, actor, now.toISOString());
    return { app, office, issued: issue(tx, app, [person], actor, now), existing: Boolean(known) };
  });
  const [invite] = await deliver(app, office, issued);
  await auditApp(officeId, actor, "Escritório deu acesso ao app", { action: "acesso", clients: clientIds.length, existing });
  return { ...invite, existing };
}

/** Quem dá o acesso escolheu um nome e as pastas: se o contato já é de alguém com outros, ele precisa saber. */
function assertSameAccess(known: AppPerson, data: AppPersonData) {
  const same = sameAccess(known, data);
  if (same === "nome") throw new BusinessError(`Este contato já é de ${known.name}. Confira o celular e o e-mail, ou inclua a empresa no acesso que essa pessoa já tem.`);
  if (same === "pastas") throw new BusinessError(`${known.name} já tem acesso e vê outras pastas. Inclua a empresa no acesso que essa pessoa já tem.`);
}

/** O acesso de quem já entra, com as empresas e o contato que faltavam. O nome e as pastas continuam os dele. */
function merged(p: AppPerson, data: Pick<AppPerson, "phone" | "email">, clientIds: readonly string[]): AppPerson {
  const all = [...new Set([...p.clientIds, ...clientIds])];
  if (all.length > MAX_PERSON_CLIENTS) throw new BusinessError(`${p.name} já acompanha ${p.clientIds.length} clientes. O limite é ${MAX_PERSON_CLIENTS}.`);
  return { ...p, clientIds: all, phone: p.phone ?? data.phone, email: p.email ?? data.email };
}

/**
 * Muda nome, contato, empresas ou pastas de quem já tem acesso. Trocar o contato (o convite pode ter ido para a pessoa
 * errada) ou liberar as pastas reservadas (alguém da equipe pode ter entrado com o link) tira todo mundo do app e
 * devolve um convite novo; nas outras mudanças, null.
 */
export async function editPerson(officeId: string, input: AppPersonInput & { id: string }, actor: PartnerActor, access: DriveAccess, now: Date = new Date()): Promise<Invited | null> {
  const { data, reserved } = await checkedPerson(officeId, input, access);
  // Empresa que a pessoa já acompanhava pode ter sido inativada: continua na lista dela, sem aparecer.
  const current = await getById<AppPerson>(COLLECTIONS.partnerAppPeople, input.id);
  const before = new Set(current?.clientIds ?? []);
  const added = input.clientIds.filter((id) => !before.has(id));
  if (added.length) await clientsFor(officeId, added);
  const clientIds = [...new Set(input.clientIds)];
  if (!clientIds.length) throw new BusinessError("Escolha ao menos um cliente ou encerre o acesso.");
  if (clientIds.length > MAX_PERSON_CLIENTS) throw new BusinessError(`Uma pessoa pode acompanhar até ${MAX_PERSON_CLIENTS} clientes.`);
  const at = now.toISOString();
  const renewed = await docdb.runTransaction(async (tx) => {
    const { app, office } = await lockApp(tx, officeId);
    const twin = (await peopleOf(tx, officeId)).find((p) => p.id !== input.id && samePerson(p, data));
    const person = await lockPerson(tx, officeId, input.id);
    if (person.status !== "ativo") throw new BusinessError(PERSON_NOT_FOUND);
    assertManages(person, access);
    if (twin) throw new BusinessError(`${twin.name} já tem acesso com este contato.`);
    // A tela não mostra a pasta que ficou reservada depois; salvar outra coisa não pode tirá-la da lista.
    const waiting = data.reserved ? [] : (person.folders ?? []).filter((f) => !openFolders(person, reserved)!.includes(f));
    const next: AppPerson = { ...person, ...data, folders: data.folders && [...data.folders, ...waiting], clientIds, updatedAt: at };
    if (contactReplaced(person, data) || (data.reserved && !person.reserved)) return { app, office, issued: issue(tx, app, [restarted(next, at)], actor, now) };
    const { id, ...fields } = next;
    tx.set(personRef(id), stripUndefined(fields));
    return null;
  });
  const [invite] = renewed ? await deliver(renewed.app, renewed.office, renewed.issued) : [null];
  await auditApp(officeId, actor, "Escritório alterou um acesso do app", { action: "acesso_editar", renewed: Boolean(renewed) });
  return invite;
}

/** Convite novo para quem perdeu o link, trocou de aparelho ou ainda não entrou. As sessões abertas continuam. */
export async function reinvite(officeId: string, personId: string, actor: PartnerActor, access: DriveAccess, now: Date = new Date()): Promise<Invited> {
  const { app, office, issued } = await docdb.runTransaction(async (tx) => {
    const { app, office } = await lockApp(tx, officeId);
    const person = await lockPerson(tx, officeId, personId);
    if (person.status !== "ativo") throw new BusinessError(PERSON_NOT_FOUND);
    assertManages(person, access);
    return { app, office, issued: issue(tx, app, [person], actor, now) };
  });
  const [invite] = await deliver(app, office, issued);
  await auditApp(officeId, actor, "Escritório fez um convite novo para o app", { action: "convite_novo" });
  return invite;
}

/**
 * Encerra o acesso na hora, em todos os aparelhos, ou o devolve (a pessoa volta a entrar com um convite novo). Encerrar,
 * qualquer um que convida pode, também o de quem vê pasta reservada: só fecha.
 */
export async function setPersonActive(officeId: string, personId: string, active: boolean, actor: PartnerActor, access: DriveAccess, now: Date = new Date()): Promise<void> {
  const at = now.toISOString();
  await docdb.runTransaction(async (tx) => {
    await lockApp(tx, officeId);
    const others = active ? (await peopleOf(tx, officeId)).filter((p) => p.id !== personId) : [];
    const person = await lockPerson(tx, officeId, personId);
    if (active) assertManages(person, access);
    if ((person.status === "ativo") === active) return;
    const twin = others.find((p) => samePerson(p, person));
    if (twin) throw new BusinessError(`${twin.name} já tem acesso com este contato.`);
    const { id, ...data } = restarted(person, at);
    tx.set(personRef(id), stripUndefined({ ...data, status: active ? "ativo" : "encerrado", endedAt: active ? undefined : at, endedByName: active ? undefined : actor.name, updatedAt: at }));
  });
  await auditApp(officeId, actor, active ? "Escritório devolveu um acesso do app" : "Escritório encerrou um acesso do app", { action: active ? "acesso_devolver" : "acesso_encerrar" });
}

/** Cliente que ficou fora do convite de vários, e por quê. */
export type LeftOut = InviteHold & { clientId: string };
export interface BulkInvite {
  invites: Invited[];
  left: LeftOut[];
}

/** Convida de uma vez o contato de cada cliente que ainda não tem ninguém no app. */
export async function inviteClients(officeId: string, clientIds: readonly string[], actor: PartnerActor, access: DriveAccess, now: Date = new Date()): Promise<BulkInvite> {
  const unique = [...new Set(clientIds)];
  if (!unique.length) throw new BusinessError("Escolha ao menos um cliente.");
  if (unique.length > MAX_INVITES) throw new BusinessError(`Convide até ${MAX_INVITES} clientes por vez.`);
  const clients = [...(await ownClients(officeId, unique)).values()].filter((c) => c.status === "ativo");
  const at = now.toISOString();
  const { app, office, issued, left } = await docdb.runTransaction(async (tx) => {
    const { app, office } = await lockApp(tx, officeId);
    const everyone = await everyoneOf(tx, officeId);
    const people = { active: everyone.filter((p) => p.status === "ativo"), ended: everyone.filter((p) => p.status !== "ativo") };
    const covered = new Set(people.active.flatMap((p) => p.clientIds));
    const left: LeftOut[] = [];
    const wanted: { clientId: string; data: AppPersonData }[] = [];
    for (const c of clients) {
      if (covered.has(c.id)) continue;
      const contact = contactDraft(c);
      const checked = checkPerson(contact, []);
      const hold: InviteHold | null = "error" in checked ? { reason: "sem_contato" } : inviteHold(contact, people, access.restricted);
      if (hold) left.push({ clientId: c.id, ...hold });
      else if ("data" in checked) wanted.push({ clientId: c.id, data: checked.data });
    }
    const met = await lockPeople(
      tx,
      officeId,
      people.active.filter((p) => wanted.some((w) => samePerson(p, w.data))).map((p) => p.id),
    );
    // O mesmo contador ou sócio cuida de várias empresas: um acesso só, com todas.
    const touched = new Map<string, AppPerson>();
    for (const { clientId, data } of wanted) {
      const known = [...touched.values(), ...met.values()].find((p) => samePerson(p, data));
      const person = known ? merged(known, data, [clientId]) : newPerson(officeId, { ...data, clientIds: [clientId] }, actor, at);
      touched.set(person.id, person);
    }
    return { app, office, issued: issue(tx, app, [...touched.values()], actor, now), left };
  });
  const invites = await deliver(app, office, issued);
  if (invites.length) await auditApp(officeId, actor, `Escritório convidou ${invites.length} pessoa(s) para o app`, { action: "convidar", count: invites.length });
  return { invites, left };
}

// ---------------------------------------------------------------------------
// Entrar
// ---------------------------------------------------------------------------

/** Gasta o convite. null = não existe, venceu ou já foi usado (a tela não diz qual). */
export async function acceptInvite(app: ClientApp, token: string, now: Date = new Date()): Promise<AppPerson | null> {
  const hash = portalLinkIdFor(token);
  if (!hash) return null;
  const [found] = await list<AppPerson>(COLLECTIONS.partnerAppPeople, { where: [["invite.hash", "==", hash]], limit: 1 });
  if (!found) return null;
  return docdb.runTransaction(async (tx) => {
    const snap = await txGetOwn(tx, personRef(found.id));
    const person = snap ? entityOf<AppPerson>(snap) : null;
    if (person?.officeId !== app.officeId || person.status !== "ativo" || person.invite?.hash !== hash || person.invite.expiresAt <= now.toISOString()) return null;
    return entered(tx, person, now);
  });
}

function entered(tx: Transaction, person: AppPerson, now: Date): AppPerson {
  const at = now.toISOString();
  const { id, ...data } = { ...person, invite: undefined, code: undefined, firstAccessAt: person.firstAccessAt ?? at, lastAccessAt: at, updatedAt: at };
  tx.set(personRef(id), stripUndefined(data));
  return { id, ...data };
}

/** Só existe nesta forma: com o segredo do servidor, seis dígitos não são descobertos a partir do banco. */
function codeHash(personId: string, code: string): string {
  const secret = process.env.SESSION_COOKIE_SECRET;
  if (!secret && process.env.NODE_ENV === "production") throw new Error("SESSION_COOKIE_SECRET não configurado");
  return createHmac("sha256", secret ?? "dev-only-secret").update(`interos-client-app-code-v1:${personId}:${code}`).digest("hex");
}
const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

async function personByEmail(officeId: string, email: string): Promise<AppPerson | null> {
  const address = emailIdentity(email);
  if (!address) return null;
  return (await list<AppPerson>(COLLECTIONS.partnerAppPeople, { where: [["officeId", "==", officeId], ["email", "==", address], ["status", "==", "ativo"]], limit: 1 }))[0] ?? null;
}

/** Manda o código de entrada, se o e-mail tem acesso. Não diz se tem: quem chama responde sempre igual. */
export async function sendLoginCode(app: ClientApp, email: string, replyTo: string | undefined, now: Date = new Date()): Promise<void> {
  const found = await personByEmail(app.officeId, email);
  if (!found) return;
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const day = dateKey(now);
  const ready = await docdb.runTransaction(async (tx) => {
    const snap = await txGetOwn(tx, personRef(found.id));
    const person = snap ? entityOf<AppPerson>(snap) : null;
    const sent = person?.status === "ativo" ? codeSlots(person.code?.sent ?? [], now.getTime()) : null;
    if (!sent) return false;
    const codes = (await tx.get(appRef(app.id))).get("codes") as ClientApp["codes"];
    const count = codes?.day === day ? codes.count : 0;
    if (count >= APP_CODES_PER_DAY) {
      console.warn(`[appinter] o app ${app.id} chegou ao limite de códigos de entrada do dia`);
      return false;
    }
    tx.update(personRef(found.id), { code: { hash: codeHash(found.id, code), expiresAt: new Date(now.getTime() + CODE_MINUTES * 60_000).toISOString(), attempts: 0, sent: [...sent, now.toISOString()] } });
    tx.update(appRef(app.id), { codes: { day, count: count + 1 } });
    return true;
  });
  if (!ready) return;
  await sendEmails([
    appEmail(app, found.email!, { subject: `${code} é o seu código de entrada`, title: "Seu código de entrada", lines: [`Digite este código no aplicativo. Ele vale por ${CODE_MINUTES} minutos.`], code, footer: "Se você não pediu este código, ignore este e-mail: ninguém entra sem ele." }, replyTo),
  ]);
}

/** Confere o código. null = errado ou vencido (cada erro conta; depois de alguns, só um código novo serve). */
export async function enterWithCode(app: ClientApp, email: string, code: string, now: Date = new Date()): Promise<AppPerson | null> {
  const found = /^\d{6}$/.test(code) ? await personByEmail(app.officeId, email) : null;
  if (!found) return null;
  return docdb.runTransaction(async (tx) => {
    const snap = await txGetOwn(tx, personRef(found.id));
    const person = snap ? entityOf<AppPerson>(snap) : null;
    if (person?.status !== "ativo" || !person.code || person.code.expiresAt <= now.toISOString() || person.code.attempts >= CODE_ATTEMPTS) return null;
    if (sameHash(person.code.hash, codeHash(person.id, code))) return entered(tx, person, now);
    tx.update(personRef(person.id), { "code.attempts": FieldValue.increment(1) });
    return null;
  });
}

// ---------------------------------------------------------------------------
// Uso
// ---------------------------------------------------------------------------

const VISIT_EVERY_MS = 3_600_000;

/** Último acesso, no máximo uma gravação por hora. */
export async function registerVisit(person: AppPerson, now: Date = new Date()): Promise<void> {
  if (person.lastAccessAt && now.getTime() - Date.parse(person.lastAccessAt) < VISIT_EVERY_MS) return;
  await personRef(person.id).update({ lastAccessAt: now.toISOString() });
}

/** Pessoas do escritório que recebem avisos neste aparelho (o navegador tem uma inscrição só). */
async function holdersOf(officeId: string, endpoint: string): Promise<string[]> {
  const people = await list<AppPerson>(COLLECTIONS.partnerAppPeople, { where: [["officeId", "==", officeId], ["status", "==", "ativo"]] });
  return people.filter((p) => p.devices?.some((d) => d.endpoint === endpoint)).map((p) => p.id);
}

/**
 * Aparelho que aceitou avisos. O mesmo aparelho de novo só atualiza as chaves; se ele era de outra pessoa deste
 * escritório, passa a ser só desta: os avisos aparecem para quem está com o aparelho na mão.
 */
export async function saveDevice(officeId: string, personId: string, device: Omit<AppDevice, "addedAt">, now: Date = new Date()): Promise<void> {
  if (!isPushEndpoint(device.endpoint) || !isPushKeys(device.p256dh, device.auth)) throw new BusinessError("Este navegador não consegue receber avisos.");
  const ids = new Set([...(await holdersOf(officeId, device.endpoint)), personId]);
  await docdb.runTransaction(async (tx) => {
    const people = await lockPeople(tx, officeId, [...ids]);
    if (people.get(personId)?.status !== "ativo") throw new BusinessError(PERSON_NOT_FOUND);
    for (const p of people.values()) {
      const others = (p.devices ?? []).filter((d) => d.endpoint !== device.endpoint);
      tx.update(personRef(p.id), { devices: p.id === personId ? [...others, { ...device, addedAt: now.toISOString() }].slice(-MAX_DEVICES) : others });
    }
  });
}

/** Este aparelho deixa de receber os avisos do escritório, de quem quer que fossem. */
export async function dropDevice(officeId: string, endpoint: string): Promise<void> {
  const ids = await holdersOf(officeId, endpoint);
  if (!ids.length) return;
  await docdb.runTransaction(async (tx) => {
    for (const p of (await lockPeople(tx, officeId, ids)).values()) tx.update(personRef(p.id), { devices: (p.devices ?? []).filter((d) => d.endpoint !== endpoint) });
  });
}

/** Adoção do app, para a administração da Intercert: só quantidades. */
export async function appUsage(officeId: string): Promise<{ slug: string | null; people: number; using: number }> {
  const [app, people] = await Promise.all([appOf(officeId), orgQuery(COLLECTIONS.partnerAppPeople, [["officeId", "==", officeId], ["status", "==", "ativo"]]).select("firstAccessAt").get()]);
  return { slug: app?.id ?? null, people: people.size, using: people.docs.filter((d) => d.get("firstAccessAt")).length };
}
