/** A mensagem do boleto que a empresa escreve («Editar a mensagem»): dados, o que falta numa cobrança e a conferência. */
import { describe, expect, it } from "vitest";
import { deviceSendLinks, SAMPLE_BILLING, SAMPLE_CLIENT } from "@/domain/boleto-send";
import {
  APP_ADDRESS_LIMIT,
  BOLETO_TEXT_FIELDS,
  boletoText,
  boletoTextNotes,
  boletoTextProblem,
  boletoTextValues,
  DEFAULT_BOLETO_TEXT,
  greetingName,
  normalizeBoletoText,
  sampleBoletoValues,
  type BoletoTextInput,
} from "@/domain/boleto-text";

const links = { pdf: "https://x.com/portal/t/boleto/1", portal: "https://x.com/portal/t" };
const values = (over: Partial<BoletoTextInput> = {}) =>
  boletoTextValues({ billing: SAMPLE_BILLING, client: SAMPLE_CLIENT, contactName: "JOÃO DA SILVA", beneficiary: { name: "EMPRESA LTDA", document: "11.222.333/0001-81" }, links, ...over });
const line = SAMPLE_BILLING.boleto!.linhaDigitavel!;
const pix = SAMPLE_BILLING.pix!.copiaECola!;
const NO_PIX = values({ billing: { ...SAMPLE_BILLING, pix: undefined } });

describe("texto de quem nunca editou", () => {
  it("tudo para pagar, com cada código sozinho na linha dele", () => {
    expect(boletoText(DEFAULT_BOLETO_TEXT, values())).toBe(
      [
        "Olá! Aqui é a Intercert.",
        "",
        "O boleto da mensalidade de janeiro/2027 de CLIENTE DE EXEMPLO LTDA já está disponível.",
        "",
        "Valor: R$\u00a0150,00",
        "Vencimento: 05/01/2027",
        "",
        `Boleto em PDF: ${links.pdf}`,
        "",
        "Código do boleto:",
        line,
        "",
        "Pix copia e cola:",
        pix,
        "",
        `Para copiar com um toque, abra o portal do cliente: ${links.portal}`,
        "",
        "Confira antes de pagar: o beneficiário é EMPRESA LTDA, CNPJ 11.222.333/0001-81.",
        "",
        "Dúvidas? Responda esta mensagem.",
      ].join("\n"),
    );
  });

  it("sem link ou sem Pix, o pedaço sai inteiro e sobra um espaço só", () => {
    const noLinks = boletoText(DEFAULT_BOLETO_TEXT, values({ links: null }));
    expect(noLinks).not.toMatch(/PDF|portal/);
    expect(boletoText(DEFAULT_BOLETO_TEXT, NO_PIX)).not.toContain("Pix");
    for (const text of [noLinks, boletoText(DEFAULT_BOLETO_TEXT, NO_PIX)]) {
      expect(text).toContain(line);
      expect(text).not.toMatch(/\n\n\n/);
    }
  });

  it("pode ser salvo e deixa folga para escrever mais", () => {
    expect(boletoTextProblem(DEFAULT_BOLETO_TEXT)).toBeNull();
    expect(boletoTextNotes(DEFAULT_BOLETO_TEXT)).toEqual([]);
    expect(boletoTextProblem(`${DEFAULT_BOLETO_TEXT}\n\n${"Uma frase a mais, com acento é. ".repeat(9)}`)).toBeNull();
  });
});

describe("texto da empresa", () => {
  it("os dados entram onde a pessoa pôs, quantas vezes ela quiser", () => {
    const text = "Oi, {contato}! O boleto da {parcela} vence em *{vencimento}*.\n\n{linhaDigitavel}\n\nR$: {valor} / {valor}";
    expect(boletoText(text, values())).toBe(`Oi, João! O boleto da mensalidade de janeiro/2027 vence em *05/01/2027*.\n\n${line}\n\nR$: R$\u00a0150,00 / R$\u00a0150,00`);
  });

  it("todo botão põe um dado que a mensagem sabe preencher", () => {
    for (const field of Object.keys(BOLETO_TEXT_FIELDS)) {
      const text = boletoText(`{${field}}`, values());
      expect(text, field).not.toBe("");
      expect(text, field).not.toContain("{");
    }
  });

  it("contato sem nome: sai só o nome, com a vírgula e o negrito dele", () => {
    const none = values({ contactName: undefined });
    const cases: [string, string][] = [
      ["Olá, {contato}! Tudo bem?", "Olá! Tudo bem?"],
      ["Oi {contato}, tudo bem?", "Oi, tudo bem?"],
      ["Olá, *{contato}*!", "Olá!"],
      ["{contato}, seu boleto chegou.", "Seu boleto chegou."],
      ["*{contato}*! seu boleto chegou.", "Seu boleto chegou."],
      ["Bom dia! {contato}, segue o boleto", "Bom dia! Segue o boleto"],
      ["👋 {contato}, segue o boleto", "👋 Segue o boleto"],
      ["Olá, {contato} e equipe!", "Olá e equipe!"],
      ["Bom dia {contato}\nSegue o boleto", "Bom dia\nSegue o boleto"],
    ];
    for (const [text, expected] of cases) expect(boletoText(text, none)).toBe(expected);
  });

  it("dado que falta: o rótulo sai junto, mesmo com o texto todo colado", () => {
    expect(boletoText("Código:\n{linhaDigitavel}\nPix:\n{pix}\nObrigado!", NO_PIX)).toBe(`Código:\n${line}\nObrigado!`);
    expect(boletoText("Pix:\n{pix}\nCódigo:\n{linhaDigitavel}", NO_PIX)).toBe(`Código:\n${line}`);
    expect(boletoText("Pix copia e cola:\n\n{pix}\n\n{linhaDigitavel}", NO_PIX)).toBe(line);
    expect(boletoText("Formas de pagar:\nPix:\n{pix}\n\n{linhaDigitavel}", NO_PIX)).toBe(line);
    // O rótulo ainda apresenta o código que vem embaixo.
    expect(boletoText("Segue o boleto:\n{linkBoleto}\n{linhaDigitavel}", values({ links: null }))).toBe(`Segue o boleto:\n${line}`);
  });

  it("dado que falta no meio de uma linha com outros: a linha fica", () => {
    expect(boletoText("Pague o código {linhaDigitavel} ou o Pix {pix}", NO_PIX)).toBe(`Pague o código ${line} ou o Pix`);
  });

  it("o espaço que a pessoa deixou fica como ela deixou", () => {
    expect(boletoText("Olá!\n\n\nCódigo: {linhaDigitavel}", values())).toBe(`Olá!\n\n\nCódigo: ${line}`);
  });

  it("nunca vai sem como pagar: faltando o que o texto pede, o código entra no fim", () => {
    expect(boletoText("Seu Pix:\n{pix}\n\nObrigado!", NO_PIX)).toBe(`Obrigado!\n\nCódigo do boleto:\n${line}`);
    expect(boletoText("O PDF: {linkBoleto}", values({ links: null }))).toBe(`Código do boleto:\n${line}`);
  });
});

describe("como chamar o contato", () => {
  it("primeiro nome, com o tratamento quando há", () => {
    const cases: [string | undefined, string][] = [
      ["ANTONIO FRANCISCO", "Antonio"],
      ["CÍCERO", "Cícero"],
      ["mauricio", "Mauricio"],
      ["Maria Clara", "Maria"],
      ["McGregor", "McGregor"],
      ["LÍDIA, 150422", "Lídia"],
      ["SR.CARLOS", "Sr. Carlos"],
      ["sra. ana paula", "Sra. Ana"],
      ["Dona Zefa", "Dona Zefa"],
      ["D'ÁVILA", "D'ávila"],
    ];
    for (const [name, expected] of cases) expect(greetingName(name), name).toBe(expected);
  });
  it("o que não é nome de gente fica de fora", () => {
    for (const name of [undefined, "", "só tem telefone fixo", "FINANCEIRO", "WHATTS LOJA", "J & A CONTABILIDADE", "T3 CONTABILIDADE", "Contador", "SR.", "88 99999-1111"]) expect(greetingName(name), name).toBe("");
  });
});

describe("conferência de quem edita", () => {
  it("o que impede de salvar", () => {
    expect(boletoTextProblem("  \n ")).toBe("Escreva a mensagem.");
    expect(boletoTextProblem("Olá {nome}, {pix}")).toContain("{nome} não é um dado do boleto");
    expect(boletoTextProblem("{pix}\n{código}")).toContain("{código} não é um dado do boleto");
    expect(boletoTextProblem("{pix} e {valor")).toContain("Sobrou uma chave");
    expect(boletoTextProblem("Vence em {vencimento}")).toContain("Falta como pagar");
    for (const way of ["linhaDigitavel", "pix", "linkBoleto", "linkPortal"]) expect(boletoTextProblem(`Olá! {${way}}`)).toBeNull();
  });
  it("grande demais para o endereço do Windows: diz quantas letras tirar, e tirando dá", () => {
    const text = `${DEFAULT_BOLETO_TEXT}\n${"Uma frase com acentuação. ".repeat(40)}`.trim();
    const letters = Number(/tire umas (\d+) letras/.exec(boletoTextProblem(text)!)![1]);
    expect(letters).toBeGreaterThan(100);
    expect(boletoTextProblem(text.slice(0, -letters))).toBeNull();
  });
  it("o maior texto que salva cabe com os dados de verdade", () => {
    let text = DEFAULT_BOLETO_TEXT;
    while (!boletoTextProblem(`${text} é`)) text += " é";
    const portal = `https://interos.com.br/portal/${"x".repeat(43)}`;
    const real = values({ client: { legalName: "COMERCIO DE PRODUTOS ALIMENTÍCIOS E REFRIGERAÇÃO DO CARIRI ".repeat(4), tradeName: "" }, links: { portal, pdf: `${portal}/boleto/63630000001` } });
    expect(deviceSendLinks("5588998112040", boletoText(text, real)).app.length).toBeLessThanOrEqual(APP_ADDRESS_LIMIT);
  });
  it("o que vale conferir, sem impedir", () => {
    expect(boletoTextNotes("{valor} {beneficiario} {pix}")).toEqual(["O texto não diz o vencimento."]);
    expect(boletoTextNotes("{contato} {pix}")).toEqual([expect.stringContaining("o valor nem o vencimento"), expect.stringContaining("quem recebe"), expect.stringContaining("apelido")]);
  });
  it("quebra de linha do Windows e espaço no fim da linha saem ao salvar", () => {
    expect(normalizeBoletoText(" Olá!  \r\n\r\n{pix}\t\n")).toBe("Olá!\n\n{pix}");
  });
  it("a amostra não tem dado de cliente nem link que pareça de verdade", () => {
    const sample = boletoText(DEFAULT_BOLETO_TEXT, sampleBoletoValues({ name: "EMPRESA LTDA", document: "11.222.333/0001-81" }));
    expect(sample).toContain("CLIENTE DE EXEMPLO LTDA");
    expect(sample).toContain("Boleto em PDF: [link do PDF]");
    expect(sample).not.toContain("http");
  });
});
