import "server-only";
/**
 * Encerrar as sessões do INTEROS de uma pessoa a partir de um instante: grava `users.sessionsRevokedAt`, e
 * getCurrentUser recusa todo cookie com hora de sessão anterior a ele (src/server/auth/session.ts).
 *
 * Quem usa:
 * - a entrada por link de e-mail ("Esqueci minha senha", "Ativar minha conta"): o corte é o início da própria entrada;
 * - o administrador (authAdmin: senha redefinida, login desativado, papel trocado): o corte é gravado DEPOIS de
 *   encerrar as sessões no Supabase Auth.
 * Por que a ordem e a hora da sessão bastam: a hora de um cookie é o instante em que a entrada COMEÇOU a ser conferida,
 * antes da pergunta ao Supabase. Quem conferiu antes de as sessões dele serem encerradas tem hora anterior ao corte e
 * cai; quem pergunta depois é recusado pelo próprio Supabase (sessão do token não existe mais). Não há janela no mesmo
 * segundo nem para quem fica entrando de novo e de novo.
 *
 * Regras: hora exata (milissegundos); nunca volta o corte para trás (vale o maior); não cria documento (pessoa
 * inexistente não tem sessão a encerrar); espera no máximo 2 s pela trava do documento; novas tentativas se o banco
 * falhar (a gravação é idempotente).
 * Devolve o corte em vigor (ms). A sessão nova da entrada nunca é emitida com ele: se o corte em vigor for posterior ao
 * início da entrada, a sessão nasceria encerrada e a rota de entrada recusa (409).
 */
import { COLLECTIONS } from "@/domain/types";
import { isPartnerUserId } from "@/domain/partners/types";
import { docdb } from "@/server/docdb";
import { col, txGetOwn } from "@/server/db";

const ATTEMPTS = 3;
const LOCK_TIMEOUT_MS = 2000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Onde mora a pessoa: `users` (equipe interna) ou `partner_users` (Portal do Contador, mesma regra de corte). */
export type SessionOwnerCollection = typeof COLLECTIONS.users | typeof COLLECTIONS.partnerUsers;

/** Coleção da pessoa pelo id: `pu_…` é do Portal do Contador (o authAdmin encerra sessões dos dois públicos). */
export function sessionOwnerOf(uid: string): SessionOwnerCollection {
  return isPartnerUserId(uid) ? COLLECTIONS.partnerUsers : COLLECTIONS.users;
}

export async function revokeSessionsBefore(uid: string, cutoffMs: number, collection: SessionOwnerCollection = sessionOwnerOf(uid)): Promise<number> {
  const ref = col(collection).doc(uid);
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await docdb.runTransaction(async (tx) => {
        await tx.lockTimeout(LOCK_TIMEOUT_MS);
        const snap = await txGetOwn(tx, ref);
        if (!snap) return cutoffMs;
        const current = Date.parse(String(snap.get("sessionsRevokedAt") ?? "")) || 0;
        if (current >= cutoffMs) return current;
        tx.update(ref, { sessionsRevokedAt: new Date(cutoffMs).toISOString() });
        return cutoffMs;
      });
    } catch (error) {
      if (attempt >= ATTEMPTS) throw error;
      console.warn(`[auth] falha ao encerrar as sessões (tentativa ${attempt}); tentando de novo: ${(error as Error)?.message ?? String(error)}`);
      await sleep(150 * attempt);
    }
  }
}
