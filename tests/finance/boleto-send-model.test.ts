/** Filtro e marcação da tela «Enviar boletos»: o que os dois botões mandam é o que está visível e marcado. */
import { describe, expect, it } from "vitest";
import { chosenToSend, filterSends, numberChoices, reachedBefore, secondWaiting, suggestedNumber } from "@/components/finance/boleto-send-model";
import type { BoletoSendRow } from "@/server/finance/boleto-send";

const row = (id: string, patch: Partial<BoletoSendRow> = {}): BoletoSendRow =>
  ({ id, clientId: `cli_${id}`, client: `Cliente ${id}`, contractNumber: "CT-2026-0001", label: "Mensalidade", competence: "2027-01", dueDate: "2027-01-05", amount: 100, group: "enviar", phone: "(88) 99811-2040", ...patch }) as BoletoSendRow;

describe("tela «Enviar boletos»", () => {
  const rows = [
    row("a", { client: "Padaria São José" }),
    row("b", { client: "Mercadinho Central", phone: "(88) 98822-3344", contact: "Conceição" }),
    row("c", { client: "Farmácia Vida", competence: "2027-02" }),
    row("d", { client: "Padaria Nova", group: "enviado" }),
  ];
  const all = () => false;
  const ids = (list: BoletoSendRow[]) => list.map((r) => r.id);

  it("acha pelo nome sem acento, em qualquer ordem das palavras, e pelo celular digitado de qualquer jeito", () => {
    expect(ids(filterSends(rows, { search: "jose padaria", competence: "" }))).toEqual(["a"]);
    expect(ids(filterSends(rows, { search: "98822-3344", competence: "" }))).toEqual(["b"]);
    expect(ids(filterSends(rows, { search: "88988223344", competence: "" }))).toEqual(["b"]);
    expect(ids(filterSends(rows, { search: "não existe", competence: "" }))).toEqual([]);
    expect(ids(filterSends(rows, { search: "  ", competence: "2027-02" }))).toEqual(["c"]);
  });

  it("manda só o que está a enviar e marcado: o desmarcado e o já enviado ficam de fora", () => {
    expect(ids(chosenToSend(rows, all))).toEqual(["a", "b", "c"]);
    expect(ids(chosenToSend(rows, (id) => id === "b"))).toEqual(["a", "c"]);
    expect(ids(chosenToSend(filterSends(rows, { search: "padaria", competence: "" }), all))).toEqual(["a"]);
  });

  describe("outro número", () => {
    const main = { to: "5588998112040", phone: "(88) 99811-2040", who: "Ana" };
    const second = { to: "5588982150036", phone: "(88) 98215-0036", who: "Segundo WhatsApp", second: true as const };
    const sent = (patch: Partial<BoletoSendRow> = {}) => row("x", { group: "enviado", status: "lida", to: main.to, numbers: [main, second], ...patch });

    it("sugere o segundo WhatsApp que ainda não recebeu e diz o que houve em cada número", () => {
      expect(suggestedNumber(sent())).toBe(second.to);
      expect(numberChoices(sent()).map((c) => c.label)).toEqual(["(88) 99811-2040 · Ana · lido", "(88) 98215-0036 · Segundo WhatsApp"]);
      expect(suggestedNumber(sent({ numbers: [main] }))).toBe("");
      expect(suggestedNumber(sent({ to: second.to, before: [{ to: main.to, status: "lida", at: "" }] }))).toBe("");
    });

    it("«Marcar quem tem segundo WhatsApp» deixa de fora quem já recebeu nele", () => {
      const done = { ...sent({ to: second.to }), id: "feito" };
      expect(ids(secondWaiting([sent(), done, sent({ group: "fila" }), sent({ numbers: [main] })]))).toEqual(["x"]);
    });

    it("falha do segundo número não apaga que o primeiro recebeu", () => {
      expect(reachedBefore(sent({ group: "falha", status: "falha", before: [{ to: main.to, status: "lida", at: "" }] }))).toBe(true);
      expect(reachedBefore(sent({ group: "falha", status: "falha" }))).toBe(false);
    });
  });
});
