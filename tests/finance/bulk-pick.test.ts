/**
 * Barra de «Emitir no banco» da tela Cobranças (regras puras): quem pode ser marcado, quem o botão rápido marca e o que
 * fica travado (cadastro incompleto e recusa do banco), para uma rodada não voltar sempre aos mesmos clientes.
 */
import { describe, expect, it } from "vitest";
import { BULK_LIMIT } from "@/domain/billing-emission";
import { pickForEmission, quickPickLabel, splitLeftOut, type EmissionRow } from "@/components/finance/bulk-pick";
import { parseBillingFilters } from "@/server/finance/queries";

const LEAD = 20;
const row = (id: string, patch: Partial<EmissionRow> = {}): EmissionRow => ({ id, clientId: `cli_${id}`, status: "aberta", amount: 200, chargeStatus: "aguardando_emissao_manual", daysToDue: 7, ...patch });
const incomplete = (id: string, patch: Partial<EmissionRow> = {}) => row(id, { bankCheck: { billing: [], clientMissing: ["logradouro"] }, ...patch });

describe("quem entra na emissão em lote", () => {
  it("o botão rápido marca só as prontas da janela, na ordem da lista", () => {
    const pick = pickForEmission([row("a"), incomplete("b"), row("c", { daysToDue: LEAD }), row("d", { daysToDue: LEAD + 1 }), row("e", { status: "paga" }), row("f", { externalId: "123" })], LEAD);
    expect(pick.ready).toEqual(["a", "c"]);
    // A que vence depois da janela ainda pode ser marcada à mão; a paga e a que já tem boleto, não.
    expect(pick.selectable).toEqual(["a", "c", "d"]);
  });

  it("cadastro incompleto não pode ser marcado e conta por cliente, não por cobrança", () => {
    const pick = pickForEmission([incomplete("jan", { clientId: "x" }), incomplete("fev", { clientId: "x", daysToDue: 38 }), incomplete("outro"), row("ok")], LEAD);
    expect(pick.selectable).toEqual(["ok"]);
    expect(pick.incompleteClients).toBe(2);
  });

  it("problema da própria cobrança (vence hoje) também tira da marcação, sem contar como cadastro incompleto", () => {
    const pick = pickForEmission([row("hoje", { daysToDue: 0, bankCheck: { billing: ["O vencimento precisa ser depois de hoje"], clientMissing: [] } })], LEAD);
    expect(pick).toEqual({ selectable: [], ready: [], automatic: [], schedulable: [], refused: [], incompleteClients: 0 });
  });

  it("vencida ou de hoje nunca é «pronta», mesmo sem a conferência", () => {
    expect(pickForEmission([row("hoje", { daysToDue: 0 }), row("ontem", { status: "vencida", daysToDue: -1 })], LEAD).ready).toEqual([]);
  });

  it("recusada pelo banco fica fora do botão rápido, mas pode ser marcada", () => {
    const pick = pickForEmission([row("recusada", { emissionError: "CEP inválido" }), row("nova")], LEAD);
    expect(pick.ready).toEqual(["nova"]);
    expect(pick.refused).toEqual(["recusada"]);
    expect(pick.selectable).toEqual(["recusada", "nova"]);
  });
});

describe("«Voltar para a emissão automática» em rodadas", () => {
  it("a que já está na rotina vai para o fim da fila: a rodada seguinte marca outras", () => {
    const automatic = Array.from({ length: BULK_LIMIT }, (_, i) => row(`rotina${i}`, { chargeStatus: "emissao_agendada" }));
    const pick = pickForEmission([...automatic, row("nova1"), row("nova2")], LEAD);
    expect(pick.ready.slice(0, 3)).toEqual(["nova1", "nova2", "rotina0"]);
    expect(pick.ready).toHaveLength(BULK_LIMIT + 2);
    expect(pick.automatic).toHaveLength(BULK_LIMIT);
    expect(pick.schedulable).toEqual(["nova1", "nova2"]);
  });

  it("só volta a que espera emissão manual e vence depois de amanhã; recusada pelo banco, não", () => {
    const pick = pickForEmission([row("amanha", { daysToDue: 1 }), row("depois", { daysToDue: 2 }), row("longe", { daysToDue: 90 }), row("recusada", { emissionError: "CEP inválido" }), incomplete("sem_rua")], LEAD);
    expect(pick.schedulable).toEqual(["depois", "longe"]);
  });
});

describe("quem a pessoa desmarcou", () => {
  it("não volta nas próximas rodadas e abre lugar para as seguintes, na ordem", () => {
    const all = Array.from({ length: BULK_LIMIT + 5 }, (_, i) => `b${i}`);
    const { ids, out } = splitLeftOut(all, (id) => id === "b3" || id === "b7");
    expect(out).toEqual(["b3", "b7"]);
    expect(ids.slice(0, BULK_LIMIT)).toHaveLength(BULK_LIMIT);
    expect(ids).not.toContain("b3");
    expect(ids[BULK_LIMIT - 1]).toBe(`b${BULK_LIMIT + 1}`);
  });
});

describe("texto do botão rápido", () => {
  it.each([
    [1, "Marcar 1 pronta"],
    [40, "Marcar 40 prontas"],
    [BULK_LIMIT, `Marcar ${BULK_LIMIT} prontas`],
    [497, `Marcar ${BULK_LIMIT} prontas (de 497)`],
    [1076, `Marcar ${BULK_LIMIT} prontas (de 1.076)`],
  ])("%i", (total, label) => {
    expect(quickPickLabel("Marcar", "pronta", total)).toBe(label);
  });
});

it("filtro «Boleto» da tela: aceita o que falta no cadastro e o recusado; valor desconhecido na URL é ignorado", () => {
  expect(parseBillingFilters({ boleto: "falta_dado" }).boleto).toBe("falta_dado");
  expect(parseBillingFilters({ boleto: "recusado" }).boleto).toBe("recusado");
  expect(parseBillingFilters({ boleto: "sem_boleto" }).boleto).toBe("sem_boleto");
  expect(parseBillingFilters({ boleto: "outro" }).boleto).toBeUndefined();
});
