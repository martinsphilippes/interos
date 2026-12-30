/**
 * «Situação da assinatura» no banco (npm run test:db): cobrar antes da assinatura (liberação, trava de valores, tarefa
 * do prazo vencido, assinatura depois) e o contrato já assinado fora com o arquivo anexado.
 *
 * Isolamento: cliente, vendedor, contratos, cobranças, documentos e tarefas com prefixo próprio, apagados no fim. A
 * varredura é global: as conferências olham só as tarefas do cliente deste teste.
 */
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { docdb } from "@/server/docdb";
import { create, getById, list, update } from "@/server/db";
import { COLLECTIONS, type Billing, type Client, type Contract, type Document, type DomainEvent, type Task, type User } from "@/domain/types";
import { contractAlerts, ensureRecurringBillings } from "@/server/finance/alerts";
import { listContracts } from "@/server/finance/queries";
import { completeClientDocumentUpload, putClientDocumentChunk, removeClientDocument, startClientDocumentUpload } from "@/server/clients/documents";
import { cancelBilling, createManualContract, generateBillings, registerManualSignature, registerPayment, releaseContract, updateContractConditions, updateContractItems } from "@/server/finance/service";
import { clearBillingBeforeSignature, registerExternalSignature, setBillingBeforeSignature } from "@/server/finance/signature-situation";
import { todayKey } from "@/server/finance/billing";
import { addDaysKey } from "@/domain/readjustment";

const RUN = `cas${Date.now().toString(36)}`;
const CLIENT = `${RUN}_cli`;
const SELLER = `${RUN}_vend`;
const ACTOR = { id: `${RUN}_fin`, name: "Financeiro Teste" };
const TODAY = todayKey();
const REASON = "Cliente já usa o sistema e o contrato está no jurídico";
const ITEM = { productId: "p1", productName: "INTEROS Gestão", quantity: 1, setupValue: 0, monthlyValue: 200, hardwareValue: 0, discountPct: 0 };
const ids: string[] = [];

const load = async (id: string) => (await getById<Contract>(COLLECTIONS.contracts, id))!;
const billingsOf = (id: string) => list<Billing>(COLLECTIONS.billing, { where: [["contractId", "==", id]] });
const tasksOf = async (id: string) => (await list<Task>(COLLECTIONS.tasks, { where: [["processId", "==", id]] })).filter((t) => t.status !== "cancelada");

async function newContract(items = [ITEM]): Promise<Contract> {
  const c = await createManualContract({ clientId: CLIENT, recurrence: "mensal", termMonths: 3, billingDay: 10 }, ACTOR);
  ids.push(c.id);
  if (items.length) await updateContractItems(c.id, items as never, ACTOR);
  await update<Contract>(COLLECTIONS.contracts, c.id, { sellerId: SELLER });
  return load(c.id);
}

async function attach(name: string, content: string): Promise<{ sha256: string; doc: Document }> {
  const bytes = Buffer.from(content);
  const sha256 = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
  const file = await startClientDocumentUpload(CLIENT, { name, size: bytes.length, sha256 }, ACTOR);
  await putClientDocumentChunk(CLIENT, file.id, 0, bytes, ACTOR);
  return { sha256, doc: await completeClientDocumentUpload(CLIENT, file.id, {}, ACTOR) };
}

const conditions = (c: Contract, over: Record<string, unknown> = {}) => ({ contractId: c.id, billingDay: c.billingDay, recurrence: c.recurrence, termMonths: c.termMonths, firstDueDate: c.firstDueDate?.slice(0, 10) ?? "", paymentCondition: "", ...over }) as Parameters<typeof updateContractConditions>[0];

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  await create<User>(COLLECTIONS.users, { name: "Vera Vendedora", email: `${RUN}@equipe-teste.com.br`, role: "vendedor", departmentId: "vendas", active: true } as never, SELLER);
  await create<User>(COLLECTIONS.users, { name: ACTOR.name, email: `${RUN}.fin@equipe-teste.com.br`, role: "financeiro", departmentId: "financeiro", active: true } as never, ACTOR.id);
  await create<Client>(COLLECTIONS.clients, { legalName: `ACME ${RUN} LTDA`, tradeName: `ACME ${RUN}`, document: "12345678000190", status: "ativo", email: `${RUN}@acme-teste.com.br`, mrr: 0, tags: [] } as never, CLIENT);
});

afterAll(async () => {
  const sql = docdb.sql();
  for (const table of ["billing", "documents", "tasks", "events", "notifications", "implementation_projects"]) await sql`delete from interos.${sql(table)} where data->>'clientId' = ${CLIENT}`;
  const files = (await sql`select id from interos.stored_files where data->>'ownerId' = ${CLIENT}`) as unknown as { id: string }[];
  if (files.length) await sql`delete from interos.stored_files where id = any(${files.map((f) => f.id)})`;
  await sql`delete from interos.contracts where id = any(${ids})`;
  await sql`delete from interos.clients where id = ${CLIENT}`;
  await sql`delete from interos.users where id = any(${[SELLER, ACTOR.id]})`;
});

describe("cobrar agora, assinar depois", () => {
  let c: Contract;

  it("sem liberar não gera; com motivo e prazo gera, e a assinatura continua pendente", async () => {
    c = await newContract();
    await expect(generateBillings(c.id, ACTOR)).rejects.toThrow(/depois que todos assinarem/);
    await expect(setBillingBeforeSignature({ contractId: c.id, reason: REASON, signBy: addDaysKey(TODAY, -1) }, ACTOR)).rejects.toThrow(/passado/);
    await expect(setBillingBeforeSignature({ contractId: c.id, reason: REASON, signBy: addDaysKey(TODAY, 181) }, ACTOR)).rejects.toThrow(/máximo/);
    await setBillingBeforeSignature({ contractId: c.id, reason: REASON, signBy: addDaysKey(TODAY, 15) }, ACTOR);
    // Sem cobrança dá para voltar atrás.
    await clearBillingBeforeSignature(c.id, ACTOR);
    expect((await load(c.id)).billingBeforeSignature).toBeUndefined();
    await setBillingBeforeSignature({ contractId: c.id, reason: REASON, signBy: addDaysKey(TODAY, 15) }, ACTOR);

    expect(await generateBillings(c.id, ACTOR)).toHaveLength(3);
    c = await load(c.id);
    expect(c.status).toBe("aguardando_contrato");
    expect(c.billingBeforeSignature).toMatchObject({ reason: REASON, authorizedByName: ACTOR.name });
    expect((await listContracts({ status: "cobrando_sem_assinatura", clientId: CLIENT })).rows.map((r) => r.id)).toEqual([c.id]);
    const events = await list<DomainEvent>(COLLECTIONS.events, { where: [["entityId", "==", c.id]] });
    expect(events.some((e) => e.title.includes("liberada antes da assinatura") && e.description?.includes(REASON))).toBe(true);
  });

  it("com cobrança gerada, trava o que muda o boleto e não volta a esperar a assinatura", async () => {
    await expect(updateContractItems(c.id, [{ ...ITEM, monthlyValue: 150 }] as never, ACTOR)).rejects.toThrow(/bater com o boleto/);
    await expect(updateContractConditions(conditions(c, { billingDay: 20 }), ACTOR)).rejects.toThrow(/bater com o boleto/);
    await updateContractConditions(conditions(c, { paymentCondition: "Boleto mensal" }), ACTOR);
    expect((await load(c.id)).paymentCondition).toBe("Boleto mensal");
    await expect(clearBillingBeforeSignature(c.id, ACTOR)).rejects.toThrow(/Já há cobranças/);
    await expect(releaseContract(c.id, ACTOR)).rejects.toThrow(/assinado por todos/);
  });

  it("prazo vencido: uma tarefa para o vendedor por prazo, sem parar as cobranças", async () => {
    const late = async () => (await tasksOf(c.id)).filter((t) => t.title.startsWith("Assinatura atrasada com cobrança"));
    await contractAlerts();
    expect(await late()).toHaveLength(0);
    const after = (days: number) => new Date(Date.now() + days * 86_400_000);
    await contractAlerts(after(17));
    await contractAlerts(after(18));
    expect(await late()).toHaveLength(1);
    expect((await late())[0]).toMatchObject({ assigneeId: SELLER, departmentId: "vendas" });
    await setBillingBeforeSignature({ contractId: c.id, reason: REASON, signBy: addDaysKey(TODAY, 30) }, ACTOR);
    await contractAlerts(after(32));
    expect(await late()).toHaveLength(2);
    expect((await billingsOf(c.id)).every((b) => b.status === "aberta")).toBe(true);
  });

  it("assinado depois, segue para o pagamento, e a tarefa da assinatura é concluída", async () => {
    const first = (await billingsOf(c.id)).find((b) => b.installment === 1)!;
    await registerPayment({ billingId: first.id, amount: 200, paidAt: TODAY, method: "pix" } as never, ACTOR);
    expect((await load(c.id)).status).toBe("aguardando_contrato");
    // O documento enviado, como o envio manual grava.
    await update<Contract>(COLLECTIONS.contracts, c.id, { signatureEnvelopeId: `DOC-${RUN}`, signatureProvider: "manual", status: "aguardando_assinatura" });
    const { signers } = await load(c.id);
    for (const s of signers) await registerManualSignature({ contractId: c.id, email: s.email, signedAt: TODAY, description: "Via física arquivada na pasta" }, ACTOR);
    expect((await load(c.id)).status).toBe("pago");
    const tasks = await tasksOf(c.id);
    expect(tasks.filter((t) => t.title.startsWith("Assinatura atrasada")).every((t) => t.status === "concluida")).toBe(true);
    expect(tasks.find((t) => t.title.startsWith("Gerar cobrança e liberar"))?.description).toContain("já foram geradas");
    expect((await listContracts({ status: "cobrando_sem_assinatura", clientId: CLIENT })).rows).toEqual([]);
  });

  it("com renovação automática, as próximas mensalidades seguem depois do primeiro pagamento", async () => {
    const r = await newContract();
    await update<Contract>(COLLECTIONS.contracts, r.id, { autoRenew: true });
    await setBillingBeforeSignature({ contractId: r.id, reason: REASON, signBy: addDaysKey(TODAY, 15) }, ACTOR);
    await generateBillings(r.id, ACTOR);
    const all = (await billingsOf(r.id)).sort((a, b) => a.installment! - b.installment!);
    for (const b of all.slice(1)) await docdb.sql()`delete from interos.billing where id = ${b.id}`;
    await ensureRecurringBillings();
    expect(await billingsOf(r.id)).toHaveLength(1);
    await registerPayment({ billingId: all[0].id, amount: 200, paidAt: TODAY, method: "pix" } as never, ACTOR);
    await ensureRecurringBillings();
    expect((await billingsOf(r.id)).length).toBeGreaterThan(1);
  });

  it("canceladas as cobranças, os itens voltam a mudar", async () => {
    const r = await newContract();
    await setBillingBeforeSignature({ contractId: r.id, reason: REASON, signBy: addDaysKey(TODAY, 15) }, ACTOR);
    for (const b of await generateBillings(r.id, ACTOR)) await cancelBilling(b.id, "Valor errado", ACTOR);
    await updateContractItems(r.id, [{ ...ITEM, monthlyValue: 150 }] as never, ACTOR);
    expect((await load(r.id)).monthlyTotal).toBe(150);
  });
});

describe("já assinado fora", () => {
  it("anexa o arquivo, conta como assinado e libera a cobrança; o arquivo fica preso ao contrato", async () => {
    const c = await newContract();
    const { sha256, doc } = await attach("contrato-assinado.pdf", `%PDF-1.4 ${RUN}`);
    await expect(registerExternalSignature({ contractId: c.id, sha256, signedAt: addDaysKey(TODAY, 1) }, ACTOR)).rejects.toThrow(/futura/);
    await expect(registerExternalSignature({ contractId: c.id, sha256: `sha256:${"0".repeat(64)}`, signedAt: TODAY }, ACTOR)).rejects.toThrow(/não foi encontrado/);
    await registerExternalSignature({ contractId: c.id, sha256, signedAt: addDaysKey(TODAY, -5), note: "Via na pasta" }, ACTOR);
    const signed = await load(c.id);
    expect(signed).toMatchObject({ status: "assinado", signatureProvider: "externo", documentHash: sha256, signedOutside: { fileId: doc.fileId, fileName: "contrato-assinado.pdf", registeredByName: ACTOR.name } });
    expect(signed.signedAt?.slice(0, 10)).toBe(addDaysKey(TODAY, -5));
    expect(signed.signers.every((s) => s.status === "assinado")).toBe(true);
    expect(signed.documentIds).toContain(doc.id);
    await expect(removeClientDocument(CLIENT, doc.id, "Removendo por engano", ACTOR, { id: ACTOR.id, canRemoveAny: true, canRemoveOwn: true } as never)).rejects.toThrow(/outro registro/);
    await expect(registerExternalSignature({ contractId: c.id, sha256, signedAt: TODAY }, ACTOR)).rejects.toThrow(/já está assinado/);
    expect((await generateBillings(c.id, ACTOR)).length).toBe(3);
    expect((await load(c.id)).status).toBe("aguardando_pagamento");
  });

  it("sem itens não registra; sem signatário do cliente pede o nome; outro contrato não usa o mesmo arquivo", async () => {
    const empty = await newContract([]);
    const { sha256 } = await attach("outro.pdf", `%PDF-1.4 outro ${RUN}`);
    await expect(registerExternalSignature({ contractId: empty.id, sha256, signedAt: TODAY }, ACTOR)).rejects.toThrow(/Preencha os itens/);
    const c = await newContract();
    await update<Contract>(COLLECTIONS.contracts, c.id, { signers: [] });
    await expect(registerExternalSignature({ contractId: c.id, sha256, signedAt: TODAY }, ACTOR)).rejects.toThrow(/quem assinou/);
    await registerExternalSignature({ contractId: c.id, sha256, signedAt: TODAY, signerName: "Carla Cliente" }, ACTOR);
    expect((await load(c.id)).signers).toMatchObject([{ name: "Carla Cliente", status: "assinado" }]);
    const other = await newContract();
    await expect(registerExternalSignature({ contractId: other.id, sha256, signedAt: TODAY }, ACTOR)).rejects.toThrow(/não foi encontrado/);
  });

  it("liberado com a assinatura pendente: registra sem mudar a situação nem pedir nova liberação", async () => {
    const c = await newContract();
    await update<Contract>(COLLECTIONS.contracts, c.id, { status: "liberado" });
    const { sha256 } = await attach("liberado.pdf", `%PDF-1.4 liberado ${RUN}`);
    await registerExternalSignature({ contractId: c.id, sha256, signedAt: TODAY }, ACTOR);
    expect((await load(c.id)).status).toBe("liberado");
    expect((await tasksOf(c.id)).some((t) => t.title.startsWith("Gerar cobrança e liberar"))).toBe(false);
  });
});
