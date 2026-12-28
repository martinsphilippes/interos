/**
 * AppInter — sessão e guardas do app do cliente do escritório (docs/portal-contador/05-modulos-de-trabalho.md, 8.5).
 *
 * É um terceiro público, com cookie e identidade próprios (`partner_app_people`): as guardas da equipe e do portal o
 * tratam como não autenticado, e as daqui não aceitam os cookies deles.
 *
 * Em TODA requisição o servidor confere no banco: o app e o escritório ativos, o módulo ligado, a pessoa ativa e
 * posterior ao corte de sessões, e as empresas dela que seguem ativas. Encerrar um acesso, inativar um cliente ou
 * desligar o módulo vale no próximo toque.
 *
 * Guardas: páginas `requireAppPage`, Server Actions `requireAppAction`, rotas `requireAppRequest` — nomes próprios para
 * o verificador de cobertura (scripts/check-access) distinguir.
 */
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { appPath, slugProblem, type AppPerson, type ClientApp } from "@/domain/partners/client-app";
import type { OfficeClient } from "@/domain/partners/office-clients";
import { hiddenFolders, type OfficeDrive } from "@/domain/partners/office-drive";
import { effectiveSubmodules, type PortalSubmoduleKey } from "@/domain/partners/submodules";
import { membershipId, type PartnerMembership, type PartnerOffice } from "@/domain/partners/types";
import { COLLECTIONS } from "@/domain/types";
import { ORG_ID, col, getById, getManyByIds } from "../db";
import { docdb, type DocumentSnapshot } from "../docdb";
import { BusinessError } from "./errors";
import { resolvePartnerPermissions } from "./permissions";
import { APP_PREVIEW_COOKIE, APP_PREVIEW_MINUTES, APP_RENEW_DAYS, APP_SESSION_COOKIE, APP_SESSION_DAYS, openAppPreview, openAppSession, sealAppPreview, sealAppSession, type AppPreview } from "./app-session-token";

/** O app de um escritório, como qualquer pessoa pode ver: marca e contato. */
export interface PublicApp {
  app: ClientApp;
  office: PartnerOffice;
  submodules: ReadonlySet<PortalSubmoduleKey>;
}

/** Contexto da requisição: tudo conferido no servidor, nada vem do navegador. */
export interface AppContext extends PublicApp {
  person: AppPerson;
  /** Empresas da pessoa que seguem ativas no escritório, em ordem de nome. */
  clients: OfficeClient[];
  clientIds: ReadonlySet<string>;
  /** Aberto por alguém do escritório ("ver como o cliente"): nada pode ser gravado. */
  preview?: AppPreview;
  /**
   * Pastas reservadas que não aparecem nesta abertura: as de quem o responsável não liberou. Na prévia, as reservadas
   * continuam reservadas para quem, no escritório, não é responsável.
   */
  hidden: ReadonlySet<string>;
  /** O escritório cobra pelo app (seção 8.6). Na prévia, só para quem, no escritório, vê o financeiro. */
  bills: boolean;
  /** O cookie está ficando velho: o app o renova. */
  renew: boolean;
}

export const APP_PREVIEW_READONLY = "Você está vendo o app como o cliente vê. Aqui nada pode ser alterado.";
const EXPIRED = "Seu acesso expirou. Entre de novo.";
const NO_ACCESS = { error: EXPIRED, status: 401 } as const;

const own = <T extends { organizationId: string }>(snap: DocumentSnapshot | undefined): T | null => {
  const data = snap?.data();
  return data && data.organizationId === ORG_ID ? ({ ...data, id: snap!.id } as unknown as T) : null;
};

function publicOf(app: ClientApp | null, office: PartnerOffice | null): PublicApp | null {
  if (!app || !office || office.status !== "ativo" || app.officeId !== office.id) return null;
  const submodules = effectiveSubmodules(office.submodules);
  return submodules.has("app-cliente") ? { app, office, submodules } : null;
}

/** App pelo endereço, sem sessão: para a tela de entrada, o ícone e o manifesto. null = não existe ou está desligado. */
export const publicApp = cache(async (slug: string): Promise<PublicApp | null> => {
  if (slugProblem(slug)) return null;
  const app = await getById<ClientApp>(COLLECTIONS.partnerApps, slug);
  return app ? publicOf(app, await getById<PartnerOffice>(COLLECTIONS.partnerOffices, app.officeId)) : null;
});

/** Quem está usando o app; null = sem acesso (sem cookie, vencido, encerrado, app desligado). Uma leitura por pedido. */
export const getAppContext = cache(async (slug: string): Promise<AppContext | null> => {
  const store = await cookies();
  const preview = openAppPreview(store.get(APP_PREVIEW_COOKIE)?.value, slug);
  const session = preview ? null : openAppSession(store.get(APP_SESSION_COOKIE)?.value, slug);
  const stamp = preview ?? session;
  if (!stamp) return null;
  const [appSnap, officeSnap, driveSnap, ...rest] = await docdb.getAll(
    col(COLLECTIONS.partnerApps).doc(slug),
    col(COLLECTIONS.partnerOffices).doc(stamp.officeId),
    col(COLLECTIONS.partnerDrives).doc(stamp.officeId),
    ...(stamp.personId ? [col(COLLECTIONS.partnerAppPeople).doc(stamp.personId)] : []),
    ...(preview ? [col(COLLECTIONS.partnerMemberships).doc(membershipId(preview.officeId, preview.by))] : []),
  );
  const found = publicOf(own<ClientApp>(appSnap), own<PartnerOffice>(officeSnap));
  if (!found) return null;
  const stored = stamp.personId ? own<AppPerson>(rest[0]) : null;
  if (stamp.personId && (!stored || stored.officeId !== stamp.officeId || stored.status !== "ativo")) return null;
  if (session && stored?.sessionsRevokedAt && session.iatMs < Date.parse(stored.sessionsRevokedAt)) return null;
  const opener = preview ? own<PartnerMembership>(rest.at(-1)) : null;
  if (preview && opener?.status !== "ativo") return null;
  const person = stored ?? viewer(stamp.officeId, preview!.clientId);
  const wanted = person.clientIds;
  const clients = [...(await getManyByIds<OfficeClient>(COLLECTIONS.partnerOfficeClients, wanted)).values()]
    .filter((c) => c.officeId === stamp.officeId && c.status === "ativo")
    .sort((a, b) => a.tradeName.localeCompare(b.tradeName, "pt-BR"));
  if (!clients.length) return null;
  const seesReserved = preview ? opener?.role === "responsavel" && (!stored || stored.reserved === true) : stored?.reserved === true;
  const hidden = new Set(hiddenFolders(own<OfficeDrive>(driveSnap)?.folders ?? [], seesReserved));
  const bills = found.submodules.has("financeiro-escritorio") && (!opener || resolvePartnerPermissions({ id: opener.partnerUserId, role: opener.role, extras: opener.extras, submodules: found.submodules }).has("contador.financeiro.ver"));
  const renew = Boolean(session) && Date.now() - stamp.iatMs > APP_RENEW_DAYS * 86_400_000;
  return { ...found, person, clients, clientIds: new Set(clients.map((c) => c.id)), preview: preview ?? undefined, hidden, bills, renew };
});

/** Na prévia de um cliente, sem pessoa escolhida: tudo dele que quem abriu alcança. */
const viewer = (officeId: string, clientId: string): AppPerson => ({ id: "previa", organizationId: ORG_ID, officeId, name: "Cliente", clientIds: [clientId], status: "ativo", createdAt: "", updatedAt: "" });

// ---------------------------------------------------------------------------
// Guardas
// ---------------------------------------------------------------------------

export async function requireAppPage(slug: string): Promise<AppContext> {
  const ctx = await getAppContext(slug);
  if (!ctx) redirect(appPath(slug, "/entrar"));
  return ctx;
}

/** Server Action: exige a pessoa. A prévia do escritório não grava nada. */
export async function requireAppAction(slug: string): Promise<AppContext> {
  const ctx = await getAppContext(slug);
  if (!ctx) throw new BusinessError(EXPIRED);
  if (ctx.preview) throw new BusinessError(APP_PREVIEW_READONLY);
  return ctx;
}

/** Rota de arquivo: o contexto ou o motivo da recusa (quem responde escolhe entre página e JSON). */
export async function requireAppRequest(slug: string, use: "ler" | "gravar"): Promise<AppContext | { error: string; status: number }> {
  const ctx = await getAppContext(slug);
  if (!ctx) return NO_ACCESS;
  return use === "gravar" && ctx.preview ? { error: APP_PREVIEW_READONLY, status: 403 } : ctx;
}

// ---------------------------------------------------------------------------
// Cookies
// ---------------------------------------------------------------------------

const cookieOptions = (slug: string, maxAge: number) => ({ httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: appPath(slug), maxAge });

/** Grava a sessão (identidade já conferida por quem chama). */
export async function createAppSession(slug: string, officeId: string, personId: string): Promise<void> {
  const store = await cookies();
  store.set(APP_SESSION_COOKIE, sealAppSession({ slug, officeId, personId }), cookieOptions(slug, APP_SESSION_DAYS * 86_400));
}

/** "Ver como o cliente": quem chama já conferiu a permissão no portal. */
export async function createAppPreview(preview: Pick<AppPreview, "slug" | "officeId" | "clientId" | "personId" | "by">): Promise<void> {
  const store = await cookies();
  store.set(APP_PREVIEW_COOKIE, sealAppPreview(preview), cookieOptions(preview.slug, APP_PREVIEW_MINUTES * 60));
}

/** Sai do app; na prévia, só da prévia. */
export async function clearAppSession(slug: string, only?: "previa"): Promise<void> {
  const store = await cookies();
  store.set(APP_PREVIEW_COOKIE, "", cookieOptions(slug, 0));
  if (only !== "previa") store.set(APP_SESSION_COOKIE, "", cookieOptions(slug, 0));
}
