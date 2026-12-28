/** Dado pessoal em texto livre: o que sai antes de ir para a IA, o que não pode sair, e o texto feito para travar. Puro. */
import { describe, expect, it } from "vitest";
import { hidePersonalCells, hidePersonalData } from "@/domain/personal-data";
import { clip, storable } from "@/lib/text";

const [CPF, PIS, FONE, EMAIL] = ["[CPF omitido]", "[PIS omitido]", "[telefone omitido]", "[e-mail omitido]"];
/** Compara de uma vez: a falha mostra só as linhas que diferem. */
const expectAll = (cases: Record<string, string>) => expect(Object.fromEntries(Object.keys(cases).map((text) => [text, hidePersonalData(text)]))).toEqual(cases);

describe("o que sai", () => {
  it("CPF: com qualquer separador, com o dígito errado, com rótulo e sem o zero da frente", () => {
    expectAll({
      "O CPF 529.982.247-25 é do sócio": `O CPF ${CPF} é do sócio`,
      "CPF 529 982 247 25": `CPF ${CPF}`,
      "CPF 529 982 247-25": `CPF ${CPF}`,
      CPF52998224725X: `CPF${CPF}X`,
      "CPF 529.982.247/25": `CPF ${CPF}`,
      "CPF 529.982.247\u201325": `CPF ${CPF}`,
      "529.982.247 - 25": CPF,
      "529.982.24725": CPF,
      "Fim.529.982.247-25": `Fim.${CPF}`,
      "o 52998224725 pediu demissão": `o ${CPF} pediu demissão`,
      "código 123.456.789-00": `código ${CPF}`,
      "CPF: 12345678900": `CPF: ${CPF}`,
      "CPF nº 52998224725.": `CPF nº ${CPF}.`,
      "CPF n. 12345678900": `CPF n. ${CPF}`,
      "CPF/MF nº 529.982.247-25": `CPF/MF nº ${CPF}`,
      "CPF do sócio: 1234567890": `CPF do sócio: ${CPF}`,
      "<cpfTrab>1234567890</cpfTrab>": `<cpfTrab>${CPF}</cpfTrab>`,
      "<cpfTrab>12345678909</cpfTrab>": `<cpfTrab>${CPF}</cpfTrab>`,
      '"cpf":"52998224725"': `"cpf":"${CPF}"`,
      "CAEPF 529.982.247/001-25": `CAEPF ${CPF}`,
    });
  });

  it("PIS, NIS e NIT", () => {
    expectAll({
      "PIS 120.12345.67-8": `PIS ${PIS}`,
      "<nisTrab>12012345678</nisTrab>": `<nisTrab>${PIS}</nisTrab>`,
      "<cpfTrab>52998224725</cpfTrab><nisTrab>12056412347</nisTrab>": `<cpfTrab>${CPF}</cpfTrab><nisTrab>${PIS}</nisTrab>`,
      "<nisTrab>12056412347</nisTrab><cpfTrab>1234567890</cpfTrab>": `<nisTrab>${PIS}</nisTrab><cpfTrab>${CPF}</cpfTrab>`,
      "PIS/PASEP: 12056412347": `PIS/PASEP: ${PIS}`,
      "NIT 120.56412.34-7": `NIT ${PIS}`,
      "PIS nº 12056412347": `PIS nº ${PIS}`,
      "PIS 120 56412 34 7": `PIS ${PIS}`,
      "CPF/PIS 529.982.247-25/120.12345.67-8": `CPF/PIS ${CPF}/${PIS}`,
    });
  });

  it("telefone: fixo e celular, com ou sem DDD, com qualquer separador, dois na mesma célula", () => {
    const whole = ["(81) 9 9999-8888", "(81) 33334444", "(081) 99999-8888", "(81)9.9999-8888", "81 99999 8888", "81 99999.8888", "81 9999-8888", "81-3333-4444", "81.3333-4444", "081 99999-8888", "81999998888", "5581999998888", "+5581999998888", "+55 (81) 99999-8888", "+55 81 99999-8888", "99999-8888", "9 9999-8888", "(81)99999-8888/3333-4444", "(81) 3333-4444 / 99999-8888"];
    expectAll(Object.fromEntries(whole.map((text) => [text, FONE])));
    expectAll({
      "<fone>8133334444</fone>": `<fone>${FONE}</fone>`,
      "Tel 81 3333 4444": `Tel ${FONE}`,
      "Tel.: 3333-4444": `Tel.: ${FONE}`,
      "Tel.:(81)99999-8888;": `Tel.:${FONE};`,
      "Fone residencial: 3333.4444": `Fone residencial: ${FONE}`,
      "WhatsApp da loja 8199998888": `WhatsApp da loja ${FONE}`,
      "Celular: 999998888": `Celular: ${FONE}`,
      "Meu celular é 81999998888.": `Meu celular é ${FONE}.`,
      "(81) 99999-8888-Joao": `${FONE}-Joao`,
      "(81) 3333-4444,(81) 99999-8888": `${FONE},${FONE}`,
    });
  });

  it("e-mail, com acento e maiúscula, e tudo junto numa linha de CSV", () => {
    expectAll({
      "fale com joana.lima+rh@mercado.com.br hoje": `fale com ${EMAIL} hoje`,
      "joão@x.com.br": EMAIL,
      "JOANA@X.COM.BR": EMAIL,
      "O e-mail é joana@x.com.br.": `O e-mail é ${EMAIL}.`,
      "Joana;529.982.247-25;(81) 99999-8888;joana@x.com.br;1.234,56": `Joana;${CPF};${FONE};${EMAIL};1.234,56`,
      "Joana,52998224725,81999998888,1234": `Joana,${CPF},${FONE},1234`,
    });
  });
});

it("o que é da dúvida fica: documento de empresa, chave, processo, código, conta, valor, data e imposto", () => {
  const kept = [
    ...["CNPJ 11.222.333/0001-81", "CNPJ 11222333000181", "CNPJ: 11 222 333 0001 81", "CNPJ 12.ABC.345/01DE-35", "NIRE 26201234567", "IE 1234567-89", "IE 110.042.490.114", "IE 062.307.904/0081", "IE 07300001001-09", "inscrição estadual 123.456.789"],
    ...["Chave 35261211222333000181550010000012341000012345", "Chave 3526 1211 2223 3300 0181 5500 1000 0012 3410 0001 2345", "Processo 0001234-56.2024.8.17.0001", "RE 574.706/PR", "recibo 12.34.56.789", "DAS 07.18.26345.1234567-8"],
    ...["85820000012-5 34560328263-1 26012345678-9 01234567890-1", "34191.79001 01043.510047 91020.150008 5 84410026000", "Agência 1234-5 conta 12345678-9", "conta 1.1.02.003.0001", "Pix 123e4567-e89b-12d3-a456-426614174000"],
    ...["NCM 8471.30.12, CFOP 6.108, CNAE 4711-3/02", "Qual a tributação do celular, NCM 85171300?", "NCM do celular: 8517.13.00", "fone de ouvido 8518.30.00", "microfone, NCM 85181090", "GTIN 7891234567895", "CFOP 5102 5405 6102 6108", "código de receita 8109, 2172"],
    ...["Lei Complementar 214/2025, art. 41, § 2º", "IN RFB 2.121/2022 e Lei 10.406/2002", "art. 3º, § 1º, da Lei 9.718/98", "PIS 1,65% e Cofins 7,6%", "PIS cumulativo 0,65%", "PIS a recolher 1234,56"],
    ...["faturou R$ 1.234.567,89 em 12/2026", "R$ 81.999.998,88", "saldo 1.234.567.890,12", "12345678901,50", "81999998888,50", "9.123.456 unidades", "1 x 3000 = 3.000", "40 2500 3000"],
    ...["de 01/01/2026 a 31/12/2026", "período 2026-12-01 a 2026-12-31", "nos anos 2023-2024", "81 2023-2024", "contato em 2023-2024", "contato: ramal 2030", "CEP 50030-230", "matrícula 12345678901", "RENAVAM 12345678901", "https://sistema.example/@joao"],
  ];
  expectAll(Object.fromEntries(kept.map((text) => [text, text])));
});

it("planilha: o título da coluna diz o que é o número solto; valor, CNPJ e NCM ficam", () => {
  expect(
    hidePersonalCells([
      ["Relatório de folha", "", "", ""],
      ["Nome", "CPF", "Celular", "Salário", "PIS/PASEP", "Documento"],
      ["Joana", "1234567890", "81999998888", "123456789", "12056412347", "11222333000181"],
      ["Rita", "52998224725", "33334444", "98765432", "120.56412.34-7", "52998224725"],
      ["Paulo", "", "8133334444 / 999998888", "", "", ""],
    ]).slice(2),
  ).toEqual([
    ["Joana", CPF, FONE, "123456789", PIS, "11222333000181"],
    ["Rita", CPF, FONE, "98765432", PIS, CPF],
    ["Paulo", "", `${FONE} / ${FONE}`, "", "", ""],
  ]);
  const goods = [["NCM", "Quantidade"], ["85171300", "81999998888"]];
  expect(hidePersonalCells(goods)).toEqual(goods);
});

it("o texto feito para travar não prende o servidor", () => {
  const pieces = ["a", "a.", "a@", "a@b.", "1", "9 ", "(81) ", "55 ", "123.", "123.456.789-", "cpf ", "cpf nº ", "cpf1", "pis", "fone:", "fonea ", "tel a b ", "9999-", "(81) 3333-4444/", " / 3333-4444", "é", "é ", "'", "-", " ", "\u00a0", "contatocontato ", "1234567890 ", "_@_", "81.é9 fone", "cpf\n1é "];
  const started = performance.now();
  const slow = pieces.filter((piece) => {
    const at = performance.now();
    hidePersonalData(piece.repeat(300_000 / piece.length));
    return performance.now() - at > 3_000;
  });
  expect(slow).toEqual([]);
  expect(performance.now() - started).toBeLessThan(30_000);
}, 60_000);

describe("texto que o banco aceita", () => {
  it("sai o caractere nulo e a metade de um emoji; o emoji inteiro fica", () => {
    expect(storable("a\u0000b")).toBe("ab");
    expect(storable("\udc4d👍\ud83d ok \ud83d")).toBe("👍 ok ");
  });

  it("o corte não parte um emoji no meio", () => {
    expect(clip("ok 👍 certo", 4)).toBe("ok ");
    expect(clip("ok 👍 certo", 5)).toBe("ok 👍");
    expect(clip("curto", 80)).toBe("curto");
  });
});
