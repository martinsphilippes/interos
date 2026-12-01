/**
 * Certificados digitais no banco (npm run test:db; docs/portal-contador/03-especificacao.md, seção 7.6):
 * - a venda cria (ou reaproveita, pelo CPF/CNPJ) o cliente, o contrato de venda simples já "assinado" pelo aceite na
 *   compra e a cobrança da adesão — sem contrato para assinar e sem liberação para implantação;
 * - o pagamento leva o pedido a "pago" (o estorno o devolve); agendar e emitir gravam a validade;
 * - renovação parte de um certificado emitido; cancelar pela fila cancela a venda no Financeiro, e cancelar o contrato
 *   no Financeiro cancela o pedido — com a cobrança paga, a fila recusa;
 * - a venda paga sai das filas de trabalho de contratos do Financeiro.
 *
 * Isolamento: produtos com prefixo próprio; clientes com CPF/CNPJ gerados na hora; tudo que a venda cria é apagado pelo
 * cliente e pelo contrato.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { docdb } from "@/server/docdb";
import { closeDocdb } from "@/server/docdb";
import { create, getById, list } from "@/server/db";
import { COLLECTIONS, type Billing, type Client, type Contract, type CurrentUser, type Product } from "@/domain/types";
import { validityEnd, type CertificateOrder } from "@/domain/certificates";
import { todayKey } from "@/server/finance/billing";
import { inContractQueueGroup } from "@/server/finance/schemas";

const { cancelContract, registerPayment, releaseContract, reversePayment } = await import("@/server/finance/service");
const { createAmendment } = await import("@/server/finance/amendments");
const { cancelCertificateOrder, certificateProductFor, emitCertificate, ensureClientByDocument, scheduleCertificate, sellCertificate } = await import("@/server/certificates/service");
const { getCertificatesWorkspace } = await import("@/server/certificates/queries");
const { resolvePermissions } = await import("@/server/auth/permissions");

const RUN = `crt${Date.now().toString(36)}`;
const SELLER = { id: `${RUN}_vend`, name: "Vendedora Teste" };
const FIN = { id: `${RUN}_fin`, name: "Financeiro Teste" };
const A1 = `${RUN}_a1`;
const ECPF = `${RUN}_ecpf`;
const SEM_PORTAL = `${RUN}_semportal`;

// Documentos válidos gerados na hora (os mesmos dígitos verificadores de src/domain/documents.ts).
const SEED = String(Date.now());
function cpf(base9: string): string {
  const d = base9.split("").map(Number);
  const digit = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += d[i] * (len + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  d.push(digit(9));
  d.push(digit(10));
  return d.join("");
}
function cnpj(base12: string): string {
  const d = base12.split("").map(Number);
  const digit = (len: number) => {
    const weights = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let i = 0; i < len; i++) sum += d[i] * weights[i];
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  d.push(digit(12));
  d.push(digit(13));
  return d.join("");
}
const CNPJ = cnpj(`${SEED.slice(-8)}0001`);
const CPF_1 = cpf(`1${SEED.slice(-8)}`);
const CPF_2 = cpf(`2${SEED.slice(-8)}`);
const CPF_3 = cpf(`3${SEED.slice(-8)}`);
const masked = (d: string) => (d.length === 14 ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}` : `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`);

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const today = todayKey();
const due = addDays(today, 3);
const clientIds = new Set<string>();
const contractIds = new Set<string>();

function product(id: string, over: Partial<Product>) {
  return create<Product>(
    COLLECTIONS.products,
    {
      name: `Certificado ${id}`,
      category: "certificado",
      setupPrice: 189.9,
      monthlyPrice: 0,
      hardwarePrice: 0,
      billingType: "setup",
      commission: { setupPct: 0, recurringPct: 0, hardwarePct: 0, recurringReleaseInstallment: 1 },
      active: true,
      order: 99,
      certificate: { validityMonths: 12, media: "arquivo", holder: "ambos" },
      partnerSale: { enabled: true, maxDiscountPct: 10 },
      ...over,
    } as never,
    id,
  );
}

async function sell(over: Partial<Parameters<typeof sellCertificate>[0]>, holderDocument: string, holderName = "Titular Teste") {
  const order = await sellCertificate(
    {
      holder: { document: holderDocument, name: holderName, email: `${RUN}@titular-teste.com.br` },
      productId: A1,
      discountPct: 0,
      dueDate: due,
      paymentMethod: "pix",
      ...over,
    },
    { channel: "interno", actor: SELLER, sellerId: SELLER.id, clientOrigin: "certificado" },
  );
  clientIds.add(order.clientId);
  contractIds.add(order.contractId);
  return order;
}

const loadOrder = async (id: string) => (await getById<CertificateOrder>(COLLECTIONS.certificateOrders, id))!;
const loadContract = async (id: string) => (await getById<Contract>(COLLECTIONS.contracts, id))!;
const billingsOf = (contractId: string) => list<Billing>(COLLECTIONS.billing, { where: [["contractId", "==", contractId]] });

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  await product(A1, { name: `Certificado A1 ${RUN}` });
  await product(ECPF, { name: `e-CPF ${RUN}`, certificate: { validityMonths: 36, media: "token", holder: "cpf" }, partnerSale: { enabled: true, maxDiscountPct: 0 } });
  await product(SEM_PORTAL, { name: `A3 ${RUN}`, partnerSale: { enabled: false, maxDiscountPct: 0 } });
});

afterAll(async () => {
  const sql = docdb.sql();
  const clients = [...clientIds];
  const contracts = [...contractIds];
  if (contracts.length > 0) {
    const billings = (await sql`select id from interos.billing where data->>'contractId' = any(${contracts})`) as unknown as { id: string }[];
    await sql`delete from interos.payment_events where data->>'billingId' = any(${billings.map((b) => b.id)})`;
    await sql`delete from interos.billing where data->>'contractId' = any(${contracts})`;
    await sql`delete from interos.commissions where data->>'contractId' = any(${contracts})`;
    await sql`delete from interos.notifications where data->>'entityId' = any(${contracts})`;
    await sql`delete from interos.contracts where id = any(${contracts})`;
  }
  if (clients.length > 0) {
    await sql`delete from interos.certificate_orders where data->>'clientId' = any(${clients})`;
    await sql`delete from interos.timeline_events where data->>'clientId' = any(${clients})`;
    await sql`delete from interos.events where data->>'clientId' = any(${clients})`;
    await sql`delete from interos.clients where id = any(${clients})`;
  }
  await sql`delete from interos.products where id like ${RUN + "%"}`;
  await closeDocdb();
});

let first: CertificateOrder;

describe("venda", () => {
  it("cliente novo pelo CNPJ: cliente prospect, contrato de venda simples já assinado pelo aceite e a cobrança da adesão", async () => {
    first = await sell({ newClient: { document: masked(CNPJ), name: `Padaria Certificada ${RUN}`, email: `${RUN}@padaria-teste.com.br` }, discountPct: 10 }, masked(CNPJ), "Padaria Certificada");
    expect(first).toMatchObject({ status: "aguardando_pagamento", listPrice: 189.9, discountPct: 10, price: 170.91, channel: "interno", sellerId: SELLER.id, media: "arquivo", validityMonths: 12 });
    expect(first.code).toMatch(/^CERT-\d{4}-\d{5}$/);
    expect(first.holder).toMatchObject({ document: CNPJ, name: "Padaria Certificada" });
    expect(first.history.map((h) => h.to)).toEqual(["aguardando_pagamento"]);

    const client = (await getById<Client>(COLLECTIONS.clients, first.clientId))!;
    expect(client).toMatchObject({ document: CNPJ, status: "prospect", origin: "certificado" });
    expect(client.tags).toContain("certificado");

    const contract = await loadContract(first.contractId);
    expect(contract).toMatchObject({ saleMode: "venda_simples", status: "aguardando_pagamento", setupTotal: 170.91, monthlyTotal: 0, recurrence: "unico", implementationRequired: false, sellerId: SELLER.id, signatureEnvelopeId: `aceite_${first.id}` });
    // Mesmo formato das condições do contrato (meio-dia UTC): o dia não muda com o fuso de quem vê.
    expect(contract.firstDueDate).toBe(`${due}T12:00:00.000Z`);
    expect(contract.signers).toHaveLength(1);
    expect(contract.signers[0]).toMatchObject({ status: "assinado", method: "manual", party: "contratante", email: `${RUN}@titular-teste.com.br` });
    expect(contract.signers[0].evidence).toContain("Aceite dos termos da Intercert na compra (Interos)");

    const billings = await billingsOf(contract.id);
    expect(billings).toHaveLength(1);
    expect(billings[0]).toMatchObject({ type: "setup", amount: 170.91, status: "aberta" });
    expect(billings[0].dueDate.slice(0, 10)).toBe(due);
    expect(first.billingId).toBe(billings[0].id);
  });

  it("o mesmo CNPJ (com ou sem máscara) não duplica o cliente", async () => {
    const again = await ensureClientByDocument({ document: CNPJ, name: "Outro nome" }, SELLER);
    expect(again).toMatchObject({ created: false });
    expect(again.client.id).toBe(first.clientId);
  });

  it("recusa titular do tipo errado, desconto acima do limite, segundo pedido em andamento e renovação sem emissão", async () => {
    await expect(sell({ clientId: first.clientId, productId: ECPF }, CNPJ)).rejects.toThrow(/e-CPF: o titular precisa ser uma pessoa/);
    await expect(sell({ clientId: first.clientId, productId: ECPF, discountPct: 5 }, CPF_1)).rejects.toThrow(/não tem desconto/);
    await expect(sell({ clientId: first.clientId, discountPct: 10.5 }, CPF_1)).rejects.toThrow(/Desconto máximo deste certificado: 10%/);
    await expect(sell({ clientId: first.clientId }, CNPJ)).rejects.toThrow(new RegExp(`${first.code} em andamento`));
    await expect(sell({ clientId: first.clientId, renewalOf: first.id }, CPF_1)).rejects.toThrow(/parte de um certificado emitido/);
    await expect(sell({ newClient: { document: "123.456.789-00", name: "Documento inválido" } }, CPF_1)).rejects.toThrow(/inválido/);
  });

  it("à venda pelo portal só o certificado liberado para o portal", async () => {
    await expect(certificateProductFor(SEM_PORTAL, "portal")).rejects.toThrow(/não está à venda pelo portal/);
    await expect(certificateProductFor(SEM_PORTAL, "interno")).resolves.toMatchObject({ id: SEM_PORTAL });
    await expect(certificateProductFor(A1, "portal")).resolves.toMatchObject({ id: A1 });
  });
});

describe("pagamento, agendamento e emissão", () => {
  it("a baixa leva o pedido a pago; o estorno devolve; o contrato de venda simples não tem liberação", async () => {
    await registerPayment({ billingId: first.billingId!, paidAt: today, amount: 170.91, method: "pix" }, FIN);
    expect((await loadOrder(first.id)).status).toBe("pago");
    expect((await loadContract(first.contractId)).status).toBe("pago");
    await expect(releaseContract(first.contractId, { ...FIN, isManager: true })).rejects.toThrow(/não tem liberação/);
    await expect(createAmendment({ contractId: first.contractId, effectiveFrom: due, reason: "Incluir outro certificado no mesmo contrato", requiresSignature: false, items: [] }, FIN)).rejects.toThrow(/não tem aditivo/);

    await reversePayment({ billingId: first.billingId!, reason: "Pagamento devolvido pelo banco" }, FIN);
    expect((await loadOrder(first.id)).status).toBe("aguardando_pagamento");
    await expect(scheduleCertificate({ orderId: first.id, at: `${addDays(today, 1)}T13:00:00.000Z`, mode: "videoconferencia" }, FIN)).rejects.toThrow(/Aguardando pagamento/);

    await registerPayment({ billingId: first.billingId!, paidAt: today, amount: 170.91, method: "pix" }, FIN);
    expect((await loadOrder(first.id)).status).toBe("pago");
  });

  it("agenda (e reagenda) a validação e registra a emissão com a validade", async () => {
    await scheduleCertificate({ orderId: first.id, at: `${addDays(today, 1)}T13:00:00.000Z`, mode: "videoconferencia" }, FIN);
    const moved = await scheduleCertificate({ orderId: first.id, at: `${addDays(today, 2)}T14:00:00.000Z`, mode: "presencial", notes: "Levar documentos originais" }, FIN);
    expect(moved).toMatchObject({ status: "agendado", schedule: { at: `${addDays(today, 2)}T14:00:00.000Z`, mode: "presencial", notes: "Levar documentos originais" } });

    await expect(emitCertificate({ orderId: first.id, protocol: "12", emittedAt: today }, FIN)).rejects.toThrow(/protocolo/);
    await expect(emitCertificate({ orderId: first.id, protocol: "PRT-1", emittedAt: addDays(today, 1) }, FIN)).rejects.toThrow(/futuro/);
    const emitted = await emitCertificate({ orderId: first.id, protocol: "  PRT-998877 ", emittedAt: today }, FIN);
    expect(emitted).toMatchObject({ status: "emitido", protocol: "PRT-998877", emittedAt: today, validUntil: validityEnd(today, 12) });
    expect((await loadOrder(first.id)).history.map((h) => h.to)).toEqual(["aguardando_pagamento", "pago", "aguardando_pagamento", "pago", "agendado", "agendado", "emitido"]);

    await expect(emitCertificate({ orderId: first.id, protocol: "PRT-2", emittedAt: today }, FIN)).rejects.toThrow(/registrar a emissão/);
    await expect(cancelCertificateOrder({ orderId: first.id, reason: "Desistência tardia" }, FIN)).rejects.toThrow(/cancelar/);
  });

  it("estorno depois da emissão não mexe no pedido emitido", async () => {
    await reversePayment({ billingId: first.billingId!, reason: "Estorno depois da emissão" }, FIN);
    expect((await loadOrder(first.id)).status).toBe("emitido");
    await registerPayment({ billingId: first.billingId!, paidAt: today, amount: 170.91, method: "pix" }, FIN);
  });
});

describe("renovação e cancelamento", () => {
  let renewal: CertificateOrder;

  it("a renovação parte do emitido e não conflita com o pedido encerrado", async () => {
    renewal = await sell({ clientId: first.clientId, renewalOf: first.id }, CNPJ, "Padaria Certificada");
    expect(renewal).toMatchObject({ status: "aguardando_pagamento", renewalOf: first.id, clientId: first.clientId, price: 189.9 });
  });

  it("cancelar pela fila cancela a venda no Financeiro (contrato e cobrança) e guarda só o motivo", async () => {
    const cancelled = await cancelCertificateOrder({ orderId: renewal.id, reason: "Cliente desistiu da compra" }, FIN);
    expect(cancelled).toMatchObject({ status: "cancelado", cancelReason: "Cliente desistiu da compra" });
    const contract = await loadContract(renewal.contractId);
    expect(contract).toMatchObject({ status: "cancelado" });
    expect(contract.cancelReason).toContain(renewal.code);
    expect((await billingsOf(renewal.contractId)).map((b) => b.status)).toEqual(["cancelada"]);
    expect((await loadOrder(renewal.id)).history.filter((h) => h.to === "cancelado")).toHaveLength(1);
  });

  it("com a cobrança paga, a fila não cancela", async () => {
    const paid = await sell({ newClient: { document: CPF_2, name: `Pessoa ${RUN}` }, productId: ECPF }, CPF_2, "Pessoa Teste");
    await registerPayment({ billingId: paid.billingId!, paidAt: today, amount: 189.9, method: "pix" }, FIN);
    await expect(cancelCertificateOrder({ orderId: paid.id, reason: "Cliente desistiu" }, FIN)).rejects.toThrow(/já foi paga/);
    expect((await loadOrder(paid.id)).status).toBe("pago");
  });

  it("cancelar o contrato no Financeiro cancela o pedido junto", async () => {
    const order = await sell({ newClient: { document: CPF_3, name: `Outra Pessoa ${RUN}` } }, CPF_3, "Outra Pessoa");
    await cancelContract({ contractId: order.contractId, reason: "Venda lançada em duplicidade" }, FIN);
    expect(await loadOrder(order.id)).toMatchObject({ status: "cancelado", cancelReason: "Venda cancelada no Financeiro: Venda lançada em duplicidade" });
  });
});

describe("telas", () => {
  it("a venda paga sai das filas de trabalho de contratos do Financeiro", async () => {
    const contract = await loadContract(first.contractId);
    expect(contract.status).toBe("pago");
    expect(inContractQueueGroup(contract, "pagamento")).toBe(false);
    expect(inContractQueueGroup(contract, "abertos")).toBe(false);
    expect(inContractQueueGroup({ ...contract, saleMode: undefined }, "pagamento")).toBe(true);
  });

  it("fila, emitidos e as opções da venda", async () => {
    const admin = { id: "user_admin_teste", name: "Admin", role: "admin", departmentId: "diretoria" } as const;
    const viewer = { ...admin, permissions: resolvePermissions(admin) } as unknown as CurrentUser;
    const mine = <T extends { clientId: string }>(rows: T[]) => rows.filter((r) => clientIds.has(r.clientId));

    const queue = await getCertificatesWorkspace(viewer, "fila");
    expect(mine(queue.rows).map((r) => r.status)).toEqual(["pago"]);
    expect(queue.can).toEqual({ sell: true, schedule: true, emit: true, cancel: true });
    expect(queue.products.map((p) => p.id)).toEqual(expect.arrayContaining([A1, ECPF, SEM_PORTAL]));
    expect(queue.products.find((p) => p.id === A1)).toMatchObject({ price: 189.9, validityMonths: 12, maxDiscountPct: 10 });

    const emitted = await getCertificatesWorkspace(viewer, "emitido");
    expect(mine(emitted.rows).map((r) => [r.code, r.validUntil])).toEqual([[first.code, validityEnd(today, 12)]]);
    const cancelled = await getCertificatesWorkspace(viewer, "cancelado");
    expect(mine(cancelled.rows)).toHaveLength(2);
  });
});
