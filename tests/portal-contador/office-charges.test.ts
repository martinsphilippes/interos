/** Cobrança: chave Pix, código copia e cola, o que o cliente vê e a mensagem (src/domain/partners/office-charges.ts). Puro. */
import { describe, expect, it } from "vitest";
import { billOf, chargeItems, chargeMessage, chargeView, normalizePixKey, pixCode, pixKeyOptions, pixKeyText, pixProblem, type BillContext } from "@/domain/partners/office-charges";
import type { FinanceEntry, OfficePix } from "@/domain/partners/office-finance";
import { crc16, parsePayCode } from "@/domain/partners/pay-code";

const TODAY = "2026-12-28";
const pix: OfficePix = { kind: "cnpj", key: "11222333000181", name: "Escritório São João Contabilidade", city: "Juazeiro do Norte", updatedAt: "", updatedByName: "Ana" };
const item = (over: Partial<FinanceEntry> = {}): FinanceEntry => ({
  organizationId: "org",
  createdAt: "",
  updatedAt: "",
  id: "e1",
  officeId: "A",
  kind: "receber",
  description: "Honorários de 11/2026",
  category: "honorarios",
  competence: "2026-11",
  clientId: "c1",
  amount: 500,
  dueDate: "2026-12-10",
  dueMonth: "2026-12",
  status: "aberto",
  open: true,
  log: [],
  ...over,
});
/** Campos do BR Code: id (2), tamanho (2) e valor. */
const fields = (code: string) => {
  const out: Record<string, string> = {};
  for (let i = 0; i < code.length; ) {
    const size = Number(code.slice(i + 2, i + 4));
    out[code.slice(i, i + 2)] = code.slice(i + 4, i + 4 + size);
    i += 4 + size;
  }
  return out;
};

describe("chave Pix", () => {
  it("guarda a chave como o Pix a registra", () => {
    expect(normalizePixKey("cnpj", "11.222.333/0001-81")).toBe("11222333000181");
    expect(normalizePixKey("cpf", "529.982.247-25")).toBe("52998224725");
    expect(normalizePixKey("email", " Fin@Escritorio.com.br ")).toBe("fin@escritorio.com.br");
    expect(["(88) 99999-0000", "88999990000", "+55 88 99999-0000"].map((v) => normalizePixKey("telefone", v))).toEqual(Array(3).fill("+5588999990000"));
    expect(normalizePixKey("aleatoria", "123E4567-E89B-12D3-A456-426655440000")).toBe("123e4567-e89b-12d3-a456-426655440000");
  });
  it("recusa a chave que não é do tipo escolhido", () => {
    // 11 números: celular ou CPF. Por isso o tipo é escolhido, e cada um confere o seu.
    expect([normalizePixKey("cpf", "88999990000"), normalizePixKey("telefone", "52998224725"), normalizePixKey("cnpj", "52998224725"), normalizePixKey("cpf", "11222333000181"), normalizePixKey("telefone", "8833334444"), normalizePixKey("email", "x@y"), normalizePixKey("aleatoria", "123")]).toEqual(Array(7).fill(null));
    expect(pixProblem({ ...pix, key: "1" })).toBe("Confira a chave: não é um CNPJ válido.");
    expect(pixProblem({ ...pix, kind: "telefone", key: "1" })).toBe("Informe o celular com DDD.");
    expect(pixProblem({ ...pix, name: " @ " })).toBe("Informe o nome de quem recebe.");
    expect(pixProblem({ ...pix, city: "" })).toBe("Informe a cidade.");
    expect(pixProblem(pix)).toBeNull();
  });
  it("e-mail com acento, espaço, aspas ou domínio pela metade não é chave: o pagamento não chegaria", () => {
    const key = (raw: string) => normalizePixKey("email", raw);
    expect(["joão@alfa.com.br", "pix @alfa.com.br", "pix@alfa", "“pix@alfa.com.br”", "pix@alfa.com.br;outro@x.com", "pix@alfa.com.br.", "pix@-alfa.com.br", "pix@alfa..br", `${"a".repeat(69)}@b.com.br`].map(key)).toEqual(Array(9).fill(null));
    expect(["Financeiro+Pix@Alfa.com.br", "a@b.co", "fin_1.pix@minha-conta.net.br"].map(key)).toEqual(["financeiro+pix@alfa.com.br", "a@b.co", "fin_1.pix@minha-conta.net.br"]);
  });
  it("reconhece o tipo sozinho; só pergunta quando o número serve como CPF e como celular", () => {
    const kinds = (raw: string) => pixKeyOptions(raw).map((o) => o.kind);
    expect([kinds("11.222.333/0001-81"), kinds("529.982.247-25"), kinds("a@b.com"), kinds("(88) 99999-0000"), kinds("123e4567-e89b-12d3-a456-426655440000"), kinds("abc")]).toEqual([["cnpj"], ["cpf"], ["email"], ["telefone"], ["aleatoria"], []]);
    expect(kinds("11987654374")).toEqual(["cpf", "telefone"]);
  });
  it("mostra a chave como se lê", () => {
    expect([pixKeyText(pix), pixKeyText({ kind: "telefone", key: "+5588999990000" }), pixKeyText({ kind: "email", key: "a@b.com" })]).toEqual(["11.222.333/0001-81", "(88) 99999-0000", "a@b.com"]);
  });
});

describe("Pix copia e cola", () => {
  it("confere com o exemplo do manual do Banco Central", () => {
    const code = pixCode({ key: "123e4567-e12b-12d1-a456-426655440000", name: "Fulano de Tal", city: "BRASILIA" }, { amount: 1 });
    // O exemplo não traz valor: sem o campo 54, os dois são iguais até o CRC, que o manual publica como 1D3D.
    const semValor = `${code.replace("54041.00", "").slice(0, -4)}`;
    expect(semValor).toBe("00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***6304");
    expect(crc16(semValor)).toBe("1D3D");
  });
  it("leva chave, valor, texto e identificação, sem acento e no tamanho do padrão", () => {
    const code = pixCode(pix, { amount: 1234.5, text: "Honorários de 11/2026", tag: "HON112026Padaria São João Ltda" });
    const f = fields(code);
    expect(fields(f["26"])).toEqual({ "00": "br.gov.bcb.pix", "01": "11222333000181", "02": "Honorarios de 11/2026" });
    expect([f["54"], f["58"], f["59"], f["60"], fields(f["62"])["05"]]).toEqual(["1234.50", "BR", "Escritorio Sao Joao Conta", "Juazeiro do Nor", "HON112026PADARIASAOJOAOLT"]);
    expect(/^[\x20-\x7e]+$/.test(code)).toBe(true);
    expect(parsePayCode(code, TODAY)).toMatchObject({ kind: "pix", code, amount: 1234.5 });
  });
  it("chave no tamanho máximo deixa o texto de fora; o bloco nunca passa de 99", () => {
    const longest = `${"a".repeat(65)}@email.com.br`;
    expect(longest).toHaveLength(78);
    for (const key of [longest.slice(1), "a@b.com", "+5588999990000"]) {
      const account = fields(pixCode({ ...pix, key }, { amount: 1, text: "Honorários ".repeat(20) }))["26"];
      expect(account.length).toBeLessThanOrEqual(99);
      expect(fields(account)["01"]).toBe(key);
    }
    expect(fields(fields(pixCode({ ...pix, key: longest.slice(1) }, { amount: 1, text: "x" }))["26"])["02"]).toBeUndefined();
  });
});

describe("o que o cliente vê", () => {
  const entries = [
    item({ id: "far", dueDate: "2027-02-10" }),
    item({ id: "jan", description: "Honorários de 12/2026", competence: "2026-12", dueDate: "2027-01-10" }),
    item(),
    item({ id: "other", clientId: "c2" }),
    item({ id: "bill", kind: "pagar" }),
    item({ id: "paid", status: "pago", open: false }),
  ];
  const items = chargeItems(entries, "c1", TODAY);
  it("só o que ele deve e vence logo, do mais antigo ao mais novo", () => {
    expect(items.map((e) => e.id)).toEqual(["e1", "jan"]);
  });
  const view = (list: FinanceEntry[], over: Partial<BillContext> = {}) => chargeView(list, { clientName: "Padaria", pix, today: TODAY, ...over });
  const told = { at: "2026-12-12T13:00:00.000Z", byName: "Joana" };
  it("o atrasado vem primeiro e sozinho no total; o que ainda vai vencer fica à parte", () => {
    const { now, later, all } = view([items[0], item({ id: "b", amount: 30.1 }), { ...items[1], told: { ...told, denied: true } }]);
    expect(now.map((b) => [b.id, b.state, b.stateText, parsePayCode(b.pix!, TODAY)?.amount])).toEqual([["e1", "vencida", "Venceu em 10/12", 500], ["b", "vencida", "Venceu em 10/12", 30.1]]);
    expect(later.map((b) => [b.id, b.state, b.stateText, b.denied])).toEqual([["jan", "a_vencer", "Vence em 10/01", true]]);
    expect([all!.ids, all!.amount, parsePayCode(all!.pix!, TODAY)?.amount]).toEqual([["e1", "b"], 530.1, 530.1]);
  });
  it("em dia, as próximas é que se pagam; com uma conta só, não há total; sem chave, não há Pix", () => {
    const next = view([item({ id: "a", dueDate: TODAY }), items[1]]);
    expect([next.now.map((b) => b.stateText), next.later, next.all?.amount]).toEqual([["Vence hoje", "Vence em 10/01"], [], 1000]);
    expect(view(items).all).toBeUndefined();
    const noKey = view([items[0], item({ id: "b" })], { pix: undefined });
    expect([noKey.now[0].pix, noKey.all]).toEqual([undefined, { ids: ["e1", "b"], amount: 1000, pix: undefined }]);
  });
  it("o que ele avisou que pagou aparece, mas não entra no total nem leva Pix: não paga duas vezes", () => {
    const { now, checking, all } = view([items[0], item({ id: "avisada", told }), item({ id: "b", amount: 30 })]);
    expect([now.map((b) => b.id), all?.amount]).toEqual([["e1", "b"], 530]);
    expect(checking).toEqual([{ id: "avisada", title: "Honorários de 11/2026", amount: 500, dueDate: "2026-12-10", state: "conferindo", stateText: "Pagamento avisado em 12/12" }]);
    expect(view([{ ...items[0], told }])).toMatchObject({ now: [], later: [], all: undefined, checking: [{ id: "e1" }] });
  });
  it("vencimento no fim de semana ainda não é atraso: vale até o dia útil seguinte, no link e na mensagem", () => {
    const saturday = item({ dueDate: "2026-12-26" });
    for (const [today, state, text] of [["2026-12-25", "a_vencer", "Vence amanhã"], ["2026-12-27", "a_vencer", "Vence amanhã"], ["2026-12-28", "hoje", "Vence hoje"], ["2026-12-29", "vencida", "Venceu em 26/12"]])
      expect(view([saturday], { today }).now.map((b) => [b.state, b.stateText]), today).toEqual([[state, text]]);
    expect(chargeMessage({ officeName: "São João", items: [saturday], today: "2026-12-28" })).toContain("vence hoje");
  });
  it("paga mostra o que foi pago e o dia", () => {
    expect(billOf(item({ status: "pago", open: false, paidOn: "2026-12-12", paidAmount: 510 }), { clientName: "Padaria", pix, today: TODAY })).toEqual({ id: "e1", title: "Honorários de 11/2026", amount: 510, dueDate: "2026-12-10", state: "paga", stateText: "Paga em 12/12" });
  });
});

describe("mensagem", () => {
  const text = (items: FinanceEntry[], over = {}) => chargeMessage({ officeName: "São João", contactName: " Maria Silva", items, url: "https://x/cobranca/t", today: TODAY, ...over }).replace(/\u00a0/g, " ");
  it("atrasada: diz o que falta, como pagar e pede o comprovante", () => {
    expect(text([item()])).toBe(
      ["Olá, Maria! Aqui é do escritório São João.", "", "Ainda não identificamos este pagamento:", "• Honorários de 11/2026: R$ 500,00, venceu em 10/12/2026", "", "Para pagar com Pix:", "https://x/cobranca/t", "", "Se já pagou, mande o comprovante por aqui, por favor."].join("\n"),
    );
  });
  it("atrasadas e a que ainda vai vencer: não cobra como atrasado o que está em dia", () => {
    const three = [item({ description: "Honorários de 10/2026", dueDate: "2026-11-10" }), item(), item({ description: "Honorários de 12/2026", dueDate: "2027-01-10" })];
    expect(text(three, { url: undefined })).toBe(
      ["Olá, Maria! Aqui é do escritório São João.", "", "Ainda não identificamos estes pagamentos:", "• Honorários de 10/2026: R$ 500,00, venceu em 10/11/2026", "• Honorários de 11/2026: R$ 500,00, venceu em 10/12/2026", "Total: R$ 1.000,00", "", "Ainda vai vencer:", "• Honorários de 12/2026: R$ 500,00, vence em 10/01/2027", "", "Se já pagou, mande o comprovante por aqui, por favor."].join("\n"),
    );
  });
  it("em dia, várias contas e sem Pix cadastrado", () => {
    const two = [item({ dueDate: TODAY }), item({ dueDate: "2027-01-10", amount: 0.5 })];
    expect(text(two, { contactName: undefined, url: undefined })).toBe(["Olá! Aqui é do escritório São João.", "", "Estas são as próximas contas:", "• Honorários de 11/2026: R$ 500,00, vence hoje", "• Honorários de 11/2026: R$ 0,50, vence em 10/01/2027", "Total: R$ 500,50"].join("\n"));
  });
  it("parcela diz qual é, na mensagem, na página e no Pix", () => {
    const part = item({ description: "Abertura de empresa", installment: { group: "g", n: 2, of: 3 } });
    expect(text([part])).toContain("• Abertura de empresa (2/3): R$ 500,00");
    const [line] = chargeView([part], { clientName: "Padaria", pix, today: TODAY }).now;
    expect([line.title, fields(fields(line.pix!)["26"])["02"]]).toEqual(["Abertura de empresa (2/3)", "Abertura de empresa 2/3"]);
  });
  it("muitas contas: resume e soma todas", () => {
    const message = text(Array.from({ length: 9 }, () => item({ amount: 10 })));
    expect(message.match(/• /g)).toHaveLength(7);
    expect(message).toContain("• e mais 3");
    expect(message).toContain("Total: R$ 90,00");
  });
});
