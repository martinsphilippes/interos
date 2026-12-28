/**
 * Financeiro do escritório no banco (seção 8.6): geração sem duplicar nem sobrescrever o que alguém fez (mesmo ao mesmo
 * tempo), baixa parcial, "este e os próximos", honorários, saldo, chave Pix, cobrança por link, o aviso do cliente, o
 * aviso do dia só para quem cuida do financeiro e o isolamento entre escritórios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { create, getById, list, update } from "@/server/db";
import { closeDocdb, docdb } from "@/server/docdb";
import { COLLECTIONS, type DomainEvent } from "@/domain/types";
import { officeClientId, type OfficeClient } from "@/domain/partners/office-clients";
import type { ChargeLink } from "@/domain/partners/office-charges";
import { feeRuleId } from "@/domain/partners/office-fees";
import type { FinanceEntry, FinanceRule, FinanceSettings, NewEntryInput } from "@/domain/partners/office-finance";
import { membershipId, type PartnerMembership, type PartnerNotice, type PartnerOffice } from "@/domain/partners/types";
import { resolvePartnerPermissions } from "@/server/auth/permissions";
import { setOfficeClientStatus } from "@/server/partners/office-clients";
import { changeEntries, changeFollowing, createEntries, saveFees, saveFinancePreferences, savePix, setBalance, sweepOfficeFinance, syncOfficeFinance } from "@/server/partners/finance";
import { chargeClient, openCharge, sweepChargeLinks, tellPayment } from "@/server/partners/finance-charges";
import { changePartnerMemberRole, setPartnerMemberExtra } from "@/server/partners/service";

const RUN = `fi${Date.now().toString(36)}`;
const [A, B, OFF] = ["a", "b", "off"].map((x) => `${RUN}_${x}`);
const [ANA, BRUNO, DANI, CARLA, EVA] = ["ana", "bruno", "dani", "carla", "eva"].map((x) => `pu_${RUN}_${x}`);
const ACTOR = { kind: "parceiro" as const, id: ANA, name: "Ana" };
const [CNPJ, CNPJ2, CPF] = ["11222333000181", "11444777000161", "52998224725"];
/** Segunda-feira, dia útil. A geração cobre até 31/01/2027. */
const NOW = new Date("2026-12-28T12:00:00Z");
const day = (key: string) => new Date(`${key}T12:00:00Z`);
const [PADARIA, OFICINA, MARIA] = [CNPJ, CNPJ2, CPF].map((d) => officeClientId(A, d));
const RENT: NewEntryInput = { kind: "pagar", description: "Aluguel", category: "aluguel", amount: 2500, dueDate: "2026-12-10", repeat: { frequency: "mensal" } };
const one = (over: Partial<NewEntryInput> = {}): NewEntryInput => ({ kind: "receber", description: "Abertura de empresa", category: "servicos", amount: 900, dueDate: "2027-01-05", ...over });

const entriesOf = async (officeId: string, where: [string, "==", unknown][] = []) => (await list<FinanceEntry>(COLLECTIONS.partnerFinanceEntries, { where: [["officeId", "==", officeId], ...where] })).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id));
const entry = async (id: string) => (await getById<FinanceEntry>(COLLECTIONS.partnerFinanceEntries, id))!;
const rulesOf = (officeId: string) => list<FinanceRule>(COLLECTIONS.partnerFinanceRules, { where: [["officeId", "==", officeId]] });
const settingsOf = async (officeId: string) => (await getById<FinanceSettings>(COLLECTIONS.partnerFinanceSettings, officeId))!;
const noticesOf = (officeId: string) => list<PartnerNotice>(COLLECTIONS.partnerNotices, { where: [["officeId", "==", officeId]] });
const fieldsOf = (e: FinanceEntry) => ({ description: e.description, category: e.category, amount: e.amount, dueDate: e.dueDate, clientId: e.clientId, method: e.method, document: e.document, note: e.note });
const tokenOf = (message: string) => /\/cobranca\/([\w-]+)/.exec(message)![1];

beforeAll(async () => {
  for (const [id, submodules] of [[A, ["meus-clientes", "financeiro-escritorio"]], [B, ["meus-clientes", "financeiro-escritorio"]], [OFF, ["meus-clientes"]]] as const) {
    await create<PartnerOffice>(COLLECTIONS.partnerOffices, { name: `Escritório ${id}`, document: "45678912000155", kind: "contabil", status: "ativo", submodules: [...submodules] }, id);
  }
  for (const [id, name] of [[ANA, "Ana Souza"], [BRUNO, "Bruno Dias"], [DANI, "Dani Reis"], [CARLA, "Carla Luz"], [EVA, "Eva Melo"]]) await create(COLLECTIONS.partnerUsers, { name, email: `${id}@x.test`, active: true } as never, id);
  const now = new Date().toISOString();
  for (const [office, person, role] of [[A, ANA, "responsavel"], [A, EVA, "responsavel"], [A, BRUNO, "operador"], [A, DANI, "operador"], [A, CARLA, "consulta"], [B, ANA, "responsavel"]]) {
    await create(COLLECTIONS.partnerMemberships, { officeId: office, partnerUserId: person, role, status: "ativo", invitedAt: now, invitedBy: "user_admin", invitedByKind: "interno" } as never, membershipId(office, person));
  }
  for (const [office, document, tradeName] of [[A, CNPJ, "Padaria Sol"], [A, CNPJ2, "Oficina Lua"], [A, CPF, "Maria Reis"], [B, CNPJ, "Padaria Sol"]]) {
    await create<OfficeClient>(COLLECTIONS.partnerOfficeClients, { officeId: office, document, tradeName, status: "ativo", source: "manual", phone: "11987654321", contactName: "José Lima" }, officeClientId(office, document));
  }
});
afterAll(async () => {
  const sql = docdb.sql();
  const like = `${RUN}%`;
  for (const table of ["partner_finance_entries", "partner_finance_rules", "partner_finance_settings", "partner_finance_links", "partner_notices", "partner_office_clients", "partner_memberships"]) await sql.unsafe(`delete from interos.${table} where data->>'officeId' like $1`, [like]);
  await sql`delete from interos.partner_users where id like ${`pu_${RUN}%`}`;
  await sql`delete from interos.events where data->'payload'->>'officeId' like ${like}`;
  await sql`delete from interos.partner_offices where id like ${like}`;
  await closeDocdb();
});

describe("lançamentos e repetição", () => {
  let rent = "";
  const slot = (key: string) => `${rent}__${key}`;

  it("a conta que se repete nasce com a de agora e a do mês que vem, e a primeira já pode ter baixa", async () => {
    expect(await createEntries(A, { ...RENT, note: "Contrato 77", paidOn: "2026-12-10" }, ACTOR, NOW)).toEqual({ created: 2 });
    const [dec, jan] = await entriesOf(A);
    rent = dec.ruleId!;
    expect(dec).toMatchObject({ id: slot("2026-12"), status: "pago", open: false, paidOn: "2026-12-10", paidAmount: 2500, note: "Contrato 77", createdBy: ANA, slotMonth: "2026-12" });
    expect(dec.log.map((l) => l.text)).toEqual(["Lançou", "Pago em 10/12/2026: R$ 2.500,00".replace(" 2", "\u00a02")]);
    expect(jan).toMatchObject({ id: slot("2027-01"), status: "aberto", dueDate: "2027-01-10", amount: 2500 });
    expect(jan.note).toBeUndefined();
    expect(await settingsOf(A)).toMatchObject({ officeId: A, through: "2027-01-31", opening: { date: "2026-12-28", amount: 0 } });
    expect(await entriesOf(B)).toEqual([]);
  });

  it("gerar de novo, mesmo três vezes ao mesmo tempo, não duplica nem altera", async () => {
    const before = await entriesOf(A);
    for (const r of await Promise.all([syncOfficeFinance(A, NOW), syncOfficeFinance(A, NOW), syncOfficeFinance(A, NOW, [PADARIA])])) expect(r).toEqual({ created: 0, updated: 0, removed: 0 });
    expect(await entriesOf(A)).toEqual(before);
    expect(await syncOfficeFinance(OFF, NOW)).toBeNull();
    expect(await settingsOf(OFF)).toBeNull();
  });

  it("virou o mês: nasce o seguinte; o que alguém adiantou ou mudou de lugar não ganha outro por cima", async () => {
    // Fevereiro ainda é previsão: mexer nele o grava.
    await changeEntries(A, [slot("2027-02")], { kind: "editar", fields: { ...fieldsOf(await entry(slot("2027-01"))), dueDate: "2027-04-02", amount: 2600 } }, ACTOR, NOW);
    expect(await entry(slot("2027-02"))).toMatchObject({ dueDate: "2027-04-02", dueMonth: "2027-04", slotMonth: "2027-02", amount: 2600, touched: true });
    expect(await Promise.all([syncOfficeFinance(A, day("2027-01-04")), changeEntries(A, [slot("2027-01")], { kind: "baixar", on: "2027-01-04" }, ACTOR, day("2027-01-04"))])).toMatchObject([{ created: 0 }, { changed: 1 }]);
    expect(await syncOfficeFinance(A, day("2027-02-01"))).toEqual({ created: 1, updated: 0, removed: 0 });
    expect((await entriesOf(A)).map((e) => [e.id, e.status])).toEqual([[slot("2026-12"), "pago"], [slot("2027-01"), "pago"], [slot("2027-03"), "aberto"], [slot("2027-02"), "aberto"]]);
  });

  it("não inventa o que a repetição não tem, nem volta com o que a geração já passou", async () => {
    for (const id of [slot("2026-11"), slot("2027-13"), slot("2099-01"), `${rent}x__2027-06`, "qualquer"]) await expect(changeEntries(A, [id], { kind: "baixar", on: "2027-02-01" }, ACTOR, day("2027-02-01")), id).rejects.toThrow(/não encontrado/);
    // O outro escritório não mexe no gravado nem no previsto.
    for (const id of [slot("2027-03"), slot("2027-06")]) await expect(changeEntries(B, [id], { kind: "cancelar" }, ACTOR, day("2027-02-01")), id).rejects.toThrow(/não encontrado/);
    await expect(changeFollowing(B, slot("2027-03"), { kind: "cancelar" }, ACTOR, day("2027-02-01"))).rejects.toThrow(/não encontrado/);
  });

  it("este e os próximos: muda a repetição, e o que já vencia antes fica como estava", async () => {
    const now = day("2027-02-01");
    const march = await entry(slot("2027-03"));
    const r = await changeFollowing(A, march.id, { kind: "editar", fields: { ...fieldsOf(march), description: "Aluguel da sala nova", amount: 3000, dueDate: "2027-03-05", note: "Só em março" } }, ACTOR, now);
    expect(r).toEqual({ created: 0, updated: 0, removed: 0 });
    expect(await entry(march.id)).toMatchObject({ description: "Aluguel da sala nova", amount: 3000, dueDate: "2027-03-05", note: "Só em março" });
    expect((await entry(march.id)).touched).toBeUndefined();
    expect(await entry(slot("2027-02"))).toMatchObject({ description: "Aluguel", amount: 2600 });
    expect(await syncOfficeFinance(A, day("2027-03-01"))).toEqual({ created: 1, updated: 0, removed: 0 });
    const april = await entry(slot("2027-04"));
    expect(april).toMatchObject({ description: "Aluguel da sala nova", amount: 3000, dueDate: "2027-04-05" });
    expect(april.note).toBeUndefined();
  });

  it("mudar de um previsto em diante não grava o previsto, e trocar o texto não alcança a dívida antiga", async () => {
    const now = day("2027-03-20");
    const april = await entry(slot("2027-04"));
    const before = (await entriesOf(A)).length;
    await changeFollowing(A, slot("2027-06"), { kind: "editar", fields: { ...fieldsOf(april), description: "Coworking", dueDate: "2027-06-05", amount: 1800, note: undefined } }, ACTOR, now);
    expect(await entriesOf(A)).toHaveLength(before);
    expect(await entry(slot("2027-04"))).toMatchObject({ description: "Aluguel da sala nova", amount: 3000, touched: true });
    expect((await rulesOf(A))[0].terms.map((t) => [t.from, t.amount])).toEqual([["2026-12-01", 2500], ["2027-03-01", 3000], ["2027-06-01", 1800]]);
  });

  it("cancelar este e os próximos encerra a repetição; o que alguém anotou é cancelado com registro, o resto sai", async () => {
    const now = day("2027-05-03");
    expect(await syncOfficeFinance(A, now)).toMatchObject({ created: 2 });
    await changeEntries(A, [slot("2027-06")], { kind: "editar", fields: { ...fieldsOf(await entry(slot("2027-06"))), note: "Conferir multa" } }, ACTOR, now);
    expect(await changeFollowing(A, slot("2027-05"), { kind: "cancelar", reason: "Mudança" }, ACTOR, now)).toEqual({ created: 0, updated: 0, removed: 0 });
    expect(await entry(slot("2027-05"))).toMatchObject({ status: "cancelado", cancelReason: "Mudança" });
    expect(await entry(slot("2027-06"))).toMatchObject({ status: "cancelado", note: "Conferir multa" });
    expect(await syncOfficeFinance(A, day("2027-08-02"))).toEqual({ created: 0, updated: 0, removed: 0 });
    await expect(changeFollowing(A, slot("2027-04"), { kind: "editar", fields: fieldsOf(await entry(slot("2027-04"))) }, ACTOR, now)).resolves.toMatchObject({ created: 0 });
    // O de fevereiro foi levado para abril.
    expect((await entriesOf(A, [["open", "==", true]])).map((e) => e.id)).toEqual([slot("2027-03"), slot("2027-02"), slot("2027-04")]);
  });

  it("parcelado: divide com o centavo na última, e cancelar esta e as próximas poupa a que veio antes", async () => {
    expect(await createEntries(B, one({ amount: 100, installments: { count: 3, mode: "total", every: "mensal" }, document: "NF 9", paidOn: "2026-12-28" }), ACTOR, NOW)).toEqual({ created: 3 });
    const [first, second, third] = await entriesOf(B);
    expect([first, second, third].map((e) => [e.dueDate, e.amount, e.status, e.document, e.installment?.n])).toEqual([["2027-01-05", 33.33, "pago", "NF 9", 1], ["2027-02-05", 33.33, "aberto", "NF 9", 2], ["2027-03-05", 33.34, "aberto", "NF 9", 3]]);
    await expect(changeFollowing(B, second.id, { kind: "editar", fields: fieldsOf(second) }, ACTOR, NOW)).rejects.toThrow(/não se repete/);
    expect(await changeFollowing(B, second.id, { kind: "cancelar" }, ACTOR, NOW)).toMatchObject({ updated: 2 });
    expect((await entriesOf(B)).map((e) => e.status)).toEqual(["pago", "cancelado", "cancelado"]);
  });

  it("baixa parcial separa o que falta; desfazer junta de novo", async () => {
    await createEntries(B, one({ clientId: officeClientId(B, CNPJ) }), ACTOR, NOW);
    const [e] = await entriesOf(B, [["open", "==", true]]);
    await expect(changeEntries(B, [e.id], { kind: "baixar", on: "2026-12-28", amount: 400 }, ACTOR, NOW)).rejects.toThrow(/faltam/);
    await changeEntries(B, [e.id], { kind: "baixar", on: "2026-12-28", amount: 400, rest: "aberto", method: "pix" }, ACTOR, NOW);
    const paid = await entry(e.id);
    expect(paid).toMatchObject({ status: "pago", amount: 400, paidAmount: 400, method: "pix" });
    expect(await entry(paid.restId!)).toMatchObject({ status: "aberto", amount: 500, restOf: e.id, clientId: e.clientId, dueDate: e.dueDate });
    await changeEntries(B, [e.id], { kind: "reabrir" }, ACTOR, NOW);
    expect(await entry(paid.restId!)).toBeNull();
    const back = await entry(e.id);
    expect([back.status, back.amount, back.paidOn, back.restId, back.paidMonth]).toEqual(["aberto", 900, undefined, undefined, undefined]);
  });

  it("em lote: muda os que podem e diz quais não; cliente de outro escritório é recusado", async () => {
    const [e] = await entriesOf(B, [["open", "==", true]]);
    const [gone] = await entriesOf(B, [["status", "==", "cancelado"]]);
    expect(await changeEntries(B, [e.id, gone.id, "sumiu"], { kind: "baixar", on: "2026-12-28" }, ACTOR, NOW)).toEqual({
      changed: 1,
      refused: [
        { title: "Abertura de empresa (2/3)", reason: expect.stringContaining("cancelado") },
        { title: "Lançamento", reason: expect.stringContaining("não encontrado") },
      ],
    });
    await expect(createEntries(B, one({ clientId: PADARIA }), ACTOR, NOW)).rejects.toThrow(/Cliente não encontrado/);
    await expect(changeEntries(B, [e.id], { kind: "editar", fields: { ...fieldsOf(e), clientId: PADARIA } }, ACTOR, NOW)).rejects.toThrow(/Cliente não encontrado/);
  });

  it("o saldo acertado já conta o que foi lançado hoje; o que entra depois soma", async () => {
    await setBalance(B, 10_000.5, ACTOR, NOW);
    // Hoje entraram 33,33 (parcela) e 900 (serviço): estão dentro do saldo informado.
    expect((await settingsOf(B)).opening).toEqual({ date: "2026-12-28", amount: 9067.17, informed: true });
    await expect(setBalance(B, NaN, ACTOR, NOW)).rejects.toThrow(/saldo/);
  });
});

describe("honorários", () => {
  const fees = async (clientId: string) => (await entriesOf(A, [["ruleId", "==", feeRuleId(clientId)]])).map((e) => [e.description, e.dueDate, e.amount, e.status]);

  it("definir a carteira cria os vencimentos desde o mês escolhido, uma conta por cliente", async () => {
    // Um mundo à parte do aluguel dos testes acima, que já andou até agosto.
    await docdb.sql()`delete from interos.partner_finance_settings where id = ${A}`;
    expect(await saveFees(A, "2026-12", [{ clientId: PADARIA, amount: 500, day: 10 }, { clientId: OFICINA, amount: 350.5 }, { clientId: MARIA, amount: 0 }], ACTOR, NOW)).toEqual({ clients: 2, created: 4, updated: 0, removed: 0 });
    expect(await fees(PADARIA)).toEqual([["Honorários de 11/2026", "2026-12-10", 500, "aberto"], ["Honorários de 12/2026", "2027-01-10", 500, "aberto"]]);
    // Repetir a mesma tabela não grava nada.
    expect(await saveFees(A, "2026-12", [{ clientId: PADARIA, amount: 500, day: 10 }], ACTOR, NOW)).toMatchObject({ clients: 0, updated: 0 });
    const events = await list<DomainEvent>(COLLECTIONS.events, { where: [["type", "==", "partner.finance_changed"], ["entityId", "==", A]] });
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toMatch(/Padaria|Oficina|500|350/);
  });

  it("reajuste vale do mês em diante: o vencido fica, o que alguém combinou à parte também", async () => {
    await changeEntries(A, [`${feeRuleId(OFICINA)}__2027-01`], { kind: "editar", fields: { ...fieldsOf(await entry(`${feeRuleId(OFICINA)}__2027-01`)), amount: 300 } }, ACTOR, NOW);
    expect(await saveFees(A, "2027-01", [{ clientId: PADARIA, amount: 550 }, { clientId: OFICINA, amount: 400 }], ACTOR, NOW)).toEqual({ clients: 2, created: 0, updated: 1, removed: 0 });
    expect(await fees(PADARIA)).toEqual([["Honorários de 11/2026", "2026-12-10", 500, "aberto"], ["Honorários de 12/2026", "2027-01-10", 550, "aberto"]]);
    expect((await fees(OFICINA)).map((f) => f[2])).toEqual([350.5, 300]);
  });

  it("cliente inativo: o que ainda ia vencer sai, a dívida fica; de volta, a cobrança também volta", async () => {
    await setOfficeClientStatus(A, PADARIA, "inativo", ACTOR);
    expect(await syncOfficeFinance(A, NOW, [PADARIA])).toEqual({ created: 0, updated: 0, removed: 1 });
    expect(await fees(PADARIA)).toEqual([["Honorários de 11/2026", "2026-12-10", 500, "aberto"]]);
    await expect(changeEntries(A, [`${feeRuleId(PADARIA)}__2027-05`], { kind: "baixar", on: "2026-12-28" }, ACTOR, NOW)).rejects.toThrow(/não encontrado/);
    await expect(saveFees(A, "2027-01", [{ clientId: PADARIA, amount: 1 }], ACTOR, NOW)).rejects.toThrow(/não está mais ativo/);
    await expect(createEntries(A, { ...RENT, clientId: PADARIA }, ACTOR, NOW)).rejects.toThrow(/inativo/);
    await setOfficeClientStatus(A, PADARIA, "ativo", ACTOR);
    expect(await syncOfficeFinance(A, NOW, [PADARIA])).toEqual({ created: 1, updated: 0, removed: 0 });
  });

  it("a competência muda o texto do que está em aberto, menos do que foi alterado à mão", async () => {
    await saveFinancePreferences(A, { feeCompetence: "atual", feeDay: 5, inApp: true }, ACTOR, NOW);
    expect((await fees(PADARIA)).map((f) => f[0])).toEqual(["Honorários de 12/2026", "Honorários de 01/2027"]);
    expect((await fees(OFICINA)).map((f) => f[0])).toEqual(["Honorários de 12/2026", "Honorários de 12/2026"]);
    expect(await settingsOf(A)).toMatchObject({ feeCompetence: "atual", feeDay: 5, updatedBy: ANA });
    await expect(saveFinancePreferences(A, { feeCompetence: "atual", feeDay: 32, inApp: true }, ACTOR, NOW)).rejects.toThrow(/1 a 31/);
  });

  it("encerrar tira o que ainda ia vencer; recusa mês fora da faixa, cliente alheio e repetido", async () => {
    expect(await saveFees(A, "2027-01", [{ clientId: PADARIA, amount: 0 }], ACTOR, NOW)).toMatchObject({ clients: 1, removed: 1 });
    expect(await fees(PADARIA)).toHaveLength(1);
    for (const [from, changes] of [["2026-10", [{ clientId: PADARIA, amount: 1 }]], ["2027-01", [{ clientId: officeClientId(B, CNPJ), amount: 1 }]], ["2027-01", [{ clientId: MARIA, amount: 1 }, { clientId: MARIA, amount: 2 }]], ["2027-01", []], ["2027-01", [{ clientId: MARIA, amount: -1 }]]] as const) {
      await expect(saveFees(A, from, changes, ACTOR, NOW), JSON.stringify([from, changes])).rejects.toThrow();
    }
    expect((await rulesOf(B)).length).toBe(0);
  });
});

describe("chave Pix, cobrança e aviso do cliente", () => {
  const PIX = { kind: "cnpj" as const, key: "45.678.912/0001-55", name: "Ação Contábil Ltda", city: "São Paulo" };

  it("trocar a chave avisa só quem responde pelo escritório, sem dizer a chave; repetir não avisa de novo", async () => {
    await savePix(A, PIX, ACTOR, NOW);
    expect((await settingsOf(A)).pix).toEqual({ kind: "cnpj", key: "45678912000155", name: "Acao Contabil Ltda", city: "Sao Paulo", updatedAt: NOW.toISOString(), updatedByName: "Ana" });
    await savePix(A, PIX, ACTOR, NOW);
    await savePix(A, { ...PIX, city: "Santos" }, ACTOR, NOW);
    const notices = (await noticesOf(A)).filter((n) => n.kind === "pix_alterado");
    expect(notices.map((n) => n.partnerUserId).sort()).toEqual([ANA, EVA].sort());
    expect(JSON.stringify(notices)).not.toContain("45678912");
    await expect(savePix(A, { ...PIX, key: "123" }, ACTOR, NOW)).rejects.toThrow(/CNPJ/);
    const events = await list<DomainEvent>(COLLECTIONS.events, { where: [["type", "==", "partner.finance_changed"], ["entityId", "==", A]] });
    expect(JSON.stringify(events)).not.toMatch(/45678912|Santos/);
  });

  it("cobrar anota nas contas e manda um link que mostra a situação do momento", async () => {
    const charge = await chargeClient({ id: A, name: "Alfa" }, OFICINA, ACTOR, "https://x.test", NOW);
    expect(charge).toMatchObject({ phone: "11987654321", withPix: true });
    expect(charge.message).toContain("Olá, José! Aqui é do escritório Alfa.");
    const token = tokenOf(charge.message);
    const links = await list<ChargeLink>(COLLECTIONS.partnerFinanceLinks, { where: [["officeId", "==", A]] });
    expect(links).toMatchObject([{ clientId: OFICINA, expiresOn: "2027-02-26", createdByName: "Ana" }]);
    expect(JSON.stringify(links)).not.toContain(token);

    const open = (await openCharge(token, NOW))!;
    expect(open).toMatchObject({ officeName: `Escritório ${A}`, clientName: "Oficina Lua", payee: { name: "Acao Contabil Ltda", key: "45.678.912/0001-55" }, all: undefined, checking: [] });
    expect([open.now, open.later].map(([b]) => [b.amount, b.state])).toEqual([[350.5, "vencida"], [300, "a_vencer"]]);
    expect(open.now[0].pix).toContain("5406350.50");
    const [late] = await entriesOf(A, [["clientId", "==", OFICINA]]);
    expect(late.charged).toMatchObject({ byName: "Ana", times: 1 });

    await changeEntries(A, [late.id], { kind: "baixar", on: "2026-12-28" }, ACTOR, NOW);
    expect(await openCharge(token, NOW)).toMatchObject({ now: [{ amount: 300 }], later: [] });
    expect(await openCharge(token, day("2027-02-26"))).not.toBeNull();
    for (const [t, at] of [[token, day("2027-02-27")], ["x".repeat(43), NOW], ["curto", NOW]] as const) expect(await openCharge(t, at)).toBeNull();
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, A, { submodules: ["meus-clientes"] });
    expect(await openCharge(token, NOW)).toBeNull();
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, A, { submodules: ["meus-clientes", "financeiro-escritorio"] });

    expect(await sweepChargeLinks(day("2027-02-26"))).toBe(0);
    expect(await sweepChargeLinks(day("2027-02-27"))).toBe(1);
  });

  it("sem chave Pix, a mensagem sai sem link; sem conta em aberto ou de outro escritório, não sai", async () => {
    const charge = await chargeClient({ id: B, name: "Beta" }, officeClientId(B, CNPJ), ACTOR, "https://x.test", NOW).catch((e: Error) => e.message);
    expect(charge).toMatch(/não tem conta em aberto/);
    await createEntries(B, one({ clientId: officeClientId(B, CNPJ) }), ACTOR, NOW);
    expect(await chargeClient({ id: B, name: "Beta" }, officeClientId(B, CNPJ), ACTOR, "https://x.test", NOW)).toMatchObject({ withPix: false, message: expect.not.stringContaining("http") });
    await expect(chargeClient({ id: B, name: "Beta" }, OFICINA, ACTOR, "https://x.test", NOW)).rejects.toThrow(/Cliente não encontrado/);
  });

  it("o cliente avisa que pagou só o que é dele, e isso não dá baixa", async () => {
    const [mine] = await entriesOf(A, [["clientId", "==", OFICINA], ["open", "==", true]] as never);
    const joana = { id: "ap_joana", name: "Joana" };
    await tellPayment(A, [OFICINA, MARIA], [mine.id], true, joana, NOW);
    expect(await entry(mine.id)).toMatchObject({ open: true, told: { byName: "Joana" } });
    // Quem avisou não é cobrado de novo por esta conta até alguém conferir; as outras seguem.
    const charge = () => chargeClient({ id: A, name: "Alfa" }, OFICINA, ACTOR, "https://x.test", NOW);
    await expect(charge()).rejects.toThrow(/avisou que já pagou/);
    const [other] = await entriesOf(A, [["clientId", "==", OFICINA], ["status", "==", "pago"]] as never);
    await changeEntries(A, [other.id], { kind: "reabrir" }, ACTOR, NOW);
    const { message } = await charge();
    expect([message.includes("350,50"), message.includes("300,00")]).toEqual([true, false]);
    const shown = (await openCharge(tokenOf(message), NOW))!;
    expect([shown.now, shown.checking].map((list) => list.map((b) => [b.amount, Boolean(b.pix)]))).toEqual([[[350.5, true]], [[300, false]]]);
    await changeEntries(A, [other.id], { kind: "baixar", on: "2026-12-28" }, ACTOR, NOW);
    // Avisar das duas depois de o escritório baixar uma vale para a que segue aberta.
    await tellPayment(A, [OFICINA], [mine.id, other.id], true, joana, NOW);
    expect([(await entry(other.id)).told, (await entry(mine.id)).told?.byName]).toEqual([undefined, "Joana"]);
    await expect(tellPayment(A, [MARIA], [mine.id], true, joana, NOW)).rejects.toThrow(/não está mais em aberto/);
    await expect(tellPayment(B, [OFICINA], [mine.id], true, joana, NOW)).rejects.toThrow(/não está mais em aberto/);
    await saveFinancePreferences(A, { feeCompetence: "atual", feeDay: 5, inApp: false }, ACTOR, NOW);
    await expect(tellPayment(A, [OFICINA], [mine.id], false, joana, NOW)).rejects.toThrow(/não está mais em aberto/);
    await changeEntries(A, [mine.id], { kind: "negar_aviso" }, ACTOR, NOW);
    expect((await entry(mine.id)).told).toMatchObject({ denied: true });
  });
});

describe("quem cuida do financeiro", () => {
  const can = async (person: string) => {
    const m = (await getById<PartnerMembership>(COLLECTIONS.partnerMemberships, membershipId(A, person)))!;
    const p = resolvePartnerPermissions({ role: m.role, extras: m.extras, submodules: ["escritorio", "meus-clientes", "financeiro-escritorio"] });
    return [p.has("contador.financeiro.ver"), p.has("contador.financeiro.lancar"), p.has("contador.financeiro.pix")];
  };

  it("o responsável libera a um operador; a chave Pix continua só com ele, e mudar a função retira", async () => {
    expect(await Promise.all([ANA, BRUNO, CARLA].map(can))).toEqual([[true, true, true], [false, false, false], [false, false, false]]);
    await setPartnerMemberExtra(A, BRUNO, "financeiro", true, ACTOR);
    await setPartnerMemberExtra(A, BRUNO, "financeiro", true, ACTOR);
    expect(await can(BRUNO)).toEqual([true, true, false]);
    for (const person of [CARLA, ANA]) await expect(setPartnerMemberExtra(A, person, "financeiro", true, ACTOR)).rejects.toThrow(/operador/);
    await changePartnerMemberRole(A, BRUNO, "consulta", ACTOR);
    expect(await can(BRUNO)).toEqual([false, false, false]);
    await changePartnerMemberRole(A, BRUNO, "operador", ACTOR);
    expect(await can(BRUNO)).toEqual([false, false, false]);
    await setPartnerMemberExtra(A, BRUNO, "financeiro", true, ACTOR);
    const titles = (await list<DomainEvent>(COLLECTIONS.events, { where: [["type", "==", "partner.membership_changed"], ["entityId", "==", A]] })).map((e) => e.title);
    expect(titles.filter((t) => t === "Bruno Dias: Financeiro do escritório liberado")).toHaveLength(2);
  });

  it("aviso do dia: um por pessoa que cuida do financeiro, com a situação de hoje; fim de semana, silêncio", async () => {
    await createEntries(A, one({ kind: "pagar", category: "contas", description: "Luz", dueDate: "2026-12-28", amount: 90 }), ACTOR, NOW);
    const sweep = (at: Date) => sweepOfficeFinance(at, { officeIds: [A, B, OFF] });
    const mine = async () => (await noticesOf(A)).filter((n) => n.kind === "financeiro_do_dia");
    expect(await sweep(day("2026-12-27"))).toMatchObject({ offices: 2, failed: 0, notices: 0 });
    expect(await sweep(NOW)).toMatchObject({ offices: 2, failed: 0, notices: 3 });
    const notices = await mine();
    expect(notices.map((n) => n.partnerUserId).sort()).toEqual([ANA, BRUNO, EVA].sort());
    expect(new Set(notices.map((n) => n.title))).toEqual(new Set(["Financeiro: 1 conta vence hoje, 1 cliente em atraso"]));
    expect(notices[0].href).toBe("/portal-contador/financeiro?situacao=hoje");
    expect(await sweep(NOW)).toMatchObject({ notices: 0 });
    // Tudo em dia: o aviso de ontem some.
    await changeEntries(A, (await entriesOf(A, [["open", "==", true]])).map((e) => e.id), { kind: "cancelar" }, ACTOR, NOW);
    await sweep(day("2026-12-29"));
    expect(await mine()).toEqual([]);
  });
});
