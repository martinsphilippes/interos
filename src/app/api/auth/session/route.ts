import { NextResponse } from "next/server";
import { z } from "zod";
import { clearSession, createSession } from "@/server/auth/session";
import { clearPartnerSession, createPartnerSession } from "@/server/auth/partner-session";
import { IdentityError, enteredByEmailLink, verifyAccessToken, type VerifiedIdentity } from "@/server/auth/supabase-identity";
import { revokeSessionsBefore } from "@/server/auth/session-revocation";
import { activateInvitedMemberships, loginOfficesOf, pickOffice } from "@/server/partners/offices";
import { clearPasswordChangeAfterEmailLink } from "@/server/partners/service";
import { getById, list, update } from "@/server/db";
import { COLLECTIONS, type User } from "@/domain/types";
import { safeNextFor } from "@/domain/partners/redirects";
import { isPartnerUserId, type PartnerUser } from "@/domain/partners/types";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  /** Access token emitido pelo Supabase Auth no navegador. */
  accessToken: z.string().min(1, "accessToken ausente"),
  /** "Lembrar meu acesso": sem lembrar, o cookie dura só a sessão do navegador. */
  remember: z.boolean().optional(),
  /**
   * Encerrar as outras sessões desta pessoa (a tela "definir nova senha" sempre pede). Só alcança as sessões de quem
   * o Supabase acabou de confirmar no token: ninguém encerra a sessão de outra pessoa.
   */
  revokeOtherSessions: z.boolean().optional(),
  /**
   * Destino pedido (`?next=` do login). Não é confiável: o servidor só o aceita se for do público de quem entrou
   * (parceiro: só o Portal do Contador; interno: nunca o portal) e devolve o destino final em `redirectTo`.
   */
  next: z.string().max(2048).optional(),
});
type SessionBody = z.infer<typeof bodySchema>;

const PARTNER_INACTIVE = "Seu acesso ao Portal do Contador está desativado. Fale com a Intercert.";
const PARTNER_NO_OFFICE = "Você não tem nenhum escritório ativo no Portal do Contador. Fale com a Intercert ou com o responsável do seu escritório.";

/** Resposta quando as sessões desta pessoa foram encerradas depois que esta entrada começou. */
const SESSIONS_JUST_REVOKED = "As sessões desta conta acabaram de ser encerradas. Entre novamente; se continuar acontecendo, use “Esqueci minha senha” ou fale com o administrador.";

/** Mensagem clara quando o login do Supabase Auth não corresponde a um usuário ativo do INTEROS. */
async function rejectionFor(user: User | null, email: string | undefined, provider: string | undefined): Promise<string> {
  // Só usuário explicitamente ativo recebe sessão (documento sem `active` é tratado como desativado).
  if (user) return "Este usuário está desativado. Fale com o administrador.";
  // O uid não existe em users: pode ser um login Microsoft com e-mail já cadastrado por outro método.
  const normalized = email?.trim().toLowerCase();
  if (normalized) {
    const candidates = new Set([normalized, email!.trim()]);
    for (const candidate of candidates) {
      const matches = await list<User>(COLLECTIONS.users, { where: [["email", "==", candidate]], limit: 1 });
      if (matches.length > 0) {
        return provider === "azure"
          ? "Conta Microsoft não vinculada; fale com o administrador."
          : "Esta conta não está vinculada ao seu usuário do INTEROS; fale com o administrador.";
      }
    }
  }
  return provider === "azure"
    ? "Seu e-mail Microsoft não tem acesso ao INTEROS. Fale com o administrador."
    : "Este usuário não tem acesso ao INTEROS. Fale com o administrador.";
}

/** Troca o access token do Supabase Auth por um cookie de sessão httpOnly (só para usuários cadastrados e ativos). */
export async function POST(request: Request) {
  // Hora da sessão: o instante em que esta entrada começa, ANTES de perguntar ao Supabase se o token vale. Um corte
  // de sessões gravado depois disso (senha trocada, papel trocado ou login desativado pelo administrador, outra
  // entrada por link de e-mail) derruba também o cookie que esta entrada emitir — mesmo que ele seja gravado no
  // navegador um instante depois do corte.
  const startedMs = Date.now();
  let body: SessionBody;
  try {
    body = bodySchema.parse(await request.json());
  } catch {
    return NextResponse.json({ error: "accessToken ausente" }, { status: 400 });
  }
  try {
    const identity = await verifyAccessToken(body.accessToken);
    const user = await getById<User>(COLLECTIONS.users, identity.uid);
    // Pessoa do Portal do Contador (identidade própria, fora de users): mesma conferência, cookie próprio.
    if (!user && isPartnerUserId(identity.uid)) return await enterPartner(identity, body, startedMs);
    if (!user || user.active !== true) {
      return NextResponse.json({ error: await rejectionFor(user, identity.email, identity.provider), code: "not_linked" }, { status: 403 });
    }
    // Entrou por um link de e-mail (ex.: "Esqueci minha senha", "Ativar minha conta"), ou a tela de nova senha pediu:
    // quem troca a senha pelo e-mail às vezes o faz porque outra pessoa a sabia. As sessões do INTEROS com hora
    // anterior ao início desta entrada deixam de valer (hora exata, nunca para trás, com novas tentativas). A troca de
    // senha já encerrou no Supabase as sessões dos outros, então ninguém consegue entrar de novo com elas. Se o corte
    // não puder ser gravado, ninguém entra (503) e a tela permite tentar de novo.
    const viaEmailLink = enteredByEmailLink(identity);
    if (body.revokeOtherSessions && !viaEmailLink) {
      console.warn(`[auth] encerrar sessões pedido sem link de e-mail no token (métodos: ${identity.methods.join(",") || "nenhum"})`);
    }
    const cutMs = viaEmailLink || body.revokeOtherSessions ? await revokeSessionsBefore(identity.uid, startedMs) : Date.parse(user.sessionsRevokedAt ?? "") || 0;
    // Corte posterior ao início desta entrada (as sessões foram encerradas enquanto ela acontecia): o cookie já
    // nasceria encerrado. Recusa com aviso claro em vez de responder "entrou" com uma sessão que não vale.
    if (cutMs > startedMs) return NextResponse.json({ error: SESSIONS_JUST_REVOKED, code: "sessions_revoked" }, { status: 409 });
    // Identidade conferida no Supabase Auth (senha, link de senha ou Microsoft): sessão marcada como login verificado.
    const { uid } = await createSession(identity.uid, { via: "auth", remember: body.remember, issuedAtMs: startedMs });
    return NextResponse.json({ ok: true, uid, redirectTo: safeNextFor("interno", body.next) });
  } catch (error) {
    if (error instanceof IdentityError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("[auth] falha ao criar sessão", error);
    return NextResponse.json({ error: "Não foi possível entrar. Tente novamente." }, { status: 503 });
  }
}

/**
 * Entrada de uma pessoa do Portal do Contador: pessoa ativa, ao menos um vínculo ativo ou convidado num escritório
 * ativo, o mesmo corte de sessões da equipe interna (entrada por link de e-mail ou tela de nova senha) e cookie próprio
 * com o escritório escolhido (o último usado, se ainda vale). A primeira entrada aceita os convites (vínculo convidado
 * → ativo). Sessão marcada como login verificado.
 */
async function enterPartner(identity: VerifiedIdentity, body: SessionBody, startedMs: number): Promise<NextResponse> {
  const partner = await getById<PartnerUser>(COLLECTIONS.partnerUsers, identity.uid);
  if (!partner || partner.active !== true) return NextResponse.json({ error: PARTNER_INACTIVE, code: "not_linked" }, { status: 403 });
  const choices = await loginOfficesOf(partner.id);
  const choice = pickOffice(choices, partner.lastOfficeId);
  if (!choice) return NextResponse.json({ error: PARTNER_NO_OFFICE, code: "not_linked" }, { status: 403 });
  const viaEmailLink = enteredByEmailLink(identity);
  const cutMs = viaEmailLink || body.revokeOtherSessions ? await revokeSessionsBefore(partner.id, startedMs, COLLECTIONS.partnerUsers) : Date.parse(partner.sessionsRevokedAt ?? "") || 0;
  if (cutMs > startedMs) return NextResponse.json({ error: SESSIONS_JUST_REVOKED, code: "sessions_revoked" }, { status: 409 });
  await activateInvitedMemberships(partner, choices);
  // Senha definida agora pelo link de e-mail (tela de nova senha): a troca obrigatória da senha provisória não vale mais.
  if (viaEmailLink && body.revokeOtherSessions) {
    // Falha aqui não impede a entrada: a tela "Sua senha de acesso" só volta a aparecer.
    await clearPasswordChangeAfterEmailLink(partner).catch((error: unknown) => console.warn("[auth] falha ao desligar a troca obrigatória do parceiro", error));
  }
  await createPartnerSession(partner.id, choice.office.id, { via: "auth", remember: body.remember, issuedAtMs: startedMs });
  try {
    await update<PartnerUser>(COLLECTIONS.partnerUsers, partner.id, { lastLoginAt: new Date().toISOString(), lastOfficeId: choice.office.id });
  } catch (error) {
    // Só registro de uso: a entrada já valeu.
    console.warn("[auth] falha ao registrar a entrada do parceiro", error);
  }
  return NextResponse.json({ ok: true, uid: partner.id, redirectTo: safeNextFor("parceiro", body.next) });
}

/** Saída: apaga os dois cookies (um navegador tem um público por vez, mas a saída não depende disso). */
export async function DELETE() {
  await clearSession();
  await clearPartnerSession();
  return NextResponse.json({ ok: true });
}
