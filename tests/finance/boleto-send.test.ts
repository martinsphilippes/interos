/** Envio dos boletos pelo WhatsApp em lote: quem recebe, o que impede, os textos, os modelos, o limite e as recusas. */
import { describe, expect, it } from "vitest";
import { billingContacts, billingMobile } from "@/domain/billing-recipient";
import {
  advancedStatus,
  boletoPayerName,
  boletoSendBlock,
  boletoSubject,
  boletoTemplateBody,
  boletoTemplateParams,
  currentSend,
  dailyRoom,
  daysToSend,
  deviceBoletoText,
  deviceSendLinks,
  inSendHours,
  nextBoletoTemplateName,
  parseMessagingLimit,
  PREPARED_STALE_MS,
  refusalKind,
  SAMPLE_BILLING,
  SAMPLE_BOLETO_LINE,
  SAMPLE_CLIENT,
  sendableBoletoTemplate,
  sendGroup,
  sendInProgressOrDone,
  boletoLineDigits,
  type SendCheckInput,
} from "@/domain/boleto-send";
import { linhaDigitavelToBarcode } from "@/domain/bradesco-cobranca";
import { mobileDigits } from "@/domain/phone";
import type { BillingBoletoSend, MessageTemplate } from "@/domain/types";

const NOW = Date.parse("2026-12-29T15:00:00.000Z");
const send = (over: Partial<BillingBoletoSend> = {}): BillingBoletoSend => ({ via: "meta", status: "enviada", ref: "63630000001", at: new Date(NOW).toISOString(), by: "u1", byName: "Ana", attempt: 1, ...over });
const person = (id: string, over: Partial<{ role: string; phone: string; whatsapp: string; isPrimary: boolean }> = {}) => ({ id, name: `Pessoa ${id}`, role: "Responsável", isPrimary: false, ...over });
const CLIENT = { tradeName: "Loja", phone: undefined as string | undefined, whatsapp: undefined as string | undefined };

describe("quem recebe o boleto", () => {
  const accountant = person("cont", { role: "Contador", whatsapp: "(88) 99999-1111" });
  const owner = person("dono", { whatsapp: "(88) 98888-2222" });

  it("sem contato principal, o contador nunca recebe no lugar do cliente", () => {
    expect(billingContacts({ contract: {}, contacts: [accountant, owner] }).primary?.id).toBe("dono");
    expect(billingMobile({ contract: {}, client: CLIENT, contacts: [accountant] })).toBeNull();
    expect(billingMobile({ contract: {}, client: CLIENT, contacts: [accountant, owner] })).toMatchObject({ to: "5588988882222", name: "Pessoa dono" });
  });
  it("o contador escolhido por alguém (contato do contrato ou principal) recebe", () => {
    expect(billingMobile({ contract: { contactId: "cont" }, client: CLIENT, contacts: [owner, accountant] })?.contact?.id).toBe("cont");
    expect(billingMobile({ contract: {}, client: CLIENT, contacts: [owner, { ...accountant, isPrimary: true }] })?.contact?.id).toBe("cont");
  });
  it("o primeiro que tem celular: fixo não serve, e o cadastro do cliente fecha a lista", () => {
    const landline = person("fixo", { phone: "(88) 3511-4444", isPrimary: true });
    expect(billingMobile({ contract: {}, client: CLIENT, contacts: [landline, owner] })?.contact?.id).toBe("dono");
    expect(billingMobile({ contract: {}, client: { ...CLIENT, whatsapp: "88 9977-6655" }, contacts: [landline] })).toEqual({ to: "5588999776655", name: "Loja" });
  });
  it("celular pronto para o WhatsApp, com o 9 que falta", () => {
    expect(["(88) 99811-2040", "88 9811-2040", "+55 88 9811-2040", "088 99811-2040"].map(mobileDigits)).toEqual(Array(4).fill("5588998112040"));
    expect(["(88) 3511-4444", "99811-2040", "+1 415 555 0123", "", undefined].map(mobileDigits)).toEqual(Array(5).fill(""));
  });
});

describe("o que impede o envio", () => {
  const input = (over: Partial<SendCheckInput> = {}): SendCheckInput => ({ billing: { status: "aberta", dueDate: "2027-01-05T12:00:00.000Z" }, boletoRef: "63630000001", contract: { status: "liberado" }, client: { status: "ativo" }, mobile: "5588998112040", today: "2026-12-29", ...over });
  const kind = (over: Partial<SendCheckInput>) => boletoSendBlock(input(over))?.kind;
  it("boleto em aberto, com celular: pode", () => expect(boletoSendBlock(input())).toBeNull());
  it("cada motivo", () => {
    expect(kind({ billing: { status: "paga", dueDate: "2027-01-05" } })).toBe("paga");
    expect(kind({ billing: { status: "cancelada", dueDate: "2027-01-05" } })).toBe("cancelada");
    expect(kind({ contract: { status: "cancelado" } })).toBe("cancelada");
    expect(kind({ client: { status: "cancelado" } })).toBe("cancelada");
    expect(kind({ client: null })).toBe("cancelada");
    expect(kind({ boletoRef: undefined })).toBe("boleto");
    expect(kind({ client: { status: "ativo", communicationOptOut: { whatsapp: true } } })).toBe("optout");
    expect(kind({ mobile: undefined })).toBe("sem_celular");
  });
  it("vence hoje ainda sai; vencido não", () => {
    expect(kind({ today: "2027-01-05" })).toBeUndefined();
    expect(kind({ today: "2027-01-06" })).toBe("vencida");
  });
});

describe("situação do envio", () => {
  it("vale só para o boleto atual da cobrança", () => {
    expect(currentSend({ boletoSend: send(), boleto: { nossoNumero: "63630000001" } })?.status).toBe("enviada");
    expect(currentSend({ boletoSend: send(), boleto: { nossoNumero: "63630000099" } })).toBeUndefined();
  });
  it("o que já saiu ou está saindo não entra em outro envio; falha e conversa esquecida, sim", () => {
    for (const status of ["na_fila", "enviando", "aberta", "enviada", "entregue", "lida"] as const) expect(sendInProgressOrDone(send({ status }), NOW)).not.toBeNull();
    expect(sendInProgressOrDone(undefined, NOW)).toBeNull();
    expect(sendInProgressOrDone(send({ status: "falha" }), NOW)).toBeNull();
    const later = NOW + PREPARED_STALE_MS + 1;
    expect(sendInProgressOrDone(send({ status: "aberta" }), later)).toBeNull();
    // Aberta de verdade no WhatsApp: pode ter sido enviada, só a pessoa sabe.
    expect(sendInProgressOrDone(send({ status: "aberta", openedAt: new Date(NOW).toISOString() }), later)).toContain("Ana");
  });
  it("onde aparece na tela", () => {
    const block = { kind: "sem_celular", text: "x" } as const;
    expect(sendGroup(undefined, null, NOW)).toBe("enviar");
    expect(sendGroup(undefined, block, NOW)).toBe("impedido");
    expect(sendGroup(send({ status: "enviando" }), null, NOW)).toBe("fila");
    expect(sendGroup(send({ status: "aberta" }), null, NOW)).toBe("confirmar");
    expect(sendGroup(send({ status: "aberta" }), null, NOW, "u1")).toBe("enviar");
    expect(sendGroup(send({ status: "aberta", openedAt: "2026-12-29" }), null, NOW, "u1")).toBe("confirmar");
    expect(sendGroup(send({ status: "lida" }), block, NOW)).toBe("enviado");
    expect(sendGroup(send({ status: "falha" }), null, NOW)).toBe("falha");
    expect(sendGroup(send({ status: "falha" }), block, NOW)).toBe("impedido");
  });
  it("aviso da Meta fora de ordem não volta a situação", () => {
    expect(advancedStatus("enviada", "entregue")).toBe(true);
    expect(advancedStatus("enviando", "falha")).toBe(true);
    expect(advancedStatus("lida", "entregue")).toBe(false);
    expect(advancedStatus("falha", "enviada")).toBe(false);
    expect(advancedStatus("na_fila", "enviada")).toBe(false);
  });
});

describe("textos", () => {
  it("nome do pagador sem os números do MEI", () => {
    expect(boletoPayerName({ legalName: "49.087.154 JOAO BATISTA", tradeName: "x" })).toBe("JOAO BATISTA");
    expect(boletoPayerName({ legalName: "MARIA DA SILVA 12345678901", tradeName: "x" })).toBe("MARIA DA SILVA");
    expect(boletoPayerName({ legalName: "", tradeName: "Loja  do\nZé" })).toBe("Loja do Zé");
    expect(boletoPayerName({ legalName: "12345678901", tradeName: "x" })).toBe("12345678901");
  });
  it("o que o boleto cobra", () => {
    expect(boletoSubject({ type: "mensalidade", competence: "2027-03" })).toBe("mensalidade de março/2027");
    expect(boletoSubject({ type: "setup", competence: "2027-03" })).toBe("adesão");
  });
  const beneficiary = { name: "EMPRESA LTDA", document: "11.222.333/0001-81" };
  const links = { pdf: "https://x.com/portal/t/boleto/1", portal: "https://x.com/portal/t" };
  it("pelo aplicativo: valor, vencimento, código e Pix sozinhos na linha, PDF, portal e beneficiário", () => {
    const text = deviceBoletoText(SAMPLE_BILLING, SAMPLE_CLIENT, beneficiary, links);
    expect(text.split("\n")).toEqual(expect.arrayContaining([SAMPLE_BILLING.boleto!.linhaDigitavel, SAMPLE_BILLING.pix!.copiaECola, `Boleto em PDF: ${links.pdf}`]));
    for (const part of ["mensalidade de janeiro/2027 de CLIENTE DE EXEMPLO LTDA", "R$\u00a0150,00", "05/01/2027", `portal do cliente: ${links.portal}\n`, "EMPRESA LTDA, CNPJ 11.222.333/0001-81"]) expect(text).toContain(part);
  });
  it("pelo aplicativo: sem link ou sem Pix, a linha não aparece", () => {
    expect(deviceBoletoText(SAMPLE_BILLING, SAMPLE_CLIENT, beneficiary, null)).not.toMatch(/PDF|portal/);
    expect(deviceBoletoText({ ...SAMPLE_BILLING, pix: undefined }, SAMPLE_CLIENT, beneficiary, links)).not.toContain("Pix");
  });
  it("endereços: o texto vai inteiro, com acento, & e quebra de linha", () => {
    const text = "Olá & até\nlogo #1";
    const { app, ios, web } = deviceSendLinks("+55 (88) 99811-2040", text);
    expect(app.startsWith("whatsapp://send?phone=5588998112040&text=")).toBe(true);
    expect(ios.startsWith("https://wa.me/5588998112040?text=")).toBe(true);
    for (const url of [ios, web]) expect(new URL(url).searchParams.get("text")).toBe(text);
  });
  it("o endereço do aplicativo tem folga para o limite do Windows (cerca de 2 mil letras), mesmo no maior texto", () => {
    const portal = `https://interos.com.br/portal/${"x".repeat(43)}`;
    const text = deviceBoletoText(
      { ...SAMPLE_BILLING, amount: 12345.67, competence: "2027-03", pix: { copiaECola: "00020101021226910014BR.GOV.BCB.PIX2569".padEnd(230, "a b/") } },
      { legalName: "EMPRESA DE NOME COMPRIDO E COM ACENTO É ".repeat(5), tradeName: "" },
      { name: "INTER SERVICOS ADMINISTRATIVOS LTDA", document: "33.416.079/0001-95" },
      { portal, pdf: `${portal}/boleto/63630000001` },
    );
    expect(deviceSendLinks("5588998112040", text).app.length).toBeLessThan(2_000);
  });
  it("modelos: as variáveis do texto são as que vão preenchidas, cada uma numa linha só", () => {
    for (const kind of ["botao", "codigo"] as const) {
      const params = boletoTemplateParams(kind, SAMPLE_BILLING, { legalName: "LOJA\n DO  ZE", tradeName: "" });
      const used = [...boletoTemplateBody(kind, beneficiary).matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
      expect(used).toEqual(params.map((_, i) => i + 1));
      for (const p of params) expect(p).toMatch(/^\S.*\S$/);
      expect(params[1]).toBe("LOJA DO ZE");
    }
  });
  it("a linha de amostra é uma linha digitável completa", () => {
    expect(boletoLineDigits(SAMPLE_BILLING)).toBe(SAMPLE_BOLETO_LINE);
    expect(linhaDigitavelToBarcode(SAMPLE_BOLETO_LINE)).toMatch(/^\d{44}$/);
    expect(boletoLineDigits({ boleto: { linhaDigitavel: "123" } })).toBe("");
  });
});

describe("modelo que sai", () => {
  const model = (name: string, over: Partial<MessageTemplate> = {}) => ({ name, status: "aprovado", header: "document", body: name.includes("botao") ? "{{1}}{{2}}{{3}}{{4}}" : "{{1}}{{2}}{{3}}{{4}}{{5}}", ...over }) as MessageTemplate;
  it("o do botão primeiro, na versão aprovada mais nova", () => {
    const list = [model("boleto_pdf_codigo_v1"), model("boleto_pdf_botao_v1"), model("boleto_pdf_botao_v2", { status: "em_analise" })];
    expect(sendableBoletoTemplate(list)?.template.name).toBe("boleto_pdf_botao_v1");
    expect(sendableBoletoTemplate(list.slice(0, 1))).toMatchObject({ kind: "codigo" });
  });
  it("aprovado com outro texto ou sem o PDF não serve", () => {
    expect(sendableBoletoTemplate([model("boleto_pdf_botao_v1", { body: "{{1}}" }), model("boleto_pdf_codigo_v1", { header: undefined }), model("cobranca_v1")])).toBeNull();
  });
  it("recusado ganha outro nome", () => {
    expect(nextBoletoTemplateName("botao", [])).toBe("boleto_pdf_botao_v1");
    expect(nextBoletoTemplateName("botao", [model("boleto_pdf_botao_v9"), model("boleto_pdf_botao_v10"), model("boleto_pdf_codigo_v30")])).toBe("boleto_pdf_botao_v11");
  });
});

describe("limite diário e horário", () => {
  it("limite que a Meta informa", () => {
    expect(["TIER_250", "TIER_2K", "TIER_10K", "TIER_UNLIMITED", "TIER_NOT_SET", undefined].map(parseMessagingLimit)).toEqual([250, 2000, 10_000, null, 250, 250]);
  });
  it("sobra uma folga para a Central, e a conta de dias bate", () => {
    expect(dailyRoom(250, 0)).toBe(240);
    expect(dailyRoom(250, 245)).toBe(0);
    expect(dailyRoom(10_000, 0)).toBe(9980);
    expect(dailyRoom(null, 5000)).toBe(Infinity);
    expect(daysToSend(978, 250, 240)).toBe(5);
    expect(daysToSend(240, 250, 240)).toBe(1);
    expect(daysToSend(10, 250, 0)).toBe(2);
    expect(daysToSend(978, null, Infinity)).toBe(1);
    expect(daysToSend(0, 250, 0)).toBe(0);
  });
  it("das 8h às 20h, no horário de Brasília", () => {
    expect(["2026-12-29T10:59:00Z", "2026-12-29T11:00:00Z", "2026-12-29T22:59:00Z", "2026-12-29T23:00:00Z"].map((d) => inSendHours(new Date(d)))).toEqual([false, true, true, false]);
  });
});

describe("recusas da Meta", () => {
  it("conta para a fila, ritmo espera, cliente é só dele", () => {
    expect([190, 131037, 131042, 131031, 131064, 132001, 132015, 200, 133010, 368].map(refusalKind)).toEqual(Array(10).fill("conta"));
    expect([4, 80007, 130429, 131056, 2, 131016, 131057, 133004].map(refusalKind)).toEqual(Array(8).fill("ritmo"));
    expect([131026, 131047, 131049, 130472, 132012, undefined].map(refusalKind)).toEqual(Array(6).fill("cliente"));
  });
});
