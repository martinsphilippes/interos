import "server-only";
/**
 * Gravação da edição de um usuário (Administração › Usuários) sem desfazer o que outra pessoa mudou no meio tempo.
 *
 * A edição lê o usuário, confere as chaves exigidas pelo que mudou (papel → alterar-papel; situação → ativar) e só
 * depois grava o documento inteiro. Entre a leitura e a gravação, outra pessoa pode ter trocado o papel ou desativado
 * a conta. Gravar a leitura antiga desfaria essa troca sem as chaves de papel e de ativar — e uma sessão de acesso
 * rápido (que mantém a chave de editar, mas não as de papel e situação: src/server/auth/session-lock.ts) poderia
 * repetir edições "sem mudança" para reverter uma desativação.
 *
 * Aqui a gravação relê o documento com trava (FOR UPDATE), recusa se papel ou situação mudaram desde a leitura em que
 * as chaves foram conferidas, e mantém do documento atual o que a tela não edita (ex.: sessionsRevokedAt, presença,
 * central).
 */
import { COLLECTIONS, type User } from "@/domain/types";
import { BusinessError } from "@/server/auth/error-classes";
import { docdb } from "@/server/docdb";
import { col, nowIso, stripUndefined, txGetOwn } from "@/server/db";

/** "Ativo" como a sessão entende: só `active === true` entra (documento sem o campo conta como desativado). */
export const isActiveUser = (user: Pick<User, "active">): boolean => user.active === true;

export const USER_CHANGED_MESSAGE = "Este usuário foi alterado por outra pessoa enquanto você editava (papel ou situação). Recarregue e tente de novo.";

/**
 * Grava `patch` sobre o documento ATUAL do usuário, desde que papel e situação ainda sejam os de `read` (a leitura em
 * que as chaves foram conferidas). Campos do patch com `undefined` são removidos (ex.: limpar o gestor).
 */
export async function replaceUserChecked(read: Pick<User, "id" | "role" | "active">, patch: Partial<Omit<User, "id">>): Promise<void> {
  const ref = col(COLLECTIONS.users).doc(read.id);
  await docdb.runTransaction(async (tx) => {
    const snap = await txGetOwn(tx, ref);
    if (!snap) throw new BusinessError("Usuário não encontrado.");
    const fresh = snap.data() as Omit<User, "id">;
    if (fresh.role !== read.role || isActiveUser(fresh) !== isActiveUser(read)) throw new BusinessError(USER_CHANGED_MESSAGE);
    tx.set(ref, stripUndefined({ ...fresh, ...patch, updatedAt: nowIso() }));
  });
}
