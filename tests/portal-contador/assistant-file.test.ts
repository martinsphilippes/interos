/** Assistente de IA: o arquivo da pergunta é reconhecido pelo conteúdo, perde o dado pessoal e sai com o motivo quando não serve. */
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { ASSISTANT_FILE_MAX_TEXT, ASSISTANT_SHEET_MAX_BYTES } from "@/domain/partners/office-assistant";
import { readQuestionFile } from "@/server/partners/assistant-file";

const read = (name: string, data: string | Buffer) => readQuestionFile(name, typeof data === "string" ? Buffer.from(data) : data);
const textOf = async (name: string, data: string | Buffer) => {
  const { content } = await read(name, data);
  return content.kind === "texto" ? content.text : content.kind;
};
const [PNG, JPG, WEBP] = ["\x89PNG\r\n\x1a\n…", "\xff\xd8\xff\xe0…", "RIFF\0\0\0\0WEBPVP8 "].map((s) => Buffer.from(s, "latin1"));

describe("arquivo da pergunta", () => {
  it("PDF e imagem vão inteiros; a imagem, com o tipo que ela tem de verdade", async () => {
    const pdf = Buffer.from("%PDF-1.7\n…");
    expect(await read("Guia.pdf", pdf)).toEqual({ file: { name: "Guia.pdf", size: pdf.length, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) }, content: { kind: "pdf", base64: pdf.toString("base64") } });
    const types = await Promise.all([PNG, JPG, WEBP].map(async (data) => (await read("foto.jpg", data)).content));
    expect(types).toMatchObject([{ mediaType: "image/png" }, { mediaType: "image/jpeg" }, { mediaType: "image/webp" }]);
  });

  it("o mesmo conteúdo tem a mesma impressão digital, com qualquer nome", async () => {
    const [a, b, c] = await Promise.all([read("a.txt", "texto"), read("b.txt", "texto"), read("a.txt", "outro")]);
    expect(a.file.sha256).toBe(b.file.sha256);
    expect(a.file.sha256).not.toBe(c.file.sha256);
  });

  it("o CSV é lido como planilha: o título da coluna diz o que é o CPF sem o zero, e a célula com ponto e vírgula vai entre aspas", async () => {
    expect(await textOf("folha.csv", 'Nome,CPF,Fone,Salário\n"Silva; Lia",1234567890,33334444,"1.234,50"\nRita,529.982.247-25,,900\n')).toBe('Nome;CPF;Fone;Salário\n"Silva; Lia";[CPF omitido];[telefone omitido];1.234,50\nRita;[CPF omitido];;900');
  });

  it("o limite é do que a pessoa mandou: a troca do dado pessoal, que deixa o texto maior, não recusa o arquivo", async () => {
    const lines = Array.from({ length: ASSISTANT_FILE_MAX_TEXT / 12 - 1 }, () => "52998224725").join("\n");
    const text = await textOf("cpfs.txt", lines);
    expect(text.length).toBeGreaterThan(ASSISTANT_FILE_MAX_TEXT);
    expect(text).not.toMatch(/\d/);
  });

  it("texto, XML e CSV perdem o dado pessoal; o CSV do Excel antigo mantém os acentos", async () => {
    expect(await textOf("folha.csv", Buffer.from("Nome;CPF\nJosé;529.982.247-25", "latin1"))).toBe("Nome;CPF\nJosé;[CPF omitido]");
    expect(await textOf("nota.xml", '\ufeff<?xml version="1.0"?><emit><CNPJ>11222333000181</CNPJ><email>ana@x.test</email></emit>')).toBe('<?xml version="1.0"?><emit><CNPJ>11222333000181</CNPJ><email>[e-mail omitido]</email></emit>');
  });

  it("planilha: as abas visíveis, cada uma com o nome, sem linha vazia nem ponto e vírgula sobrando", async () => {
    const book = new ExcelJS.Workbook();
    book.addWorksheet("Resumo").addRows([["Conta", "Valor", ""], [], ["Caixa", 1234.5, ""]]);
    book.addWorksheet("Sócios").addRows([["Joana", "529.982.247-25"]]);
    book.addWorksheet("Rascunho", { state: "hidden" }).addRow(["não vai"]);
    const data = Buffer.from(await book.xlsx.writeBuffer());
    expect(await textOf("balancete.xlsx", data)).toBe("Aba: Resumo\nConta;Valor\nCaixa;1234,5\n\nAba: Sócios\nJoana;[CPF omitido]");
  });

  it("planilha com mais linhas ou colunas do que cabe é recusada, em vez de lida pela metade; formatação vazia não conta", async () => {
    const sheet = async (fill: (s: ExcelJS.Worksheet) => void) => {
      const book = new ExcelJS.Workbook();
      const s = book.addWorksheet("Razão");
      s.addRow(["Conta", "Valor"]);
      fill(s);
      return Buffer.from(await book.xlsx.writeBuffer());
    };
    for (const fill of [(s: ExcelJS.Worksheet) => void (s.getCell("A9000").value = 1), (s: ExcelJS.Worksheet) => void (s.getCell("DA1").value = 1)]) await expect(read("razao.xlsx", await sheet(fill))).rejects.toThrow(/conteúdo demais/);
    const formatted = await sheet((s) => void (s.getCell("DA9000").font = { bold: true }));
    expect(await textOf("razao.xlsx", formatted)).toBe("Aba: Razão\nConta;Valor");
  });

  it("planilha pequena com um texto enorme repetido é recusada antes de encher a memória", async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("A");
    const text = "x".repeat(30_000);
    for (let r = 1; r <= 5_000; r++) sheet.addRow(Array.from({ length: 20 }, () => text));
    const data = Buffer.from(await book.xlsx.writeBuffer({ useSharedStrings: true } as never));
    expect(data.length).toBeLessThan(ASSISTANT_SHEET_MAX_BYTES);
    // Três bilhões de letras, se alguém juntasse.
    await expect(read("bomba.xlsx", data)).rejects.toThrow(/conteúdo demais/);
  }, 60_000);

  it("recusa com o motivo o que não dá para ler", async () => {
    for (const [name, data, reason] of [
      ["programa.exe", "MZ", /tipo de arquivo não serve/],
      ["vazio.pdf", "", /está vazio/],
      ["falso.pdf", "isto não é PDF", /corrompido/],
      ["foto.jpg", "ftypheic", /corrompido/],
      ["nota.xml", "<a>\0</a>", /corrompido/],
      ["folha.csv", "a;b\n\0;1", /corrompido/],
      ["vazia.csv", ";;\n;\n", /não tem texto/],
      ["planilha.xlsx", "PK", /planilha/],
      ["enorme.xlsx", "x".repeat(ASSISTANT_SHEET_MAX_BYTES + 1), /A planilha passa de 1,4 MB/],
      ["brancos.txt", " \n\t ", /não tem texto/],
      ["razao.txt", "a".repeat(ASSISTANT_FILE_MAX_TEXT + 1), /conteúdo demais/],
    ] as const)
      await expect(read(name, data), name).rejects.toThrow(reason);
  });

  it("o nome fica sem caminho", async () => {
    expect((await read("../../pasta/nota.txt", "x")).file.name).not.toMatch(/[\\/]/);
  });
});
