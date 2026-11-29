import "server-only";
/**
 * Encerrar as sessões do INTEROS de uma pessoa a partir de um instante: grava `users.sessionsRevokedAt`, e
 * getCurrentUser recusa todo cookie emitido antes dele (src/server/auth/session.ts).
 *
 * Usado na entrada por link de e-mail ("Esqueci minha senha", "Ativar minha conta"): quem troca a senha pelo e-mail
 * encerra as sessões abertas antes — inclusive a de quem sabia a senha antiga. Regras:
 * - hora exata (milissegundos): um cookie emitido um instante antes, no mesmo segundo, também cai;
 * - nunca volta o corte para trás (vale o maior entre o gravado e o novo);
 * - não cria documento: pessoa inexistente não tem sessão a encerrar;
 * - novas tentativas se o banco falhar (a gravação é idempotente).
 * Devolve o corte em vigor (ms), para a sessão nova ser emitida a partir dele e continuar valendo.
 */
import { COLLECTIONS } from "@/domain/types";
import { docdb } from "@/server/docdb";
import { col, txGetOwn } from "@/server/db";

const ATTEMPTS = 3;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function revokeSessionsBefore(uid: string, cutoffMs: number): Promise<number> {
  const ref = col(COLLECTIONS.users).doc(uid);
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await docdb.runTransaction(async (tx) => {
        const snap = await txGetOwn(tx, ref);
        if (!snap) return cutoffMs;
        const current = Date.parse(String(snap.get("sessionsRevokedAt") ?? "")) || 0;
        if (current >= cutoffMs) return current;
        tx.update(ref, { sessionsRevokedAt: new Date(cutoffMs).toISOString() });
        return cutoffMs;
      });
    } catch (error) {
      if (attempt >= ATTEMPTS) throw error;
      console.warn(`[auth] falha ao encerrar as sessões (tentativa ${attempt}); tentando de novo`);
      await sleep(150 * attempt);
    }
  }
}
