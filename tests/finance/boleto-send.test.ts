/** Envio dos boletos pelo WhatsApp em lote: quem recebe, o que impede, os modelos, o limite e as recusas (os textos ficam em boleto-text e boleto-meta-text). */
import { describe, expect, it } from "vitest";
import { billingContacts, billingMobile, hasLandline } from "@/domain/billing-recipient";
import {
  advancedStatus,
  boletoCopyCodes,
  boletoPayerName,
  boletoSendBlock,
  boletoSubject,
  currentSend,
  dailyRoom,
  daysToSend,
  deviceSendLinks,
  inSendHours,
  latestBoletoTemplates,
  nextBoletoTemplateName,
  parseMessagingLimit,
  PREPARED_STALE_MS,
  refusalKind,
  SAMPLE_BILLING,
  SAMPLE_BOLETO_LINE,
  sendableBoletoTemplate,
  sendGroup,
  sendInProgressOrDone,
  boletoLineDigits,
  type SendCheckInput,
  boletoReview,
  reviewText,
} from "@/domain/boleto-send";
import { linhaDigitavelToBarcode, pixEmvValid } from "@/domain/bradesco-cobranca";
import { mobileDigits, whatsappDigits } from "@/domain/phone";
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
  it("o primeiro que tem celular: fixo no campo Telefone não serve, e o cadastro do cliente fecha a lista", () => {
    const landline = person("fixo", { phone: "(88) 3511-4444", isPrimary: true });
    expect(billingMobile({ contract: {}, client: CLIENT, contacts: [landline, owner] })?.contact?.id).toBe("dono");
    expect(billingMobile({ contract: {}, client: { ...CLIENT, whatsapp: "88 9977-6655" }, contacts: [landline] })).toEqual({ to: "5588999776655", name: "Loja" });
  });
  it("fixo no campo WhatsApp recebe, do contato ou do cadastro do cliente", () => {
    const confirmed = person("fixo", { phone: "(88) 3511-4444", whatsapp: "(88) 3511-4444", isPrimary: true });
    expect(billingMobile({ contract: {}, client: CLIENT, contacts: [confirmed, owner] })).toMatchObject({ to: "558835114444", contact: { id: "fixo" } });
    expect(billingMobile({ contract: {}, client: { ...CLIENT, whatsapp: "8841410020" }, contacts: [accountant] })).toEqual({ to: "558841410020", name: "Loja" });
    expect(["(88) 3511-4444", "+55 88 3511-4444", "88 9811-2040", "3511-4444", "0800 123 4567", ""].map(whatsappDigits)).toEqual(["558835114444", "558835114444", "5588998112040", "", "", ""]);
  });
  it("sabe quando só há fixo do cliente; o do contador não conta", () => {
    expect(hasLandline({ client: CLIENT, contacts: [person("fixo", { phone: "(88) 3511-4444" })] })).toBe(true);
    expect(hasLandline({ client: { ...CLIENT, phone: "8835114444" }, contacts: [] })).toBe(true);
    expect(hasLandline({ client: CLIENT, contacts: [person("cont", { role: "Contador", phone: "(88) 3511-4444" })] })).toBe(false);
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
    expect(boletoSendBlock(input({ mobile: undefined }))?.text).toBe("Sem celular do cliente no cadastro");
    expect(boletoSendBlock(input({ mobile: undefined, landline: true }))?.text).toMatch(/^Só tem telefone fixo/);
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
  it("endereços: o texto vai inteiro, com acento, & e quebra de linha", () => {
    const text = "Olá & até\nlogo #1";
    const { app, ios, web } = deviceSendLinks("+55 (88) 99811-2040", text);
    expect(app.startsWith("whatsapp://send?phone=5588998112040&text=")).toBe(true);
    expect(ios.startsWith("https://wa.me/5588998112040?text=")).toBe(true);
    for (const url of [ios, web]) expect(new URL(url).searchParams.get("text")).toBe(text);
  });
  it("botões de copiar: o código e o Pix; sem um deles, nenhum", () => {
    const codes = boletoCopyCodes(SAMPLE_BILLING)!;
    expect(codes.boleto).toBe(SAMPLE_BOLETO_LINE);
    expect(pixEmvValid(codes.pix)).toBe(true);
    expect(boletoCopyCodes({ ...SAMPLE_BILLING, pix: undefined })).toBeNull();
    expect(boletoCopyCodes({ ...SAMPLE_BILLING, boleto: { linhaDigitavel: "123" } })).toBeNull();
  });
  it("a linha de amostra é uma linha digitável completa", () => {
    expect(boletoLineDigits(SAMPLE_BILLING)).toBe(SAMPLE_BOLETO_LINE);
    expect(linhaDigitavelToBarcode(SAMPLE_BOLETO_LINE)).toMatch(/^\d{44}$/);
    expect(boletoLineDigits({ boleto: { linhaDigitavel: "123" } })).toBe("");
  });
});

/** O corpo do texto em uso. */
const BODY = "Prezado {{1}},\n\nO seu boleto vence em {{2}}.\n\nObrigado!";

describe("modelo que sai", () => {
  const model = (name: string, over: Partial<MessageTemplate> = {}) => ({ name, status: "aprovado", header: "document", body: BODY, ...over }) as MessageTemplate;
  it("o dos botões primeiro, na versão aprovada mais nova", () => {
    const list = [model("boleto_pdf_codigo_v1"), model("boleto_pdf_botao_v1"), model("boleto_pdf_botao_v2", { status: "em_analise" })];
    expect(sendableBoletoTemplate(list, BODY)?.template.name).toBe("boleto_pdf_botao_v1");
    expect(sendableBoletoTemplate(list.slice(0, 1), BODY)).toMatchObject({ kind: "codigo" });
    // Boleto sem Pix para copiar: só o sem botões serve.
    expect(sendableBoletoTemplate(list, BODY, ["codigo"])).toMatchObject({ kind: "codigo" });
    expect(sendableBoletoTemplate(list.slice(1), BODY, ["codigo"])).toBeNull();
  });
  it("aprovado com outro texto ou sem o PDF não serve", () => {
    const other = model("boleto_pdf_codigo_v3", { body: "O boleto da {{1}} de {{2}}: {{3}}, {{4}}, {{5}}." });
    expect(sendableBoletoTemplate([other, model("boleto_pdf_codigo_v1", { header: undefined }), model("cobranca_v1")], BODY)).toBeNull();
    // Para a tela, é como se faltasse criar: o de outro texto não conta, e o novo sai com o número seguinte.
    expect(latestBoletoTemplates([other], BODY)).toEqual({});
    // Nem o que saiu da conta do WhatsApp.
    expect(latestBoletoTemplates([model("boleto_pdf_codigo_v2", { status: "desativado" })], BODY)).toEqual({});
    expect(nextBoletoTemplateName("codigo", [other])).toBe("boleto_pdf_codigo_v4");
  });
  it("o texto que a Meta devolve com outra quebra de linha ou mexido por ela ainda é o que o INTEROS mandou", () => {
    expect(sendableBoletoTemplate([model("boleto_pdf_botao_v1", { body: ` ${BODY.replace(/\n\n/g, "\r\n")} ` })], BODY)).not.toBeNull();
    const touched = { body: BODY.replace("Prezado", "Prezado(a)"), sentBody: BODY };
    expect(sendableBoletoTemplate([model("boleto_pdf_botao_v1", touched)], BODY)).not.toBeNull();
    // Com outra quantidade de variáveis, a Meta recusaria todas as mensagens.
    expect(sendableBoletoTemplate([model("boleto_pdf_botao_v1", { ...touched, body: "Prezado {{1}}." })], BODY)).toBeNull();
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
    expect([190, 131037, 131042, 131031, 131064, 132007, 132015, 200, 133010, 368].map(refusalKind)).toEqual(Array(10).fill("conta"));
    // 132001: modelo aprovado há pouco, que a Meta ainda não acha.
    expect([4, 80007, 130429, 131056, 2, 131016, 131057, 132001, 133004].map(refusalKind)).toEqual(Array(9).fill("ritmo"));
    expect([131026, 131047, 131049, 130472, 132012, undefined].map(refusalKind)).toEqual(Array(6).fill("cliente"));
  });
});

describe("resposta da Meta na tela", () => {
  const version = (name: string, over: Partial<MessageTemplate>) => ({ name, status: "em_analise", body: BODY, header: "document", ...over }) as MessageTemplate;

  it("diz como está cada versão, a mais nova de cada, com o motivo da recusa e a hora da leitura", () => {
    const versions = [
      version("boleto_pdf_codigo_v1", { status: "rejeitado", rejectedReason: "INVALID_FORMAT", syncedAt: "2026-12-30T04:42:00.000Z" }),
      version("boleto_pdf_botao_v1", { status: "rejeitado", syncedAt: "2026-12-30T04:42:00.000Z" }),
      version("boleto_pdf_botao_v2", { syncedAt: "2026-12-30T04:43:00.000Z" }),
      // De outro texto: não é a resposta que se espera.
      version("boleto_pdf_botao_v3", { status: "aprovado", body: "Outro texto {{1}}." }),
    ];
    const review = boletoReview(versions, BODY);
    expect(reviewText(review)).toMatch(/^Com os botões: em análise · Sem os botões: recusada \(o formato do texto: .+\)$/);
    expect(review.checkedAt).toBe("2026-12-30T04:42:00.000Z");
  });

  it("a mesma situação nas duas é dita uma vez; motivo que o INTEROS não conhece fica como veio", () => {
    const both = (over: Partial<MessageTemplate>) => reviewText(boletoReview([version("boleto_pdf_codigo_v1", over), version("boleto_pdf_botao_v1", over)], BODY));
    expect(both({})).toBe("Com e sem os botões: em análise");
    expect(both({ status: "rejeitado", rejectedReason: "ALGO_NOVO" })).toBe("Com e sem os botões: recusada (ALGO_NOVO)");
    expect(reviewText(boletoReview([version("boleto_pdf_codigo_v1", { status: "aprovado" })], BODY))).toBe("Sem os botões: aprovada");
  });

  it("sem leitura não inventa hora; sem modelo, nada a dizer", () => {
    expect(boletoReview([version("boleto_pdf_botao_v1", {})], BODY).checkedAt).toBeUndefined();
    expect(boletoReview([], BODY)).toEqual({ versions: [], checkedAt: undefined });
    expect(reviewText({ versions: [] })).toBe("");
  });
});
