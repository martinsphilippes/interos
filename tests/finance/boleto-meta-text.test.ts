/** A mensagem do boleto pela Meta que a empresa escreve («Editar a mensagem», no quadro «Pela Meta»). */
import { describe, expect, it } from "vitest";
import { SAMPLE_BILLING, SAMPLE_CLIENT } from "@/domain/boleto-send";
import {
  BOLETO_META_FIELDS,
  boletoMetaBody,
  boletoMetaParams,
  boletoMetaText,
  boletoMetaTextNotes,
  boletoMetaTextProblem,
  boletoMetaValues,
  DEFAULT_BOLETO_META_TEXT,
  lastApprovedMetaText,
  META_TEXT_LIMIT,
  normalizeBoletoMetaText,
  sampleBoletoMetaValues,
} from "@/domain/boleto-meta-text";
import { fillTemplate, placeholdersValid } from "@/domain/message-variables";
import type { MessageTemplate } from "@/domain/types";

const BENEFICIARY = { name: "EMPRESA LTDA", document: "11.222.333/0001-81" };
const SAMPLE = sampleBoletoMetaValues(BENEFICIARY);
const values = (over: Partial<Parameters<typeof boletoMetaValues>[0]> = {}) => boletoMetaValues({ billing: SAMPLE_BILLING, client: SAMPLE_CLIENT, contactName: "Maria", beneficiary: BENEFICIARY, portalUrl: "https://x.com/portal/t", ...over });

/**
 * O texto que já foi para a análise da Meta. Mudar o texto padrão faz quem nunca editou parar de enviar até ela aprovar
 * de novo: se este teste falhar sem você querer isso, desfaça a mudança.
 */
const PUBLISHED = `Prezado {{1}}

A Equipe INTERCERT está encaminhando o boleto referente à {{2}} correspondente ao uso do nosso sistema com vencimento em {{3}}.

Para responder mande mensagem para (88)98856-1147

Aproveitamos para informar que o número destinado ao suporte e atendimento permanece o mesmo: (88)98856-1147

Código do boleto:
{{4}}

Portal do Cliente: {{5}}

A equipe INTERCERT aproveita para desejar a você e sua família um Feliz Ano Novo, repleto de saúde, paz, prosperidade e realizações!

Em caso de dúvidas ou necessidade de suporte, estamos à disposição para ajudar.

Agradecemos pela confiança em nossos serviços. Boas festas!

Atenciosamente,
Equipe INTERCERT

OBS: Se não quiser receber por aqui, responda SAIR`;

describe("texto de quem nunca editou", () => {
  it("vai à Meta igual ao que já está na análise dela", () => {
    expect(boletoMetaBody(DEFAULT_BOLETO_META_TEXT)).toBe(PUBLISHED);
    expect(placeholdersValid(PUBLISHED)).toBe(true);
    expect(normalizeBoletoMetaText(DEFAULT_BOLETO_META_TEXT)).toBe(DEFAULT_BOLETO_META_TEXT);
    expect(boletoMetaTextProblem(DEFAULT_BOLETO_META_TEXT)).toBeNull();
  });
  it("o cliente lê cada dado no lugar dele", () => {
    const read = boletoMetaText(DEFAULT_BOLETO_META_TEXT, SAMPLE);
    expect(read).toContain("Prezado CLIENTE DE EXEMPLO LTDA\n\nA Equipe INTERCERT está encaminhando o boleto referente à mensalidade de janeiro de 2027 correspondente ao uso do nosso sistema com vencimento em 05/01/2027.");
    expect(read).toContain("Código do boleto:\n03399.02694 41400.000026 28346.101018 8 98510000008848\n\nPortal do Cliente: https://interos.com.br/portal/exemplo\n\n");
    expect(read).not.toMatch(/[{}]/);
    expect(fillTemplate(PUBLISHED, boletoMetaParams(DEFAULT_BOLETO_META_TEXT, SAMPLE))).toBe(read);
  });
});

describe("dados no texto", () => {
  it("cada dado vira a próxima variável, na ordem, e o repetido conta de novo", () => {
    const text = "Olá, {contato}: {valor} até {vencimento}. {contato}, qualquer dúvida, chame.";
    expect(boletoMetaBody(text)).toBe("Olá, {{1}}: {{2}} até {{3}}. {{4}}, qualquer dúvida, chame.");
    expect(boletoMetaParams(text, SAMPLE)).toEqual(["Maria", "R$ 150,00", "05/01/2027", "Maria"]);
    expect(fillTemplate(boletoMetaBody(text), boletoMetaParams(text, SAMPLE))).toBe(boletoMetaText(text, SAMPLE));
  });
  it("nenhum dado vai vazio nem com quebra de linha: sem nome no contato, vai o do cliente", () => {
    const ready = values({ client: { legalName: "LOJA\n DO  ZE", tradeName: "" }, contactName: "Financeiro" });
    expect(ready).toMatchObject({ cliente: "LOJA DO ZE", contato: "LOJA DO ZE", parcela: "mensalidade de janeiro de 2027", linkPortal: "https://x.com/portal/t" });
    for (const key of BOLETO_META_FIELDS) expect(ready[key]).toMatch(/^\S.*\S$/);
  });
  it("mais de uma linha em branco seguida vira uma só", () => {
    expect(normalizeBoletoMetaText("  Olá\r\n\r\n\r\n\r\nTchau \n")).toBe("Olá\n\nTchau");
  });
});

describe("o que impede de mandar", () => {
  it("cada motivo, dito para quem edita", () => {
    expect(boletoMetaTextProblem(" \n ")).toBe("Escreva a mensagem.");
    expect(boletoMetaTextProblem("Olá {nome}, tudo bem?")).toContain("{nome} não é um dado do boleto");
    expect(boletoMetaTextProblem("Olá {cliente, tudo bem?")).toContain("Sobrou uma chave");
    expect(boletoMetaTextProblem("Baixe em {linkBoleto} hoje.")).toContain("já vai anexado");
    expect(boletoMetaTextProblem("Pague com {pix} hoje.")).toContain("botão de copiar");
    expect(boletoMetaTextProblem("{cliente}, o boleto chegou.")).toContain("começa com um dado");
    expect(boletoMetaTextProblem("*{cliente}*, o boleto chegou.")).toContain("começa com um dado");
    expect(boletoMetaTextProblem("O boleto vence em {vencimento}.")).toContain("termina com um dado");
    expect(boletoMetaTextProblem("O boleto vence em {vencimento}. Obrigado!")).toBeNull();
    expect(boletoMetaTextProblem("O boleto está no PDF acima.")).toBeNull();
  });
  it("com os dados mais compridos, passa de 1.024 letras: diz quantas tirar", () => {
    const start = "Prezado {cliente}, segue o boleto. ";
    const at = (letters: number) => start + "a".repeat(letters);
    const longestName = boletoMetaTextProblem(at(0)) === null;
    expect(longestName).toBe(true);
    let fits = 0;
    for (let n = 1; n <= META_TEXT_LIMIT; n++) if (boletoMetaTextProblem(at(n)) === null) fits = n;
    // O nome do cliente conta com 120 letras, e não com as 9 de {cliente}.
    expect(fits).toBe(META_TEXT_LIMIT - (start.length - "{cliente}".length) - 120);
    expect(boletoMetaTextProblem(at(fits + 1))).toBe("Ficou grande demais: com os dados preenchidos, a Meta aceita até 1.024 letras. Tire umas 10.");
    expect(boletoMetaTextProblem(at(fits + 41))).toContain("Tire umas 50.");
  });
});

describe("avisos que não impedem", () => {
  it("frase de festa ou de oferta, pouco texto e o nome do contato", () => {
    expect(boletoMetaTextNotes(DEFAULT_BOLETO_META_TEXT)).toEqual(["«Feliz Ano Novo» e «Boas festas» podem fazer a Meta tratar a mensagem como propaganda: ela custa mais e alguns clientes podem não receber."]);
    expect(boletoMetaTextNotes("Aproveite a promoção! Promoção até {vencimento}, na loja mais perto de você.")[0]).toMatch(/^«promoção» pode fazer/i);
    expect(boletoMetaTextNotes("Cliente {cliente}: {valor}, {vencimento} ok")).toEqual([expect.stringContaining("pouco texto")]);
    expect(boletoMetaTextNotes("Olá, {contato}! O boleto deste mês está no PDF acima.")).toEqual([expect.stringContaining("primeiro nome")]);
    expect(boletoMetaTextNotes("Prezado {cliente}, o boleto do mês está no PDF acima. Obrigado!")).toEqual([]);
  });
});

describe("para onde voltar", () => {
  const model = (name: string, over: Partial<MessageTemplate> = {}) => ({ name, status: "aprovado", header: "document", body: PUBLISHED, createdAt: "2026-12-30T04:00:00.000Z", ...over }) as MessageTemplate;
  const other = "Prezado {cliente}, o boleto vence em {vencimento}. Obrigado!";
  const newer = { sourceText: other, body: boletoMetaBody(other), createdAt: "2026-12-31T04:00:00.000Z" };
  it("o último texto aprovado que não é o de agora; o dos primeiros modelos é o padrão", () => {
    expect(lastApprovedMetaText([model("boleto_pdf_codigo_v1")], other)).toBe(DEFAULT_BOLETO_META_TEXT);
    expect(lastApprovedMetaText([model("boleto_pdf_codigo_v1")], DEFAULT_BOLETO_META_TEXT)).toBeUndefined();
    expect(lastApprovedMetaText([model("boleto_pdf_codigo_v1"), model("boleto_pdf_botao_v2", newer)], "Outro texto.")).toBe(other);
    expect(lastApprovedMetaText([model("boleto_pdf_codigo_v1"), model("boleto_pdf_botao_v2", { ...newer, status: "em_analise" })], "Outro texto.")).toBe(DEFAULT_BOLETO_META_TEXT);
    expect(lastApprovedMetaText([model("boleto_pdf_codigo_v1", { status: "rejeitado" }), model("cobranca_v1")], other)).toBeUndefined();
  });
});
