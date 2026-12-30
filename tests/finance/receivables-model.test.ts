/** Busca da lista «Por cliente» em Contas a Receber: o que vai para o navegador e o que cada palavra acha. */
import { describe, expect, it } from "vitest";
import { buildReceivablesIndex, searchReceivables, searchWords, toReceivableClientRows, type ReceivableClientRow, type ReceivablesSearchOptions } from "@/components/finance/receivables-model";
import type { ReceivableClient } from "@/server/finance/queries";

const client = (id: string, patch: Partial<ReceivableClient> = {}): ReceivableClient => ({
  clientId: id,
  clientName: `Cliente ${id}`,
  open: 0,
  overdue: 0,
  overdueCount: 0,
  openCount: 0,
  oldestOverdueDays: 0,
  buckets: {},
  boletoIssued: 0,
  boletoMissing: 0,
  ...patch,
});

const FULL: ReceivablesSearchOptions = { hidden: false, boletoView: true };
const find = (rows: ReceivableClientRow[], search: string, options: ReceivablesSearchOptions = FULL) => searchReceivables(buildReceivablesIndex(rows, options), search).map((r) => r.clientId);

const aging: ReceivableClient[] = [
  client("a", { clientName: "ZULENE MARIA SILVA DO CARMO", legalName: "Zulene Maria Silva do Carmo", document: "123.456.789-09", open: 350, openCount: 1, nextDueDate: "2027-01-15T15:00:00.000Z" }),
  client("b", {
    clientName: "LARYSSA SIDRIM JOIAS LTDA - GRÉCIA",
    legalName: "Laryssa Sidrim Joias Ltda",
    document: "12.345.678/0001-90",
    overdue: 1234.56,
    overdueCount: 2,
    oldestOverdueDays: 40,
    buckets: { vencida_31_60: 1234.56 },
    boletoIssued: 1,
    boletoMissing: 11,
    oldestOverdue: { id: "bil_1", type: "mensalidade", installment: 1, amount: 617.28, dueDate: "2026-11-20", status: "vencida", boleto: { digitableLine: "23790000000000000000000000000000000000000000000" } } as ReceivableClient["oldestOverdue"],
  }),
  client("c", { clientName: "Padaria São José", legalName: "Panificadora Sao Jose Ltda", document: "98765432000110", open: 89.9, openCount: 1, boletoIssued: 2 }),
];
const rows = toReceivableClientRows(aging, true);

describe("Contas a Receber › «Por cliente»: o que vai para o navegador", () => {
  it("leva só o que a lista mostra, mais a razão social e os números do CPF/CNPJ para a busca", () => {
    const b = rows.find((r) => r.clientId === "b")!;
    expect(b).toEqual({
      clientId: "b",
      clientName: "LARYSSA SIDRIM JOIAS LTDA - GRÉCIA",
      legalName: "Laryssa Sidrim Joias Ltda",
      documentDigits: "12345678000190",
      open: 0,
      overdue: 1234.56,
      overdueCount: 2,
      openCount: 0,
      nextDueDate: undefined,
      boletoIssued: 1,
      boletoMissing: 11,
    });
    // A cobrança vencida mais antiga (boleto, PIX) e as faixas do aging não saem do servidor por esta lista.
    expect(Object.keys(b)).not.toContain("oldestOverdue");
    expect(Object.keys(b)).not.toContain("buckets");
  });

  it("razão social igual ao nome (sem contar maiúsculas e acentos) não é repetida", () => {
    expect(rows.find((r) => r.clientId === "a")!.legalName).toBeUndefined();
  });

  it("sem a permissão de ver o boleto, as contagens de boleto saem zeradas", () => {
    const b = toReceivableClientRows(aging, false).find((r) => r.clientId === "b")!;
    expect([b.boletoIssued, b.boletoMissing]).toEqual([0, 0]);
  });
});

describe("Contas a Receber › «Por cliente»: a busca", () => {
  it("busca vazia (ou só espaços) mostra todos, na ordem da lista", () => {
    expect(find(rows, "")).toEqual(["a", "b", "c"]);
    expect(find(rows, "   ")).toEqual(["a", "b", "c"]);
  });

  it("acha pelo nome sem acento, sem maiúsculas e com as palavras em qualquer ordem", () => {
    expect(find(rows, "grecia")).toEqual(["b"]);
    expect(find(rows, "José padaria")).toEqual(["c"]);
    expect(find(rows, "carmo zulene")).toEqual(["a"]);
    expect(find(rows, "não existe")).toEqual([]);
  });

  it("acha pela razão social, que não aparece na linha", () => {
    expect(find(rows, "panificadora")).toEqual(["c"]);
  });

  it("acha pelo CPF/CNPJ com ou sem pontuação, a partir de 4 dígitos", () => {
    expect(find(rows, "12345678000190")).toEqual(["b"]);
    expect(find(rows, "12.345.678/0001-90")).toEqual(["b"]);
    expect(find(rows, "123.456.789-09")).toEqual(["a"]);
    expect(find(rows, "9876")).toEqual(["c"]);
    expect(find(rows, "987")).toEqual([]);
  });

  it("acha pelo valor do jeito que se digita: com ou sem R$, com ou sem o ponto do milhar", () => {
    expect(find(rows, "1.234,56")).toEqual(["b"]);
    expect(find(rows, "1234,56")).toEqual(["b"]);
    expect(find(rows, "R$ 1.234,56")).toEqual(["b"]);
    expect(find(rows, "R$350")).toEqual(["a"]);
    expect(find(rows, "89,90")).toEqual(["c"]);
  });

  it("acha pela data do próximo vencimento", () => {
    expect(find(rows, "15/01")).toEqual(["a"]);
    expect(find(rows, "15/01/2027")).toEqual(["a"]);
  });

  it("acha pela situação: vencido, a vencer, emitido e sem boleto", () => {
    expect(find(rows, "vencido")).toEqual(["b"]);
    expect(find(rows, "inadimplente")).toEqual(["b"]);
    expect(find(rows, "a vencer")).toEqual(["a", "c"]);
    expect(find(rows, "sem boleto")).toEqual(["b"]);
    expect(find(rows, "emitido")).toEqual(["b", "c"]);
    expect(find(rows, "joias vencido")).toEqual(["b"]);
    expect(find(rows, "joias a vencer")).toEqual([]);
  });

  it("sem «Visualizar valores» a busca não usa valor nenhum (nem se algum chegasse)", () => {
    expect(find(rows, "350", { hidden: true, boletoView: true })).toEqual([]);
    expect(find(rows, "1.234,56", { hidden: true, boletoView: true })).toEqual([]);
    expect(find(rows, "zulene", { hidden: true, boletoView: true })).toEqual(["a"]);
  });

  it("sem a permissão de ver o boleto, «emitido» e «sem boleto» não acham ninguém", () => {
    expect(find(rows, "sem boleto", { hidden: false, boletoView: false })).toEqual([]);
    expect(find(rows, "emitido", { hidden: false, boletoView: false })).toEqual([]);
  });

  it("separa as palavras sem acento e tira o R$", () => {
    expect(searchWords("  R$ 1.234,56  Grécia ")).toEqual(["1.234,56", "grecia"]);
  });
});
