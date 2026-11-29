import { NextResponse } from "next/server";
import { z } from "zod";
import { clearSession, createSession } from "@/server/auth/session";
import { IdentityError, enteredByEmailLink, verifyAccessToken } from "@/server/auth/supabase-identity";
import { revokeSessionsBefore } from "@/server/auth/session-revocation";
import { getById, list } from "@/server/db";
import { COLLECTIONS, type User } from "@/domain/types";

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
});

/** Mensagem clara quando o login do Supabase Auth não corresponde a um usuário do INTEROS. */
async function rejectionFor(uid: string, email: string | undefined, provider: string | undefined): Promise<string | null> {
  const user = await getById<User>(COLLECTIONS.users, uid);
  // Só usuário explicitamente ativo recebe sessão (documento sem `active` é tratado como desativado).
  if (user) return user.active === true ? null : "Este usuário está desativado. Fale com o administrador.";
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
  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await request.json());
  } catch {
    return NextResponse.json({ error: "accessToken ausente" }, { status: 400 });
  }
  try {
    const identity = await verifyAccessToken(body.accessToken);
    const rejection = await rejectionFor(identity.uid, identity.email, identity.provider);
    if (rejection) return NextResponse.json({ error: rejection, code: "not_linked" }, { status: 403 });
    // Entrou por um link de e-mail (ex.: "Esqueci minha senha", "Ativar minha conta"), ou a tela de nova senha pediu:
    // quem troca a senha pelo e-mail às vezes o faz porque outra pessoa a sabia. As sessões do INTEROS abertas antes
    // deste instante deixam de valer (hora exata, nunca para trás, com novas tentativas); a sessão nova é emitida a
    // partir do corte. Se o corte não puder ser gravado, ninguém entra (503) e a tela permite tentar de novo.
    const viaEmailLink = enteredByEmailLink(identity);
    if (body.revokeOtherSessions && !viaEmailLink) {
      console.warn(`[auth] encerrar sessões pedido sem link de e-mail no token (métodos: ${identity.methods.join(",") || "nenhum"})`);
    }
    const notBeforeMs = viaEmailLink || body.revokeOtherSessions ? await revokeSessionsBefore(identity.uid, Date.now()) : undefined;
    // Identidade conferida no Supabase Auth (senha, link de senha ou Microsoft): sessão marcada como login verificado.
    const { uid } = await createSession(identity.uid, { via: "auth", remember: body.remember, notBeforeMs });
    return NextResponse.json({ ok: true, uid });
  } catch (error) {
    if (error instanceof IdentityError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("[auth] falha ao criar sessão", error);
    return NextResponse.json({ error: "Não foi possível entrar. Tente novamente." }, { status: 503 });
  }
}

export async function DELETE() {
  await clearSession();
  return NextResponse.json({ ok: true });
}
