/**
 * docdb (Postgres) reproduz a semântica do Firestore Admin usada pelo INTEROS. Exige DATABASE_URL com as migrations
 * aplicadas (scripts/db-local.sh) e DATABASE_ADMIN_URL (superusuário) para inspecionar auth.users, que o papel do
 * servidor não lê. As coleções usadas aqui são reais; os ids têm prefixo próprio e são apagados.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { closeDocdb, docdb, FieldValue } from "@/server/docdb";
import { create, createIfAbsent, getById, getManyByIds, isAlreadyExists, list, listLatest, nextNumber, ORG_ID, sumField, txList, txSumField, update, updateMany } from "@/server/db";
import { authAdmin } from "@/server/auth/auth-admin";
import type { BaseEntity } from "@/domain/types";

/** Documento de teste na coleção comments (campos livres). */
type Doc = BaseEntity & { parentId?: string; body?: string; authorId?: string; n?: number; tags?: string[]; flag?: boolean };

const RUN = `t${Date.now().toString(36)}`;
const C = "comments"; // coleção qualquer do domínio
const id = (s: string) => `${RUN}_${s}`;

let admin: postgres.Sql;

beforeAll(async () => {
  if (!process.env.DATABASE_URL || !process.env.DATABASE_ADMIN_URL) throw new Error("Defina DATABASE_URL e DATABASE_ADMIN_URL (veja scripts/db-local.sh)");
  admin = postgres(process.env.DATABASE_ADMIN_URL, { onnotice: () => undefined });
});

afterAll(async () => {
  await docdb.sql()`delete from interos.comments where id like ${RUN + "%"}`;
  await docdb.sql()`delete from interos.counters where data->>'prefix' like ${"T" + RUN.slice(-4).toUpperCase() + "%"}`;
  await docdb.sql()`delete from interos.users where id like ${RUN + "%"}`;
  await closeDocdb();
  await admin?.end();
});

describe("escritas", () => {
  it("set substitui; set merge mescla mapas aninhados; update usa caminhos 'a.b' e substitui o campo", async () => {
    const ref = docdb.collection(C).doc(id("w1"));
    await ref.set({ a: { x: 1, y: 2 }, keep: true, gone: "x" });
    await ref.set({ a: { y: 3, z: 4 }, other: "o" }, { merge: true });
    expect((await ref.get()).data()).toEqual({ a: { x: 1, y: 3, z: 4 }, keep: true, gone: "x", other: "o" });

    await ref.update({ "a.x": 10, "deep.new.path": "ok", gone: FieldValue.delete() });
    expect((await ref.get()).data()).toEqual({ a: { x: 10, y: 3, z: 4 }, keep: true, other: "o", deep: { new: { path: "ok" } } });

    // update com mapa (sem ponto) substitui o mapa inteiro.
    await ref.update({ a: { only: 1 } });
    expect((await ref.get()).get("a")).toEqual({ only: 1 });
    expect((await ref.get()).get("deep.new.path")).toBe("ok");

    await ref.set({ fresh: 1 });
    expect((await ref.get()).data()).toEqual({ fresh: 1 });
  });

  it("FieldValue.increment soma atomicamente e cria o campo ausente", async () => {
    const ref = docdb.collection(C).doc(id("inc"));
    await ref.set({ views: 1 });
    await Promise.all(Array.from({ length: 20 }, () => ref.update({ views: FieldValue.increment(1), "stats.n": FieldValue.increment(2) })));
    const snap = await ref.get();
    expect(snap.get("views")).toBe(21);
    expect(snap.get("stats.n")).toBe(40);
  });

  it("undefined some (ignoreUndefinedProperties) e arrays/objetos aninhados são preservados", async () => {
    const ref = docdb.collection(C).doc(id("undef"));
    await ref.set({ a: undefined, b: [1, { c: "d" }], e: { f: undefined, g: null } });
    expect((await ref.get()).data()).toEqual({ b: [1, { c: "d" }], e: { g: null } });
  });

  it("update de documento inexistente falha com code 5; create de existente falha com code 6", async () => {
    const missing = docdb.collection(C).doc(id("missing"));
    await expect(missing.update({ a: 1 })).rejects.toMatchObject({ code: 5 });
    const ref = docdb.collection(C).doc(id("dup"));
    await ref.create({ v: 1 });
    const error = await ref.create({ v: 2 }).catch((e: unknown) => e);
    expect(isAlreadyExists(error)).toBe(true);
    expect((await ref.get()).get("v")).toBe(1);
  });

  it("delete remove; get de inexistente tem exists false", async () => {
    const ref = docdb.collection(C).doc(id("del"));
    await ref.set({ a: 1 });
    await ref.delete();
    const snap = await ref.get();
    expect(snap.exists).toBe(false);
    expect(snap.data()).toBeUndefined();
  });

  it("batch aplica tudo numa transação", async () => {
    const batch = docdb.batch();
    batch.set(docdb.collection(C).doc(id("b1")), { n: 1 });
    batch.set(docdb.collection(C).doc(id("b2")), { n: 2 });
    batch.update(docdb.collection(C).doc(id("b1")), { n: 3 });
    await batch.commit();
    const [b1, b2, b3] = await docdb.getAll(docdb.collection(C).doc(id("b1")), docdb.collection(C).doc(id("b2")), docdb.collection(C).doc(id("b3")));
    expect([b1.get("n"), b2.get("n"), b3.exists]).toEqual([3, 2, false]);
  });

  it("batch agrupa sets/deletes consecutivos sem mudar o resultado (último set do mesmo id vence, ordem preservada)", async () => {
    const col = docdb.collection(C);
    const batch = docdb.batch();
    for (let i = 0; i < 300; i++) batch.set(col.doc(id(`g${i}`)), { i });
    batch.set(col.doc(id("g0")), { i: "último" });
    batch.update(col.doc(id("g1")), { extra: true });
    batch.delete(col.doc(id("g2")));
    batch.delete(col.doc(id("g3")));
    batch.set(col.doc(id("g3")), { i: "recriado" });
    await batch.commit();
    const [g0, g1, g2, g3, g299] = await docdb.getAll(...["g0", "g1", "g2", "g3", "g299"].map((k) => col.doc(id(k))));
    expect(g0.data()).toEqual({ i: "último" });
    expect(g1.data()).toEqual({ i: 1, extra: true });
    expect(g2.exists).toBe(false);
    expect(g3.data()).toEqual({ i: "recriado" });
    expect(g299.get("i")).toBe(299);
  });

  it("batch com erro não grava nada", async () => {
    const batch = docdb.batch();
    batch.set(docdb.collection(C).doc(id("rb1")), { n: 1 });
    batch.update(docdb.collection(C).doc(id("rb-missing")), { n: 2 });
    await expect(batch.commit()).rejects.toMatchObject({ code: 5 });
    expect((await docdb.collection(C).doc(id("rb1")).get()).exists).toBe(false);
  });
});

describe("db.ts sobre o docdb", () => {
  it("create/getById/update/list com organização, igualdade, in (> 30 valores), array-contains e orderBy", async () => {
    const base = { parentId: id("p"), body: "x", authorId: "u" };
    for (let i = 0; i < 35; i++) {
      await create<Doc>(C, { ...base, n: i, tags: i % 2 === 0 ? ["par"] : ["impar"], flag: i < 5 }, id(`l${String(i).padStart(2, "0")}`));
    }
    // Documento de outra organização com o mesmo parentId: nunca aparece.
    await docdb.collection(C).doc(id("other-org")).set({ ...base, organizationId: "outra", n: 99 });

    const all = await list<Doc>(C, { where: [["parentId", "==", id("p")]] });
    expect(all).toHaveLength(35);
    expect(await getById(C, id("other-org"))).toBeNull();

    const ids = Array.from({ length: 33 }, (_, i) => id(`l${String(i).padStart(2, "0")}`));
    const byIn = await list(C, { where: [["parentId", "==", id("p")], ["n", "in", Array.from({ length: 33 }, (_, i) => i)]] });
    expect(byIn).toHaveLength(33);
    expect((await getManyByIds(C, [...ids, id("other-org"), id("nope")])).size).toBe(33);

    expect(await list(C, { where: [["parentId", "==", id("p")], ["tags", "array-contains", "par"]] })).toHaveLength(18);
    expect(await list(C, { where: [["parentId", "==", id("p")], ["tags", "array-contains-any", ["par", "impar"]]] })).toHaveLength(35);
    expect(await list(C, { where: [["parentId", "==", id("p")], ["flag", "==", true]] })).toHaveLength(5);
    expect(await list(C, { where: [["parentId", "==", id("p")], ["n", "!=", 0]] })).toHaveLength(34);
    // "==" em campo array não casa com o elemento (igualdade exata, como no Firestore).
    expect(await list(C, { where: [["parentId", "==", id("p")], ["tags", "==", "par"]] })).toHaveLength(0);
    expect(await list(C, { where: [["parentId", "==", id("p")], ["tags", "==", ["par"]]] })).toHaveLength(18);

    const top = await list<Doc>(C, { where: [["parentId", "==", id("p")]], orderBy: ["n", "desc"], limit: 3 });
    expect(top.map((d) => d.n)).toEqual([34, 33, 32]);

    await update<Doc>(C, id("l00"), { body: "y" });
    const l00 = await getById<Doc>(C, id("l00"));
    expect(l00?.body).toBe("y");
    expect(l00?.organizationId).toBe(ORG_ID);
    expect(l00!.updatedAt >= l00!.createdAt).toBe(true);
  });

  it("orderBy e desigualdade ignoram documentos sem o campo", async () => {
    const col = docdb.collection(C);
    await col.doc(id("o1")).set({ grp: id("o"), rank: 2 });
    await col.doc(id("o2")).set({ grp: id("o"), rank: 1 });
    await col.doc(id("o3")).set({ grp: id("o") });
    const ordered = await col.where("grp", "==", id("o")).orderBy("rank").get();
    expect(ordered.docs.map((d) => d.id)).toEqual([id("o2"), id("o1")]);
    const gt = await col.where("grp", "==", id("o")).where("rank", ">", 1).get();
    expect(gt.docs.map((d) => d.id)).toEqual([id("o1")]);
  });

  it("select traz só os campos pedidos, com filtro, ordem e limite por campos que não voltam", async () => {
    const parentId = id("sel");
    await create<Doc>(C, { parentId, body: "b", n: 2, tags: ["x"] }, id("sel1"));
    await create<Doc>(C, { parentId, body: "a", n: 1 }, id("sel2"));
    await docdb.collection(C).doc(id("sel3")).set({ parentId, organizationId: ORG_ID, n: 3, body: null, deep: { a: 1, b: null } });
    const query = docdb.collection(C).where("parentId", "==", parentId).orderBy("n", "desc");
    expect((await query.select("body", "tags").get()).docs.map((d) => [d.id, d.data()])).toEqual([
      [id("sel3"), { body: null }],
      [id("sel1"), { body: "b", tags: ["x"] }],
      [id("sel2"), { body: "a" }],
    ]);
    expect((await docdb.collection(C).select("deep.b").where("parentId", "==", parentId).orderBy("n", "desc").limit(1).get()).docs[0].data()).toEqual({ deep: { a: 1, b: null } });
  });

  it("listLatest traz só os mais recentes de cada valor, na ordem pedida; outra organização e valor sem documento ficam fora", async () => {
    const parents = [id("lb"), id("la"), `${id("lc")}'"\\{}`];
    for (const [i, parentId] of parents.entries()) for (const n of [2, 3, 1]) await create<Doc>(C, { parentId, body: "x", n }, id(`lt${i}${n}`));
    await docdb.collection(C).doc(id("lt-outra")).set({ parentId: parents[0], organizationId: "outra", n: 99 });
    await docdb.collection(C).doc(id("lt-sem")).set({ parentId: parents[0], organizationId: ORG_ID });
    const latest = await listLatest<Doc>(C, "parentId", [...parents, parents[1], id("ninguem")], "n", 2);
    expect([...latest].map(([value, docs]) => [value, docs.map((d) => d.n)])).toEqual(parents.map((p) => [p, [3, 2]]));
    // Sem o campo da ordem: por último.
    expect((await listLatest<Doc>(C, "parentId", [parents[0]], "n", 9)).get(parents[0])?.map((d) => d.n)).toEqual([3, 2, 1, undefined]);
    expect((await listLatest<Doc>(C, "parentId", parents, "n")).get(parents[2])).toMatchObject([{ id: id("lt23"), n: 3 }]);
    expect((await listLatest<Doc>(C, "parentId", [], "n")).size).toBe(0);
    expect((await docdb.collection(C).where("n", "<", 3).latestBy("parentId", parents, "n", 1)).docs.map((d) => d.get("n"))).toEqual([2, 2, 2]);
    // O filtro vale antes da escolha: o mais recente entre os que atendem.
    expect((await listLatest<Doc>(C, "parentId", [parents[0]], "n", 1, [["n", "!=", 3]])).get(parents[0])?.map((d) => d.n)).toEqual([2]);
  });

  it("updateMany altera num comando só os documentos pedidos que atendem ao filtro e devolve quais mudaram", async () => {
    const parent = id("many");
    const add = (key: string, data: object) => create<Doc>(C, { parentId: parent, ...data } as Omit<Doc, "id" | "organizationId" | "createdAt" | "updatedAt">, id(key));
    const [a, b, c, other] = await Promise.all([add("m1", { body: "aberta", meta: { x: 1, y: 2 } }), add("m2", { body: "aberta" }), add("m3", { body: "paga" }), add("m4", { body: "aberta" })]);
    await docdb.sql()`update interos.comments set data = jsonb_set(data, '{organizationId}', '"outra"') where id = ${other.id}`;
    const changed = await updateMany(C as never, [a.id, b.id, c.id, other.id, id("nenhum"), a.id], [["body", "==", "aberta"]], { body: "vencida", "meta.x": 10, extra: undefined });
    expect(changed.sort()).toEqual([a.id, b.id]);
    expect(await getById<Doc>(C, a.id)).toMatchObject({ body: "vencida", meta: { x: 10, y: 2 }, updatedAt: a.updatedAt });
    expect(await getById<Doc>(C, b.id)).toMatchObject({ body: "vencida", meta: { x: 10 } });
    expect(await getById<Doc>(C, c.id)).toMatchObject({ body: "paga" });
    expect((await docdb.collection(C).doc(other.id).get()).get("body")).toBe("aberta");
    // De novo: nenhum atende mais ao filtro.
    expect(await updateMany(C as never, [a.id, b.id], [["body", "==", "aberta"]], { body: "vencida" })).toEqual([]);
    expect(await updateMany(C as never, [], [], { body: "x" })).toEqual([]);
  });

  it("updateMany sob concorrência: cada documento muda uma vez só, mesmo com os ids em ordens diferentes", async () => {
    const ids = Array.from({ length: 40 }, (_, i) => id(`race${String(i).padStart(2, "0")}`));
    await Promise.all(ids.map((docId) => create<Doc>(C, { parentId: id("race"), body: "aberta", n: 0 } as Omit<Doc, "id" | "organizationId" | "createdAt" | "updatedAt">, docId)));
    const runs = await Promise.all(Array.from({ length: 5 }, (_, i) => updateMany(C as never, i % 2 ? [...ids].reverse() : ids, [["body", "==", "aberta"]], { body: "vencida", n: FieldValue.increment(1) })));
    expect(runs.flat().sort()).toEqual(ids);
    expect((await list<Doc>(C, { where: [["parentId", "==", id("race")]] })).map((d) => d.n)).toEqual(ids.map(() => 1));
  });

  it("updateMany espera a transação que segura o documento e confere o filtro de novo: a que mudou antes fica de fora", async () => {
    const doc = await create<Doc>(C, { parentId: id("wait"), body: "aberta" } as Omit<Doc, "id" | "organizationId" | "createdAt" | "updatedAt">, id("wait"));
    const ref = docdb.collection(C).doc(doc.id);
    let pending: Promise<string[]> | undefined;
    await docdb.runTransaction(async (tx) => {
      await tx.get(ref);
      pending = updateMany(C as never, [doc.id], [["body", "==", "aberta"]], { body: "vencida" });
      await new Promise((resolve) => setTimeout(resolve, 100));
      tx.update(ref, { body: "paga" });
    });
    expect(await pending).toEqual([]);
    expect(await getById<Doc>(C, doc.id)).toMatchObject({ body: "paga" });
  });

  it("createIfAbsent é atômico sob concorrência: um cria, os outros recebem o documento gravado", async () => {
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => createIfAbsent<Doc>(C, id("once"), { parentId: "x", body: `v${i}`, authorId: "u" })));
    expect(results.filter((r) => r.created)).toHaveLength(1);
    const winner = results.find((r) => r.created)!.doc;
    for (const r of results) expect(r.doc.body).toBe(winner.body);
  });
});

describe("soma no banco (Query.sum / sumField)", () => {
  it("soma o campo numérico dos documentos filtrados, sem trazê-los; ausente não conta; filtro vazio dá 0", async () => {
    const parent = id("sum");
    await create<Doc>(C, { parentId: parent, n: 10, flag: true } as Omit<Doc, "id" | "organizationId" | "createdAt" | "updatedAt">, id("s1"));
    await create<Doc>(C, { parentId: parent, n: 2.5, flag: false } as Omit<Doc, "id" | "organizationId" | "createdAt" | "updatedAt">, id("s2"));
    await create<Doc>(C, { parentId: parent, flag: true } as Omit<Doc, "id" | "organizationId" | "createdAt" | "updatedAt">, id("s3"));
    expect(await docdb.collection(C).where("parentId", "==", parent).sum("n")).toBe(12.5);
    expect(await sumField(C as never, "n", [["parentId", "==", parent], ["flag", "==", true]])).toBe(10);
    expect(await sumField(C as never, "n", [["parentId", "in", []]])).toBe(0);
    expect(await sumField(C as never, "n", [["parentId", "==", `${parent}_nenhum`]])).toBe(0);
  });
  it("soma por grupo: uma por combinação, com os sem campo à parte e os centavos exatos", async () => {
    const parent = id("sumby");
    const add = (data: object, key: string) => create<Doc>(C, { parentId: parent, ...data } as Omit<Doc, "id" | "organizationId" | "createdAt" | "updatedAt">, id(key));
    await add({ n: 0.1, kind: "a", month: "2026-12" }, "g1");
    await add({ n: 0.2, kind: "a", month: "2026-12" }, "g2");
    await add({ n: 5, kind: "a", month: "2027-01" }, "g3");
    await add({ n: 7, month: "2026-12" }, "g4");
    const query = docdb.collection(C).where("parentId", "==", parent);
    const groups = (await query.sumBy("n", ["kind", "month"])).sort((a, b) => a.total - b.total);
    expect(groups).toEqual([{ kind: "a", month: "2026-12", total: 0.3, count: 2 }, { kind: "a", month: "2027-01", total: 5, count: 1 }, { kind: null, month: "2026-12", total: 7, count: 1 }]);
    expect(await query.where("kind", "==", "nenhum").sumBy("n", ["kind"])).toEqual([]);
  });
});

describe("transações", () => {
  it("nextNumber sob concorrência nunca repete número (inclusive na criação do contador)", async () => {
    const prefix = `T${RUN.slice(-4).toUpperCase()}`;
    const numbers = await Promise.all(Array.from({ length: 25 }, () => nextNumber(prefix, { year: "2026" })));
    expect(new Set(numbers).size).toBe(25);
    expect([...numbers].sort().at(-1)).toBe(`${prefix}-2026-0025`);
  });

  it("read-modify-write concorrente não perde atualização", async () => {
    const ref = docdb.collection(C).doc(id("rmw"));
    await ref.set({ list: [] as number[] });
    await Promise.all(
      Array.from({ length: 15 }, (_, i) =>
        docdb.runTransaction(async (tx) => {
          const snap = await tx.get(ref);
          tx.update(ref, { list: [...((snap.get("list") as number[]) ?? []), i] });
        }),
      ),
    );
    expect(((await ref.get()).get("list") as number[]).sort((a, b) => a - b)).toEqual(Array.from({ length: 15 }, (_, i) => i));
  });

  it("erro dentro da transação desfaz as escritas; ler depois de escrever é recusado", async () => {
    const ref = docdb.collection(C).doc(id("rollback"));
    await ref.set({ v: 1 });
    await expect(
      docdb.runTransaction(async (tx) => {
        await tx.get(ref);
        tx.update(ref, { v: 2 });
        throw new Error("falha de negócio");
      }),
    ).rejects.toThrow("falha de negócio");
    expect((await ref.get()).get("v")).toBe(1);

    await expect(
      docdb.runTransaction(async (tx) => {
        tx.set(ref, { v: 3 });
        await tx.get(ref);
      }),
    ).rejects.toThrow(/leituras/);
  });

  it("tx.getUnlocked e tx.sum leem na conexão da transação sem travar; txList/txSumField filtram a organização", async () => {
    const parent = id("txread");
    await create<Doc>(C, { parentId: parent, n: 4 } as Omit<Doc, "id" | "organizationId" | "createdAt" | "updatedAt">, id("tr1"));
    await create<Doc>(C, { parentId: parent, n: 6 } as Omit<Doc, "id" | "organizationId" | "createdAt" | "updatedAt">, id("tr2"));
    // Documento de outra organização com o mesmo parentId: fora de txList/txSumField.
    await docdb.collection(C).doc(id("tr3")).set({ parentId: parent, n: 100, organizationId: "outra-org" });
    const out = await docdb.runTransaction(async (tx) => {
      const rows = await txList<Doc>(tx, C as never, [["parentId", "==", parent]]);
      const total = await txSumField(tx, C as never, "n", [["parentId", "==", parent]]);
      const raw = await tx.getUnlocked(docdb.collection(C).where("parentId", "==", parent));
      const rawTotal = await tx.sum(docdb.collection(C).where("parentId", "==", parent), "n");
      // Sem trava: outra transação altera o documento lido enquanto esta ainda está aberta.
      await docdb.runTransaction(async (other) => {
        const ref = docdb.collection(C).doc(id("tr1"));
        await other.get(ref);
        other.update(ref, { n: 5 });
      });
      return { rows: rows.length, total, raw: raw.size, rawTotal };
    });
    expect(out).toEqual({ rows: 2, total: 10, raw: 3, rawTotal: 110 });
    expect((await getById<Doc>(C as never, id("tr1")))?.n).toBe(5);
  });

  it("tx.lockTimeout: esperar demais por uma trava vira erro (lock_not_available) em vez de esperar sem limite", async () => {
    const ref = docdb.collection(C).doc(id("lockwait"));
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const holder = docdb.runTransaction(async (tx) => {
      await tx.get(ref);
      locked();
      await held;
    });
    await isLocked;
    const started = Date.now();
    await expect(
      docdb.runTransaction(async (tx) => {
        await tx.lockTimeout(200);
        await tx.get(ref);
      }),
    ).rejects.toMatchObject({ code: "55P03" });
    expect(Date.now() - started).toBeLessThan(5_000);
    release();
    await holder;
  });

  it("tx.getAll devolve na ordem pedida, com inexistentes", async () => {
    const a = docdb.collection(C).doc(id("ga"));
    const b = docdb.collection("users").doc(id("gb"));
    await a.set({ k: "a" });
    await b.set({ k: "b" });
    const snaps = await docdb.runTransaction((tx) => tx.getAll(b, docdb.collection(C).doc(id("gz")), a));
    expect(snaps.map((s) => (s.exists ? s.get("k") : null))).toEqual(["b", null, "a"]);
  });
});

describe("authAdmin (funções SQL sobre auth.users)", () => {
  it("cria, atualiza, revoga e exclui login pelo interos_uid, com os códigos de erro do Firebase", async () => {
    const uid = id("login");
    const email = `${uid}@teste.interos`;
    await docdb.collection("users").doc(uid).set({ organizationId: ORG_ID, name: "Teste", email, active: true });
    await authAdmin.createUser({ uid, email, password: "senha-forte-1", displayName: "Teste" });
    await expect(authAdmin.createUser({ email: email.toUpperCase(), password: "outra-senha" })).rejects.toMatchObject({ code: "auth/email-already-exists" });
    await expect(authAdmin.updateUser(uid, { password: "123" })).rejects.toMatchObject({ code: "auth/invalid-password" });

    await authAdmin.updateUser(uid, { disabled: true, displayName: "Teste 2" });
    const [row] = await admin<{ banned: boolean; name: string; meta: string }[]>`
      select banned_until > now() as banned, raw_user_meta_data->>'name' as name, raw_app_meta_data->>'interos_uid' as meta
      from auth.users where lower(email) = ${email}`;
    expect(row).toEqual({ banned: true, name: "Teste 2", meta: uid });
    // Desativar encerra as sessões do INTEROS (cookies anteriores são recusados).
    expect((await docdb.collection("users").doc(uid).get()).get("sessionsRevokedAt")).toEqual(expect.any(String));

    const [pw] = await admin<{ ok: boolean }[]>`select encrypted_password = extensions.crypt('senha-forte-1', encrypted_password) as ok from auth.users where lower(email) = ${email}`;
    expect(pw.ok).toBe(true);
    // O papel do servidor não lê o schema auth diretamente: só pelas funções restritas.
    await expect(docdb.sql()`select count(*) from auth.users`).rejects.toThrow(/permission denied/);

    expect((await authAdmin.listUsers()).some((u) => u.uid === uid && u.email === email)).toBe(true);
    await authAdmin.deleteUser(uid);
    await expect(authAdmin.deleteUser(uid)).rejects.toMatchObject({ code: "auth/user-not-found" });
    // Sem login no Auth: encerrar as sessões ainda grava o corte do INTEROS (depois da tentativa no Auth) e o erro sobe.
    await docdb.collection("users").doc(uid).update({ sessionsRevokedAt: "2020-01-01T00:00:00.000Z" });
    const before = Date.now();
    await expect(authAdmin.revokeRefreshTokens(uid)).rejects.toMatchObject({ code: "auth/user-not-found" });
    expect(Date.parse(String((await docdb.collection("users").doc(uid).get()).get("sessionsRevokedAt")))).toBeGreaterThanOrEqual(before);
  });
});
