import "server-only";
/**
 * Portal do Contador — AppInter (seção 8.5): o app do escritório (endereço e marca) e quem entra nele. O escritório vem
 * sempre da sessão do parceiro (quem chama confere a permissão); a pessoa do cliente, do cookie do app.
 *
 * Não há senha. Entra-se por convite (link de uso único, do WhatsApp ou do e-mail) ou por um código enviado ao e-mail
 * cadastrado pelo escritório. O banco guarda só o hash dos dois.
 *
 * Concorrência: criar o app e dar acesso travam o documento do escritório. Dois convites ao mesmo tempo não criam a
 * mesma pessoa duas vezes, e dois escritórios não ficam com o mesmo endereço.
 */
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { COLLECTIONS } from "@/domain/types";
import {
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
  inviteMessage,
  logoProblem,
  samePerson,
  type AppDevice,
  type AppPerson,
  type AppPersonDraft,
  type AppSettingsInput,
  type ClientApp,
  type ClientAppLogo,
} from "@/domain/partners/client-app";
import type { OfficeClient } from "@/domain/partners/office-clients";
import { emailIdentity } from "@/domain/phone";
import type { PartnerOffice } from "@/domain/partners/types";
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
    tx.set(appRef(slug), stripUndefined({ ...base, ...data, invitedAt: app?.invitedAt, logoVersion: input.logo ? String(now.getTime()) : dataUrl ? app?.logoVersion : undefined, updatedBy: actor.id }));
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

const peopleOf = (tx: Transaction, officeId: string) => txList<AppPerson>(tx, COLLECTIONS.partnerAppPeople, [["officeId", "==", officeId], ["status", "==", "ativo"]]);

/** Token novo para cada pessoa; o convite anterior dela deixa de valer. Só escreve. */
function issue(tx: Transaction, app: ClientApp, people: readonly AppPerson[], actor: PartnerActor, now: Date): { person: AppPerson; token: string }[] {
  const at = now.toISOString();
  const expiresAt = new Date(now.getTime() + INVITE_DAYS * 86_400_000).toISOString();
  if (!app.invitedAt) tx.update(appRef(app.id), { invitedAt: at, updatedAt: at });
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
 * Dá acesso a alguém e devolve o convite. Se a pessoa já entra no app deste escritório (mesmo e-mail ou celular), as
 * empresas novas entram no acesso que ela tem: ela não precisa de dois.
 */
export async function grantAccess(officeId: string, input: AppPersonInput, actor: PartnerActor, now: Date = new Date()): Promise<Invited & { existing: boolean }> {
  const checked = checkPerson(input);
  if ("error" in checked) throw new BusinessError(checked.error);
  const clientIds = await clientsFor(officeId, input.clientIds);
  const { app, office, issued, existing } = await docdb.runTransaction(async (tx) => {
    const { app, office } = await lockApp(tx, officeId);
    const known = (await peopleOf(tx, officeId)).find((p) => samePerson(p, checked.data));
    const person = known ? merged(known, checked.data, clientIds) : newPerson(officeId, { ...checked.data, clientIds }, actor, now.toISOString());
    return { app, office, issued: issue(tx, app, [person], actor, now), existing: Boolean(known) };
  });
  const [invite] = await deliver(app, office, issued);
  await auditApp(officeId, actor, "Escritório deu acesso ao app", { action: "acesso", clients: clientIds.length, existing });
  return { ...invite, existing };
}

/** O acesso de quem já entra, com as empresas e o contato que faltavam. O nome e as pastas continuam os dele. */
function merged(p: AppPerson, data: Pick<AppPerson, "phone" | "email">, clientIds: readonly string[]): AppPerson {
  const all = [...new Set([...p.clientIds, ...clientIds])];
  if (all.length > MAX_PERSON_CLIENTS) throw new BusinessError(`${p.name} já acompanha ${p.clientIds.length} clientes. O limite é ${MAX_PERSON_CLIENTS}.`);
  return { ...p, clientIds: all, phone: p.phone ?? data.phone, email: p.email ?? data.email };
}

/** Muda nome, contato, empresas ou pastas de quem já tem acesso. */
export async function editPerson(officeId: string, input: AppPersonInput & { id: string }, actor: PartnerActor, now: Date = new Date()): Promise<void> {
  const checked = checkPerson(input);
  if ("error" in checked) throw new BusinessError(checked.error);
  // Empresa que a pessoa já acompanhava pode ter sido inativada: continua na lista dela, sem aparecer.
  const current = await getById<AppPerson>(COLLECTIONS.partnerAppPeople, input.id);
  const before = new Set(current?.clientIds ?? []);
  const added = input.clientIds.filter((id) => !before.has(id));
  if (added.length) await clientsFor(officeId, added);
  const clientIds = [...new Set(input.clientIds)];
  if (!clientIds.length) throw new BusinessError("Escolha ao menos um cliente ou encerre o acesso.");
  if (clientIds.length > MAX_PERSON_CLIENTS) throw new BusinessError(`Uma pessoa pode acompanhar até ${MAX_PERSON_CLIENTS} clientes.`);
  await docdb.runTransaction(async (tx) => {
    await lockApp(tx, officeId);
    const people = await peopleOf(tx, officeId);
    const person = people.find((p) => p.id === input.id);
    if (!person) throw new BusinessError(PERSON_NOT_FOUND);
    const twin = people.find((p) => p.id !== input.id && samePerson(p, checked.data));
    if (twin) throw new BusinessError(`${twin.name} já tem acesso com este contato.`);
    const { id, ...data } = { ...person, ...checked.data, clientIds, updatedAt: now.toISOString() };
    // O código e o convite foram para o contato antigo: deixam de valer.
    const moved = person.email !== checked.data.email;
    tx.set(personRef(id), stripUndefined(moved ? { ...data, code: undefined, invite: undefined } : data));
  });
  await auditApp(officeId, actor, "Escritório alterou um acesso do app", { action: "acesso_editar" });
}

/** Convite novo para quem perdeu o link, trocou de aparelho ou ainda não entrou. As sessões abertas continuam. */
export async function reinvite(officeId: string, personId: string, actor: PartnerActor, now: Date = new Date()): Promise<Invited> {
  const { app, office, issued } = await docdb.runTransaction(async (tx) => {
    const { app, office } = await lockApp(tx, officeId);
    const snap = await txGetOwn(tx, personRef(personId));
    const person = snap ? entityOf<AppPerson>(snap) : null;
    if (person?.officeId !== officeId || person.status !== "ativo") throw new BusinessError(PERSON_NOT_FOUND);
    return { app, office, issued: issue(tx, app, [person], actor, now) };
  });
  return (await deliver(app, office, issued))[0];
}

/** Encerra o acesso na hora, em todos os aparelhos, ou o devolve (a pessoa volta a entrar com um convite novo). */
export async function setPersonActive(officeId: string, personId: string, active: boolean, actor: PartnerActor, now: Date = new Date()): Promise<void> {
  const at = now.toISOString();
  await docdb.runTransaction(async (tx) => {
    await lockApp(tx, officeId);
    const snap = await txGetOwn(tx, personRef(personId));
    const person = snap ? entityOf<AppPerson>(snap) : null;
    if (person?.officeId !== officeId) throw new BusinessError(PERSON_NOT_FOUND);
    if ((person.status === "ativo") === active) return;
    const twin = active && (await peopleOf(tx, officeId)).find((p) => samePerson(p, person));
    if (twin) throw new BusinessError(`${twin.name} já tem acesso com este contato.`);
    const { id, ...data } = person;
    tx.set(
      personRef(id),
      stripUndefined({ ...data, status: active ? "ativo" : "encerrado", endedAt: active ? undefined : at, endedByName: active ? undefined : actor.name, invite: undefined, code: undefined, devices: undefined, sessionsRevokedAt: at, updatedAt: at }),
    );
  });
  await auditApp(officeId, actor, active ? "Escritório devolveu um acesso do app" : "Escritório encerrou um acesso do app", { action: active ? "acesso_devolver" : "acesso_encerrar" });
}

export interface BulkInvite {
  invites: Invited[];
  /** Clientes sem celular com DDD nem e-mail no cadastro. */
  noContact: string[];
}

/** Convida de uma vez o contato de cada cliente que ainda não tem ninguém no app. */
export async function inviteClients(officeId: string, clientIds: readonly string[], actor: PartnerActor, now: Date = new Date()): Promise<BulkInvite> {
  const unique = [...new Set(clientIds)];
  if (!unique.length) throw new BusinessError("Escolha ao menos um cliente.");
  if (unique.length > MAX_INVITES) throw new BusinessError(`Convide até ${MAX_INVITES} clientes por vez.`);
  const clients = [...(await ownClients(officeId, unique)).values()].filter((c) => c.status === "ativo");
  const at = now.toISOString();
  const { app, office, issued, noContact } = await docdb.runTransaction(async (tx) => {
    const { app, office } = await lockApp(tx, officeId);
    const people = await peopleOf(tx, officeId);
    const covered = new Set(people.flatMap((p) => p.clientIds));
    // O mesmo contador ou sócio cuida de várias empresas: um acesso só, com todas.
    const touched = new Map<string, AppPerson>();
    const noContact: string[] = [];
    for (const c of clients) {
      if (covered.has(c.id)) continue;
      const checked = checkPerson(contactDraft(c));
      if ("error" in checked) {
        noContact.push(c.id);
        continue;
      }
      const known = [...touched.values(), ...people].find((p) => samePerson(p, checked.data));
      const person = known ? merged(known, checked.data, [c.id]) : newPerson(officeId, { ...checked.data, clientIds: [c.id] }, actor, at);
      touched.set(person.id, person);
    }
    return { app, office, issued: issue(tx, app, [...touched.values()], actor, now), noContact };
  });
  const invites = await deliver(app, office, issued);
  if (invites.length) await auditApp(officeId, actor, `Escritório convidou ${invites.length} pessoa(s) para o app`, { action: "convidar", count: invites.length });
  return { invites, noContact };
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
  const ready = await docdb.runTransaction(async (tx) => {
    const snap = await txGetOwn(tx, personRef(found.id));
    const person = snap ? entityOf<AppPerson>(snap) : null;
    const sent = person && codeSlots(person.code?.sent ?? [], now.getTime());
    if (!sent) return false;
    tx.update(personRef(found.id), { code: { hash: codeHash(found.id, code), expiresAt: new Date(now.getTime() + CODE_MINUTES * 60_000).toISOString(), attempts: 0, sent: [...sent, now.toISOString()] } });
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

/** Aparelho que aceitou avisos. O mesmo aparelho de novo só atualiza as chaves. */
export async function saveDevice(personId: string, device: Omit<AppDevice, "addedAt">, now: Date = new Date()): Promise<void> {
  if (!isPushEndpoint(device.endpoint) || !isPushKeys(device.p256dh, device.auth)) throw new BusinessError("Este navegador não consegue receber avisos.");
  await docdb.runTransaction(async (tx) => {
    const snap = await txGetOwn(tx, personRef(personId));
    if (!snap) throw new BusinessError(PERSON_NOT_FOUND);
    const others = (entityOf<AppPerson>(snap).devices ?? []).filter((d) => d.endpoint !== device.endpoint);
    tx.update(personRef(personId), { devices: [...others, { ...device, addedAt: now.toISOString() }].slice(-MAX_DEVICES) });
  });
}

export async function dropDevice(personId: string, endpoint: string): Promise<void> {
  await docdb.runTransaction(async (tx) => {
    const snap = await txGetOwn(tx, personRef(personId));
    if (snap) tx.update(personRef(personId), { devices: (entityOf<AppPerson>(snap).devices ?? []).filter((d) => d.endpoint !== endpoint) });
  });
}

/** Adoção do app, para a administração da Intercert: só quantidades. */
export async function appUsage(officeId: string): Promise<{ slug: string | null; people: number; using: number }> {
  const [app, people] = await Promise.all([appOf(officeId), orgQuery(COLLECTIONS.partnerAppPeople, [["officeId", "==", officeId], ["status", "==", "ativo"]]).select("firstAccessAt").get()]);
  return { slug: app?.id ?? null, people: people.size, using: people.docs.filter((d) => d.get("firstAccessAt")).length };
}
