/**
 * Carnê (src/domain/carne.ts e src/server/finance/carne*.ts): quais mensalidades viram folha, a situação dos carnês do
 * contrato e o PDF (capa e boletos, 3 por folha A4). A gravação está em carne.dbtest.ts.
 */
import { describe, expect, it } from "vitest";
import type { BoletoPrintModel } from "@/domain/boleto-print";
import { CARNE_DEFAULT_MONTHS, CARNE_MAX_MONTHS, carnesOf } from "@/domain/carne";
import type { Billing, Contract } from "@/domain/types";
import { planCarne, type CarnePlan } from "@/server/finance/carne";
import { renderCarnePdf } from "@/server/finance/carne-pdf";
import { carneSchema } from "@/server/finance/schemas";

const TODAY = "2026-12-31";
const contract = (over: Partial<Contract> = {}) => ({ id: "ct", clientId: "cl", number: "CT-2026-0001", status: "liberado", recurrence: "mensal", monthlyTotal: 100, billingDay: 5, termMonths: 0, items: [], ...over }) as unknown as Contract;
const BOLETO = { provider: "bradesco", externalId: "1", boleto: { nossoNumero: "1", linhaDigitavel: "1", codigoBarras: "1" } };
const month = (n: number, over: Partial<Billing> = {}) => ({ id: `b${n}`, type: "mensalidade", installment: n, status: "aberta", chargeStatus: "emissao_agendada", amount: 100, dueDate: `2027-${String(n).padStart(2, "0")}-05T12:00:00.000Z`, ...over }) as unknown as Billing;
const plan = (c: Contract, b: Billing[], input: { months: number; start?: number }) => planCarne(c, b, input, TODAY, Date.parse(`${TODAY}T12:00:00Z`)) as CarnePlan;
const problem = (c: Contract, b: Billing[]) => (planCarne(c, b, { months: 6 }, TODAY, 0) as { problem: string }).problem;

describe("Folhas do carnê", () => {
  it("usa as que já existem, aproveita o boleto emitido e completa os meses que faltam", () => {
    const p = plan(contract(), [month(1, BOLETO), month(2), month(3)], { months: 6 });
    expect(p.sheets.map((s) => s.dueDate.slice(0, 10))).toEqual(["2027-01-05", "2027-02-05", "2027-03-05", "2027-04-05", "2027-05-05", "2027-06-05"]);
    expect(p.sheets.map((s) => s.ready)).toEqual([true, false, false, false, false, false]);
    expect(p.toCreate).toBe(3);
  });

  it("começa pela parcela escolhida e pula paga, cancelada e vencida", () => {
    const late = month(0, { id: "velha", installment: 0, dueDate: "2026-12-05T12:00:00.000Z" });
    expect(plan(contract(), [late, month(1, { status: "paga" }), month(2), month(3)], { months: 2 }).sheets.map((s) => s.installment)).toEqual([2, 3]);
    const p = plan(contract(), [month(1), month(2), month(3)], { months: 3, start: 2 });
    expect(p.sheets.map((s) => s.installment)).toEqual([2, 3, 4]);
    expect(p.starts.map((s) => s.installment)).toEqual([1, 2, 3]);
  });

  it("contrato com prazo fixo para no fim dele; o que renova sozinho segue", () => {
    const months = [month(1), month(2), month(3)];
    expect(plan(contract({ termMonths: 4 }), months, { months: 12 }).sheets).toHaveLength(4);
    expect(plan(contract({ termMonths: 4, autoRenew: true }), months, { months: 12 }).sheets).toHaveLength(12);
  });

  it("diz por que uma folha não entra", () => {
    const p = plan(contract(), [month(1, { provider: "manual", boleto: { linhaDigitavel: "1" } }), month(2, { ...BOLETO, emissionProblems: ["valor"] }), month(3, { emissionUncertain: true })], { months: 3 });
    expect(p.sheets[0].problem).toContain("à mão");
    expect(p.sheets[1].problem).toContain("a conferir");
    expect(p.sheets[2].problem).toBeTruthy();
  });

  it("recusa contrato cancelado, sem mensalidade todo mês, sem cobranças ou não liberado", () => {
    expect(problem(contract({ status: "cancelado" }), [month(1)])).toContain("cancelado");
    expect(problem(contract({ recurrence: "anual" }), [month(1)])).toContain("todo mês");
    expect(problem(contract(), [])).toContain("Gere as cobranças");
    expect(problem(contract({ status: "aguardando_assinatura" }), [month(1)])).toContain("liberado");
  });

  it("padrão de 6 meses e até 24", () => {
    expect(CARNE_DEFAULT_MONTHS).toBe(6);
    expect(carneSchema.safeParse({ contractId: "ct", months: CARNE_MAX_MONTHS }).success).toBe(true);
    expect(carneSchema.safeParse({ contractId: "ct", months: CARNE_MAX_MONTHS + 1 }).success).toBe(false);
  });
});

describe("Carnês do contrato", () => {
  const mark = (id: string, sheet: number, at: string) => ({ carne: { id, sheet, total: 2, at, by: "u" } });
  it("conta o que falta, o que foi pago e as folhas a recolher; o carnê todo refeito some", () => {
    const [v] = carnesOf([month(1, { ...mark("a", 1, "1"), status: "paga" }), month(2, mark("a", 2, "1")), month(3, { ...mark("a", 3, "1"), status: "cancelada" })]);
    expect(v).toMatchObject({ id: "a", open: ["b2"], missing: ["b2"], paid: 1, cancelled: 1 });
    expect(carnesOf([month(1, { ...mark("a", 1, "1"), status: "cancelada" }), month(2, mark("b", 1, "2"))]).map((c) => c.id)).toEqual(["b"]);
    expect(carnesOf([month(1, { ...mark("a", 1, "1"), status: "cancelada" })])).toHaveLength(1);
    expect(carnesOf([month(1, { ...mark("a", 1, "1"), status: "paga" })])).toEqual([]);
  });
});

const MODEL: BoletoPrintModel = {
  bank: { name: "Bradesco", code: "237-2" },
  linhaDigitavel: "23793.86101 94657.689587 14004.100005 1 99270000005000",
  codigoBarras: "23791992700000050003861094657689581400410000",
  dueDate: "05/01/2027",
  amount: "R$ 1.150,00",
  paymentPlace: "Pagável em qualquer banco ou correspondente bancário",
  beneficiary: { name: "EMPRESA DE TESTE SERVICOS ADMINISTRATIVOS LTDA", document: "11.222.333/0001-81", address: "Rua Exemplo do Nome Comprido, 1000, Centro, Juazeiro do Norte/CE, CEP 63010-000" },
  agencyAccount: "3861 / 0041000",
  nossoNumero: "09/46576895814-4",
  documentNumber: "CT20260001M001",
  documentDate: "31/12/2026",
  processingDate: "31/12/2026",
  species: "DS",
  accept: "N",
  wallet: "09",
  currency: "R$",
  instructions: ["Após o vencimento, cobrar multa de 2,00% e juros de 1,00% ao mês.", "Não receber após 30 dias do vencimento."],
  description: "Mensalidade 1 · contrato CT-2026-0001",
  payer: { name: "CLIENTE DE EXEMPLO COM NOME BEM COMPRIDO COMERCIO E SERVICOS LTDA", document: "11.222.333/0001-81", address: "Rua das Flores, 10 · Sala 2 · Centro · Crato/CE · CEP 63100-000" },
  pixCopiaECola: `00020101021226850014br.gov.bcb.pix2563qrpix.bradesco.com.br/qr/v2/cobv/${"a1b2c3d4".repeat(4)}5204000053039865802BR5918EMPRESA TESTE LTDA6017JUAZEIRO DO NORTE62070503***6304ABCD`,
};

describe("PDF do carnê", () => {
  const pages = async (n: number) => {
    const pdf = await renderCarnePdf({ contractNumber: "CT-2026-0001", sheets: Array.from({ length: n }, (_, i) => ({ model: { ...MODEL, dueDate: `05/${String((i % 12) + 1).padStart(2, "0")}/${2027 + Math.floor(i / 12)}` }, sheet: i + 1, total: n })) });
    if (process.env.CARNE_PDF) (await import("node:fs")).writeFileSync(`${process.env.CARNE_PDF}/carne-${n}.pdf`, pdf);
    return pdf.toString("latin1").match(/\/Type \/Page\b/g)!.length;
  };
  it("capa mais 3 tiras por folha A4", async () => {
    expect(await pages(2)).toBe(1);
    expect(await pages(6)).toBe(3);
    expect(await pages(24)).toBe(9);
  });
});
