/**
 * Gravação da edição de usuário (src/server/admin/user-store.ts) no banco (npm run test:db): relê o documento com
 * trava e recusa se papel ou situação mudaram desde a leitura em que as chaves foram conferidas — uma edição comum
 * lida antes não desfaz a troca de papel nem a desativação feita no meio tempo. O que a tela não edita
 * (sessionsRevokedAt) vem do documento atual; campo `undefined` no patch é removido.
 */
import { afterAll, describe, expect, it } from "vitest";
import { col, create, getById, remove, txGetOwn, update } from "@/server/db";
import { docdb } from "@/server/docdb";
import { COLLECTIONS, type User } from "@/domain/types";
import { USER_CHANGED_MESSAGE, replaceUserChecked } from "@/server/admin/user-store";

const RUN = `usrstore${Date.now().toString(36)}`;
const ids: string[] = [];

async function seedUser(suffix: string, extra: Partial<User> = {}): Promise<User> {
  const id = `${RUN}_${suffix}`;
  ids.push(id);
  await create<User>(COLLECTIONS.users, { name: "Pessoa Teste", email: `${id}@teste.local`, role: "vendas", departmentId: "vendas", active: true, managerId: `${RUN}_gestor`, ...extra } as Parameters<typeof create<User>>[1], id);
  return (await getById<User>(COLLECTIONS.users, id))!;
}

const errorOf = async (promise: Promise<unknown>) => promise.then(() => null, (e: unknown) => (e instanceof Error ? e.message : String(e)));

afterAll(async () => {
  for (const id of ids) await remove(COLLECTIONS.users, id);
});

describe("edição de usuário sem desfazer o que mudou no meio tempo", () => {
  it("papel trocado depois da leitura: recusa e mantém o papel novo", async () => {
    const read = await seedUser("papel");
    await update<User>(COLLECTIONS.users, read.id, { role: "admin" });
    expect(await errorOf(replaceUserChecked(read, { name: "Outro Nome" }))).toBe(USER_CHANGED_MESSAGE);
    const after = await getById<User>(COLLECTIONS.users, read.id);
    expect(after?.role).toBe("admin");
    expect(after?.name).toBe("Pessoa Teste");
  });

  it("conta desativada depois da leitura: recusa e continua desativada", async () => {
    const read = await seedUser("situacao");
    await update<User>(COLLECTIONS.users, read.id, { active: false });
    expect(await errorOf(replaceUserChecked(read, { name: "Outro Nome", active: true }))).toBe(USER_CHANGED_MESSAGE);
    expect((await getById<User>(COLLECTIONS.users, read.id))?.active).toBe(false);
  });

  it("sem mudança no meio tempo: grava; mantém o que a tela não edita e remove o campo limpo", async () => {
    const read = await seedUser("ok");
    const revokedAt = new Date().toISOString();
    await update<User>(COLLECTIONS.users, read.id, { sessionsRevokedAt: revokedAt });
    await replaceUserChecked(read, { name: "Nome Novo", managerId: undefined });
    const after = await getById<User>(COLLECTIONS.users, read.id);
    expect(after?.name).toBe("Nome Novo");
    expect(after?.sessionsRevokedAt).toBe(revokedAt); // da leitura antiga não viria
    expect(after?.managerId).toBeUndefined();
    expect(after?.role).toBe("vendas");
    expect(after?.organizationId).toBe(read.organizationId);
  });

  it("trava de verdade: com outra transação segurando o usuário, espera, vê a mudança e recusa", async () => {
    const read = await seedUser("trava");
    const ref = col(COLLECTIONS.users).doc(read.id);
    let release!: () => void;
    const holding = new Promise<void>((resolve) => (release = resolve));
    let signalLocked!: () => void;
    const locked = new Promise<void>((resolve) => (signalLocked = resolve));
    // Outra pessoa: trava o usuário, demora, troca o papel e confirma.
    const other = docdb.runTransaction(async (tx) => {
      await txGetOwn(tx, ref);
      signalLocked();
      await holding;
      tx.update(ref, { role: "admin" });
    });
    await locked;
    // A edição começa com a outra ainda aberta (leitura antiga: papel "vendas").
    const attempt = errorOf(replaceUserChecked(read, { name: "Durante a trava" }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    release();
    await other;
    // Sem a trava de linha, a edição leria "vendas", passaria e regravaria o papel antigo por cima.
    expect(await attempt).toBe(USER_CHANGED_MESSAGE);
    const after = await getById<User>(COLLECTIONS.users, read.id);
    expect(after?.role).toBe("admin");
    expect(after?.name).toBe("Pessoa Teste");
  });

  it("documento sem a situação conta como desativado: a leitura antiga 'sem situação' não vira ativa por engano", async () => {
    const read = await seedUser("legado");
    // Leitura de um documento sem `active` × documento que, no meio tempo, foi ativado: situações diferentes.
    const legacyRead = { ...read, active: undefined } as unknown as User;
    expect(await errorOf(replaceUserChecked(legacyRead, { name: "X" }))).toBe(USER_CHANGED_MESSAGE);
  });
});
