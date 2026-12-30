/**
 * Portal do Contador — sessão e guardas do parceiro (docs/portal-contador/03-especificacao.md, seção 1.3).
 *
 * O parceiro NÃO usa a sessão interna: tem cookie próprio (`interos_partner_session`) e identidade própria
 * (`partner_users`). Por isso toda guarda interna (`requireUser`, `requireScreen`, `requirePermission`,
 * `requireApiPermission`, que leem só `interos_session` e só `users`) o trata como não autenticado, por construção.
 *
 * Em TODA requisição o servidor lê, numa só ida ao banco, a pessoa, o vínculo pessoa ↔ escritório e o escritório do
 * cookie, e confere: pessoa ativa; cookie posterior ao corte de sessões; vínculo ativo; escritório ativo. Falha de
 * leitura nega (lança: a tela de erro aparece, nenhum dado sai). O `oid` do cookie é só a escolha do escritório; a
 * autoridade é o vínculo lido do banco.
 *
 * Guardas: páginas `requirePortalScreen`, Server Actions `requirePortalPermission`, rotas de API
 * `requirePortalApiPermission` — com nomes próprios para o verificador de cobertura distinguir (scripts/check-access).
 */
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COLLECTIONS } from "@/domain/types";
import { nodeViewKey, type PortalPermissionKey, type PortalScreenNodeKey, type EffectivePermissions } from "@/domain/permissions";
import { PORTAL_CREATE_PASSWORD, PORTAL_DENIED_REDIRECT } from "@/domain/partners/redirects";
import { effectiveSubmodules, type PortalSubmoduleKey } from "@/domain/partners/submodules";
import { membershipId, type PartnerMembership, type PartnerOffice, type PartnerRole, type PartnerUser } from "@/domain/partners/types";
import type { DocumentSnapshot } from "../docdb";
import { docdb } from "../docdb";
import { col, ORG_ID } from "../db";
import { chatOn } from "../integrations/chat-app";
import { ACCESS_DENIED_MESSAGE, BusinessError, PermissionError } from "./errors";
import { canPortal, resolvePartnerPermissions } from "./permissions";
import { SESSION_COOKIE } from "./session";
import type { SessionVia } from "./session-lock";
import { PARTNER_SESSION_COOKIE, PARTNER_SESSION_DAYS, decodePartnerSession, encodePartnerSession, partnerSessionAllowed } from "./partner-session-token";

export { PARTNER_SESSION_COOKIE } from "./partner-session-token";
/** Fachada de autorização do portal: telas e ações do portal importam daqui (nunca de ./session ou ./permissions). */
export { canPortal } from "./permissions";

/** Contexto da requisição do parceiro: tudo já conferido no servidor. Nada aqui vem do navegador. */
export interface PartnerContext {
  user: PartnerUser;
  office: PartnerOffice;
  membership: PartnerMembership;
  role: PartnerRole;
  /** Submódulos que valem para o escritório (com a base e as dependências). */
  submodules: ReadonlySet<PortalSubmoduleKey>;
  permissions: EffectivePermissions;
  /** Como a sessão foi criada (`auth` em produção, sempre). */
  via: SessionVia;
  /** Hora da sessão (início da entrada): a troca de escritório reemite o cookie com ela, sem "rejuvenescer" a sessão. */
  issuedAtMs: number;
  /** A pessoa pediu para lembrar o acesso (cookie persistente). */
  remember: boolean;
}

const UNAVAILABLE = "Sistema temporariamente indisponível. Tente novamente em alguns minutos.";
/** Sem sessão válida do parceiro: o proxy apaga os cookies e o login abre (sem laço). */
const PARTNER_LOGIN_REDIRECT = "/login?sessao=expirada";
export const OFFICE_CHANGED = "O escritório ativo mudou em outra aba. Recarregue a página antes de continuar.";

function ownDoc<T>(snap: DocumentSnapshot): T | null {
  const data = snap.data();
  if (!data || data.organizationId !== ORG_ID) return null;
  return { ...(data as T), id: snap.id } as T;
}

/** Grava o cookie do parceiro (identidade já conferida pelo chamador). Um navegador tem um público por vez. */
export async function createPartnerSession(uid: string, oid: string, options: { via: SessionVia; remember?: boolean; issuedAtMs?: number }): Promise<void> {
  const store = await cookies();
  const now = Date.now();
  const issuedMs = Math.min(options.issuedAtMs ?? now, now);
  // Um público por navegador: a sessão do parceiro apaga a interna (e vice-versa, session.ts).
  store.delete(SESSION_COOKIE);
  store.set(PARTNER_SESSION_COOKIE, encodePartnerSession(uid, oid, options.via, issuedMs, options.remember !== false), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    ...(options.remember === false ? {} : { maxAge: PARTNER_SESSION_DAYS * 24 * 60 * 60 }),
  });
}

export async function clearPartnerSession(): Promise<void> {
  const store = await cookies();
  store.delete(PARTNER_SESSION_COOKIE);
}

/** Pessoa, vínculo e escritório da sessão, conferidos; null quando a sessão não vale. Memoizado por requisição. */
export const getCurrentPartner = cache(async (): Promise<PartnerContext | null> => {
  const store = await cookies();
  const token = store.get(PARTNER_SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = decodePartnerSession(token);
  if (!session || !session.via) return null;
  if (!partnerSessionAllowed(session.via, process.env.NODE_ENV === "production")) return null;
  let snaps: DocumentSnapshot[];
  try {
    snaps = await docdb.getAll(
      col(COLLECTIONS.partnerUsers).doc(session.uid),
      col(COLLECTIONS.partnerMemberships).doc(membershipId(session.oid, session.uid)),
      col(COLLECTIONS.partnerOffices).doc(session.oid),
    );
  } catch (error) {
    console.error("[portal-contador] falha ao ler a sessão do parceiro", error);
    throw new Error(UNAVAILABLE);
  }
  const user = ownDoc<PartnerUser>(snaps[0]);
  const membership = ownDoc<PartnerMembership>(snaps[1]);
  const office = ownDoc<PartnerOffice>(snaps[2]);
  if (!user || user.active !== true) return null;
  if (user.sessionsRevokedAt && session.iatMs < Date.parse(user.sessionsRevokedAt)) return null;
  if (!membership || membership.status !== "ativo" || membership.officeId !== session.oid || membership.partnerUserId !== session.uid) return null;
  if (!office || office.status !== "ativo") return null;
  const submodules = new Set(effectiveSubmodules(office.submodules));
  // Sem o aplicativo da Meta configurado, o ConnectInter não aparece nem com o submódulo ligado: não haveria o que fazer nele.
  if (!chatOn()) submodules.delete("conversas");
  const permissions = resolvePartnerPermissions({ id: user.id, role: membership.role, extras: membership.extras, submodules });
  return { user, office, membership, role: membership.role, submodules, permissions, via: session.via, issuedAtMs: session.iatMs, remember: session.rem !== false };
});

/**
 * Senha provisória (definida pela Intercert) ainda pendente: as páginas vão para /portal-contador/criar-senha sem
 * rodar (requirePortalScreen), o layout só mostra "Sua senha de acesso", as ações recusam tudo menos criar a senha ou seguir
 * com a provisória (requirePortalPermission) e as APIs recusam tudo (requirePortalApiPermission). Ver
 * src/domain/partners/password.ts.
 */
const PASSWORD_KEY: PortalPermissionKey = "contador.perfil.senha";
const CREATE_PASSWORD_FIRST = "Escolha sua senha de acesso para continuar.";

/** Exige sessão válida do parceiro; sem ela, o login (o proxy apaga os cookies inválidos). */
export async function requirePartner(): Promise<PartnerContext> {
  const ctx = await getCurrentPartner();
  if (!ctx) redirect(PARTNER_LOGIN_REDIRECT);
  return ctx;
}

/** Página do portal: exige a tela (ou seção com página). Sem permissão → Visão geral com aviso (nunca negada). */
export async function requirePortalScreen(node: PortalScreenNodeKey): Promise<PartnerContext> {
  const ctx = await requirePartner();
  // Senha provisória ainda não trocada: a página não roda (nem os dados dela vão para o navegador).
  if (ctx.user.mustChangePassword === true) redirect(PORTAL_CREATE_PASSWORD);
  if (canPortal(ctx, nodeViewKey(node) as PortalPermissionKey)) return ctx;
  redirect(PORTAL_DENIED_REDIRECT);
}

/**
 * Server Action do portal: exige a permissão. Com `officeId` (o escritório que a página exibia), recusa quando o
 * escritório ativo mudou em outra aba — nunca grava no escritório errado.
 */
export async function requirePortalPermission(key: PortalPermissionKey, options: { officeId?: string } = {}): Promise<PartnerContext> {
  const ctx = await requirePartner();
  if (ctx.user.mustChangePassword === true && key !== PASSWORD_KEY) throw new BusinessError(CREATE_PASSWORD_FIRST);
  if (options.officeId !== undefined && options.officeId !== ctx.office.id) throw new BusinessError(OFFICE_CHANGED);
  if (!canPortal(ctx, key)) throw new PermissionError(ACCESS_DENIED_MESSAGE, key);
  return ctx;
}

/** Rota de API do portal: o contexto, ou Response JSON 401 (sem sessão) / 403 (sem permissão). */
export async function requirePortalApiPermission(key: PortalPermissionKey): Promise<PartnerContext | Response> {
  const ctx = await getCurrentPartner();
  if (!ctx) return Response.json({ ok: false, error: "Sessão ausente ou expirada." }, { status: 401 });
  if (ctx.user.mustChangePassword === true) return Response.json({ ok: false, error: CREATE_PASSWORD_FIRST }, { status: 403 });
  if (!canPortal(ctx, key)) return Response.json({ ok: false, error: ACCESS_DENIED_MESSAGE }, { status: 403 });
  return ctx;
}
