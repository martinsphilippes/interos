/** «Variar as palavras» da mensagem do boleto: o que troca, o que nunca muda, o sorteio e o tamanho. */
import { describe, expect, it } from "vitest";
import { deviceSendLinks, SAMPLE_BILLING } from "@/domain/boleto-send";
import { APP_ADDRESS_LIMIT, boletoText, boletoTextProblem, boletoTextValues, DEFAULT_BOLETO_TEXT } from "@/domain/boleto-text";
import { boletoTextFor, boletoVariationCount, varyBoletoText } from "@/domain/boleto-variation";
import { dayGreeting } from "@/lib/format";

/** Um texto como o de uma empresa, com erro de digitação e tudo. */
const COMPANY = `Prezado {cliente}

A Equipe INTERCERT está encaminhando o boleto referente á mensalidade de janeiro correspondente ao uso do nosso sistema com vencimento em {vencimento}

Logo abaixo, disponibilizamos também o link do Portal do Cliente, por meio do qual você poderá acessar todos os seus boletos, mês a mês, de forma prática e rápida.

Boleto em PDF: {linkBoleto}

Código do boleto:
{linhaDigitavel}

Pix copia e cola:
{pix}

Portal do Cliente: {linkPortal}

A equipe INTERCERT aproveita para desejar a você e sua familia um Feliz Ano Novo, repleto de saúde, paz, prosperidade e realizações!

Em caso de dúvidas ou necessidade de suporte, estamos à disposição para ajudar.

Agradecemos pela confiança em nossos serviços. Boas festas!

Atenciosamente,
Equipe INTERCERT

OBS: "Se não quiser receber por aqui, responda SAIR"`;

const NOW = new Date("2026-12-30T17:00:00.000Z"); // 14h em São Paulo
const portal = `https://interos.com.br/portal/${"x".repeat(43)}`;
const valuesOf = (legalName: string, contactName?: string) =>
  boletoTextValues({ billing: SAMPLE_BILLING, client: { legalName, tradeName: "" }, contactName, beneficiary: { name: "EMPRESA LTDA", document: "11.222.333/0001-81" }, links: { portal, pdf: `${portal}/boleto/63630000001` } });
const values = valuesOf("PADARIA DO CARIRI LTDA", "MARIA");
const draws = (text: string, n = 400, room = Infinity) => Array.from({ length: n }, (_, i) => varyBoletoText(text, { seed: `bill_${i}_m1`, hello: "Boa tarde", room }));
/** Tudo o que o texto pode virar, em ordem alfabética. */
const all = (text: string, n?: number) => [...new Set(draws(text, n))].sort();

describe("o texto da empresa", () => {
  it("dado, rótulo, nome da empresa e recado ficam como estão, no mesmo lugar", () => {
    const fixed = ["Boleto em PDF: {linkBoleto}", "Código do boleto:", "{linhaDigitavel}", "Pix copia e cola:", "{pix}", "Portal do Cliente: {linkPortal}", "Equipe INTERCERT", 'OBS: "Se não quiser receber por aqui, responda SAIR"', ""];
    const base = COMPANY.split("\n");
    for (const text of draws(COMPANY)) {
      const lines = text.split("\n");
      expect(lines).toHaveLength(base.length);
      base.forEach((line, i) => fixed.includes(line) && expect(lines[i]).toBe(line));
      expect(text.match(/\{\w+\}/g)).toEqual(COMPANY.match(/\{\w+\}/g));
      expect(text.match(/INTERCERT|janeiro|mês a mês|SAIR/g)).toEqual(COMPANY.match(/INTERCERT|janeiro|mês a mês|SAIR/g));
    }
  });

  it("cada cobrança tem o seu texto, sempre o mesmo", () => {
    expect(boletoVariationCount(COMPANY)).toBe(21);
    expect(new Set(draws(COMPANY, 1_000)).size).toBe(1_000);
    expect(draws(COMPANY, 20)).toEqual(draws(COMPANY, 20));
  });

  it("o sorteio espalha por igual, mesmo com ids quase iguais", () => {
    const times = new Map<string, number>();
    for (const text of draws("Atenciosamente,", 3_000)) times.set(text, (times.get(text) ?? 0) + 1);
    expect([...times.keys()].sort()).toEqual(["Atenciosamente,", "Cordialmente,", "Um abraço,"]);
    for (const n of times.values()) expect(Math.abs(n - 1_000)).toBeLessThan(120);
  });

  it("desligada, vai o texto como foi escrito; ligada, o de quem nunca editou também varia", () => {
    expect(boletoTextFor({ text: COMPANY, vary: false }, values, "bill_1", NOW)).toBe(COMPANY);
    expect(boletoVariationCount(DEFAULT_BOLETO_TEXT)).toBe(9);
    const varied = boletoTextFor({ text: DEFAULT_BOLETO_TEXT, vary: true }, values, "bill_1", NOW);
    expect(varied).not.toBe(DEFAULT_BOLETO_TEXT);
    expect(boletoTextProblem(varied)).toBeNull();
  });
});

describe("o que troca", () => {
  it("reconhece o trecho como a pessoa digitou e acompanha a maiúscula e o negrito", () => {
    const cases: [string, string[]][] = [
      ["Segue o boleto referente a mensalidade", ["Aqui está o boleto da mensalidade", "Segue o boleto relativo à mensalidade"]],
      ["Segue boleto da {parcela}.", ["Segue boleto referente à {parcela}."]],
      ["AGRADECEMOS a todos. agradecemos  a confianca!", ["AGRADECEMOS a todos. muito obrigado pela confiança!"]],
      ["O boleto *vence em* {vencimento}. Vence em *{vencimento}*", ["O boleto *vence em* {vencimento}. Vence no dia *{vencimento}*"]],
      ["🎉 Boas festas! 🎉", ["🎉 Ótimas festas! 🎉"]],
      ["*Atenciosamente*", ["*Cordialmente*", "*Um abraço*"]],
      ["Aqui é a INTERCERT.", ["Aqui é da INTERCERT.", "Quem fala é a INTERCERT."]],
    ];
    for (const [text, expected] of cases) expect(all(text), text).toEqual(expect.arrayContaining([text, ...expected]));
  });

  it("a saudação acompanha a hora do envio e serve com ou sem o nome do contato", () => {
    expect(all("Bom dia, {contato}!")).toEqual(["Boa tarde, {contato}!", "Boa tarde, {contato}, tudo bem?", "Olá, {contato}!", "Olá, {contato}, tudo bem?"]);
    expect(all("Prezada {cliente},")).toEqual(["Boa tarde, {cliente}!", "Olá, {cliente}!", "Prezada {cliente},", "Prezado(a) {cliente},"]);
    expect(all("Olá! Segue em anexo.")).toEqual(["Boa tarde! Segue em anexo.", "Olá! Segue em anexo.", "Olá, tudo bem? Segue em anexo."]);
    // Quem já pergunta "tudo bem" não pergunta duas vezes.
    expect(all("Olá, {cliente}!\nTudo bem por aí?")).toEqual(["Boa tarde, {cliente}!\nTudo bem por aí?", "Olá, {cliente}!\nTudo bem por aí?"]);
    const unnamed = new Set(draws("Olá, {contato}!\n{pix}").map((text) => boletoText(text, valuesOf("PADARIA LTDA")).split("\n")[0]));
    expect([...unnamed].sort()).toEqual(["Boa tarde!", "Boa tarde, tudo bem?", "Olá!", "Olá, tudo bem?"]);
    expect(["11:59", "12:00", "17:59", "18:00"].map((time) => dayGreeting(new Date(`2026-12-30T${time}:00-03:00`)))).toEqual(["Bom dia", "Boa tarde", "Boa tarde", "Boa noite"]);
  });

  it("não traz palavra que a frase já tem", () => {
    for (const text of draws("O boleto da mensalidade referente ao mês de janeiro")) expect(text.match(/referente/g)).toHaveLength(1);
    for (const text of draws(COMPANY)) expect(text.split("\n")[2].match(/referente|correspondente|relativo/g)?.length ?? 0).toBe(new Set(text.split("\n")[2].match(/referente|correspondente|relativo/g)).size);
  });

  it("deixa quieto o que parece com um trecho e quer dizer outra coisa", () => {
    const same = [
      "Não estamos enviando boleto por e-mail.",
      "Já enviamos o boleto ontem.",
      "Compras abaixo de R$ 100, logo abaixo de R$ 50.",
      "Agradecemos pelo uso do nosso sistema.",
      "Nós agradecemos pela confiança.",
      "Obrigada pela confiança!",
      "O motivo pelo qual escrevemos.",
      "Você pode estar com um boleto vencido.",
      "Estamos à disposição da sua equipe.",
      "Vence em 3 dias.",
      "O portal já está disponível.",
      "O menu Fale Conosco mudou.",
      "Prezado Cliente,",
      "Prezados,",
      "Boa tarde a todos!",
      "BOAS FESTAS!",
      "OLÁ, {cliente}!",
      "O texto de {segue o boleto}",
    ];
    for (const text of same) expect(all(text, 60), text).toEqual([text]);
    expect(boletoVariationCount(same.join("\n"))).toBe(0);
  });
});

describe("tamanho", () => {
  it("sem folga, só entra forma que não aumenta o endereço", () => {
    for (const base of [COMPANY, "Bom dia, {cliente}!", "Bom dia!"]) for (const text of draws(base, 200, 0)) expect(encodeURIComponent(text).length).toBeLessThanOrEqual(encodeURIComponent(base).length);
  });

  it("o maior texto que salva, no cliente de nome mais comprido, varia e continua abrindo no aplicativo do Windows", () => {
    let text = DEFAULT_BOLETO_TEXT;
    while (!boletoTextProblem(`${text} é`)) text += " é";
    const long = valuesOf("COMERCIO DE PRODUTOS ALIMENTÍCIOS E REFRIGERAÇÃO DO CARIRI ".repeat(4), "SRA. HERMENEGILDA");
    const sent = Array.from({ length: 200 }, (_, i) => boletoText(boletoTextFor({ text, vary: true }, long, `bill_${i}`, NOW), long));
    for (const message of sent) expect(deviceSendLinks("5588998112040", message).app.length).toBeLessThanOrEqual(APP_ADDRESS_LIMIT);
    expect(new Set(sent).size).toBeGreaterThan(100);
  });
});
