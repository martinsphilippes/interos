import "server-only";
import { getSupabaseConfig } from "@/lib/supabase";

/** Identidade confirmada pelo Supabase Auth para um access token. */
export interface VerifiedIdentity {
  /** Id do usuário no INTEROS (app_metadata.interos_uid); sem vínculo, o id do Supabase (não existe em `users`). */
  uid: string;
  email?: string;
  /** "email", "azure"… */
  provider?: string;
  /**
   * Como esta sessão do Supabase foi aberta (claim `amr` do token): "password", "oauth", "recovery"… Vazio quando o
   * token não traz a claim. Confiável porque o próprio Supabase acabou de validar este mesmo token.
   */
  methods: string[];
}

/** Métodos de entrada que chegam por um link enviado por e-mail (recuperação de senha, convite, link mágico…). */
const EMAIL_LINK_METHODS = new Set(["recovery", "invite", "magiclink", "otp", "email/signup", "email_change"]);

/** A sessão foi aberta por um link de e-mail (ex.: "Esqueci minha senha")? */
export function enteredByEmailLink(identity: Pick<VerifiedIdentity, "methods">): boolean {
  return identity.methods.some((m) => EMAIL_LINK_METHODS.has(m));
}

/**
 * Métodos da claim `amr` de um access token do Supabase (JWT). Só lê a parte do meio: a assinatura já foi conferida
 * pelo Supabase em /auth/v1/user. Formato do Supabase: [{ method, timestamp }]; aceita também uma lista de textos.
 */
export function authMethodsOf(accessToken: string): string[] {
  const payload = accessToken.split(".")[1];
  if (!payload) return [];
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { amr?: unknown };
    if (!Array.isArray(claims.amr)) return [];
    return claims.amr
      .map((entry) => (typeof entry === "string" ? entry : entry && typeof entry === "object" ? (entry as { method?: unknown }).method : null))
      .filter((m): m is string => typeof m === "string" && m.length > 0 && m.length <= 40);
  } catch {
    return [];
  }
}

export class IdentityError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "IdentityError";
  }
}

/**
 * Confere o access token no próprio Supabase Auth (GET /auth/v1/user): token expirado, adulterado ou de sessão
 * encerrada é recusado na origem, sem depender de chaves locais.
 */
export async function verifyAccessToken(accessToken: string): Promise<VerifiedIdentity> {
  const { url, publishableKey } = getSupabaseConfig();
  let response: Response;
  try {
    response = await fetch(`${url}/auth/v1/user`, {
      headers: { apikey: publishableKey, Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    console.error("[auth] Supabase Auth indisponível", error);
    throw new IdentityError("Serviço de autenticação indisponível. Tente novamente.", 503);
  }
  if (response.status === 401 || response.status === 403) throw new IdentityError("Sessão de login inválida ou expirada. Entre novamente.", 401);
  if (!response.ok) throw new IdentityError("Serviço de autenticação indisponível. Tente novamente.", 503);
  const user = (await response.json()) as { id: string; email?: string; app_metadata?: { provider?: string; interos_uid?: string } };
  return {
    uid: user.app_metadata?.interos_uid || user.id,
    email: user.email,
    provider: user.app_metadata?.provider,
    methods: authMethodsOf(accessToken),
  };
}
