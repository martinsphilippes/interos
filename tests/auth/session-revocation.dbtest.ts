/**
 * Corte das sessões no banco (src/server/auth/session-revocation.ts, npm run test:db): grava users.sessionsRevokedAt com
 * a hora exata, nunca volta o corte para trás, devolve o corte em vigor e não cria documento para quem não existe.
 */
import { afterAll, describe, expect, it } from "vitest";
import { create, getById, remove } from "@/server/db";
import { docdb } from "@/server/docdb";
import { COLLECTIONS, type User } from "@/domain/types";
import { revokeSessionsBefore } from "@/server/auth/session-revocation";

const RUN = `revoga${Date.now().toString(36)}`;
const ids: string[] = [];

async function seedUser(suffix: string, extra: Partial<User> = {}): Promise<string> {
  const id = `${RUN}_${suffix}`;
  ids.push(id);
  await create<User>(COLLECTIONS.users, { name: "Pessoa Teste", email: `${id}@teste.local`, role: "admin", departmentId: "diretoria", active: true, ...extra } as Parameters<typeof create<User>>[1], id);
  return id;
}

afterAll(async () => {
  for (const id of ids) await remove(COLLECTIONS.users, id);
});

describe("encerrar sessões a partir de um instante", () => {
  it("grava a hora exata (com milissegundos) e devolve o corte", async () => {
    const id = await seedUser("exata");
    const cutoff = Date.parse("2026-11-29T12:00:00.750Z");
    expect(await revokeSessionsBefore(id, cutoff)).toBe(cutoff);
    expect((await getById<User>(COLLECTIONS.users, id))?.sessionsRevokedAt).toBe("2026-11-29T12:00:00.750Z");
  });

  it("nunca volta para trás: um corte mais antigo mantém o gravado e devolve ele", async () => {
    const id = await seedUser("frente", { sessionsRevokedAt: "2026-11-29T12:00:00.999Z" });
    const earlier = Date.parse("2026-11-29T12:00:00.000Z");
    expect(await revokeSessionsBefore(id, earlier)).toBe(Date.parse("2026-11-29T12:00:00.999Z"));
    expect((await getById<User>(COLLECTIONS.users, id))?.sessionsRevokedAt).toBe("2026-11-29T12:00:00.999Z");
  });

  it("pessoa inexistente: nada é criado", async () => {
    const ghost = `${RUN}_inexistente`;
    await revokeSessionsBefore(ghost, Date.now());
    const rows = (await docdb.sql()`select count(*)::int as n from interos.users where id = ${ghost}`) as unknown as { n: number }[];
    expect(rows[0].n).toBe(0);
  });
});
