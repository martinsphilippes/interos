/** Modelos de mensagem do ConnectInter (src/domain/partners/office-chat-templates.ts) e textos das recusas. Puro. */
import { describe, expect, it } from "vitest";
import { placeholdersValid } from "../../src/domain/message-variables";
import { refusalText } from "../../src/domain/partners/office-chat-errors";
import {
  AUTO_FIELDS,
  STANDARD_TEMPLATES,
  TEMPLATE_TEXT_MAX,
  checkTemplate,
  currentStandard,
  draftPreview,
  fieldsIn,
  putField,
  missingStandards,
  parseTemplateText,
  standardTemplate,
  templateCategoryOf,
  templateExamples,
  templateProblem,
  templateReading,
  templateStatusOf,
  templateText,
  templateValues,
  unknownFields,
  usableTemplate,
  withoutExample,
  type ChatTemplate,
} from "../../src/domain/partners/office-chat-templates";

describe("escrever um modelo", () => {
  it("troca as chaves por números, reconhece os campos do portal e repete o número do campo repetido", () => {
    expect(parseTemplateText("Olá, {contato}! A {empresa} tem {assunto do mês} pendente. {Contato}, responda aqui.")).toEqual({
      body: "Olá, {{1}}! A {{2}} tem {{3}} pendente. {{1}}, responda aqui.",
      fields: [{ key: "contato", label: "Contato" }, { key: "cliente", label: "Cliente" }, { key: "livre", label: "Assunto do mês" }],
    });
    expect(parseTemplateText("Seu prazo é {mês}, e o {MES} acaba.")).toMatchObject({ body: "Seu prazo é {{1}}, e o {{1}} acaba.", fields: [{ key: "mes" }] });
    expect(parseTemplateText("Sem campo nenhum.")).toEqual({ body: "Sem campo nenhum.", fields: [] });
    expect(parseTemplateText("Oi\r\n\r\n\r\n\r\ntudo bem?")).toMatchObject({ body: "Oi\n\ntudo bem?" });
  });

  it("diz antes o que a Meta recusaria", () => {
    const error = (text: string) => (parseTemplateText(text) as { error?: string }).error;
    expect(error(" ")).toBe("Escreva a mensagem.");
    expect(error("{cliente}, bom dia")).toContain("começar nem terminar");
    expect(error("Bom dia, {cliente}!")).toContain("começar nem terminar");
    expect(error("Olá {contato} {cliente} tudo bem")).toContain("Dois campos juntos");
    expect(error("Olá { } tudo bem")).toContain("campo sem nome");
    expect(error("Olá {cliente tudo bem")).toContain("não fechada");
    expect(error("Olá {{1}} tudo bem")).toContain("não fechada");
    expect(error("a".repeat(TEMPLATE_TEXT_MAX + 1))).toContain("1024");
    expect(error(`Oi ${Array.from({ length: 9 }, (_, i) => `x {campo ${i}}`).join(" ")} fim`)).toContain("No máximo 8");
    expect(error("Prazo de {cliente}: {assunto}. Até logo")).toBeUndefined();
  });

  it("enquanto se escreve, pede a amostra de cada campo e mostra como a mensagem chega", () => {
    // Pela metade, com campo na ponta e chave aberta: a tela já sabe o que pedir.
    const text = "Olá, {contato}! Sobre {assunto}: {Assunto} e {";
    const fields = fieldsIn(text);
    expect(fields).toEqual([{ key: "contato", label: "Contato" }, { key: "livre", label: "Assunto" }]);
    expect(draftPreview(text, fields, templateExamples(fields))).toBe("Olá, Joana! Sobre {assunto}: {Assunto} e {");
    expect(draftPreview(text, fields, templateExamples(fields, [undefined, "a certidão"]))).toBe("Olá, Joana! Sobre a certidão: a certidão e {");
    expect(fieldsIn("Sem campo, só { } e {}.")).toEqual([]);
  });

  it("confere o nome", () => {
    expect(checkTemplate({ title: "  Cobrar   documentos ", text: "Oi, tudo bem?" })).toMatchObject({ title: "Cobrar documentos" });
    expect(checkTemplate({ title: "ab", text: "Oi, tudo bem?" })).toMatchObject({ about: "nome" });
    expect(checkTemplate({ title: "Cobrar documentos", text: "" })).toMatchObject({ about: "texto" });
    expect(checkTemplate({ title: "a".repeat(41), text: "Oi, tudo bem?" })).toHaveProperty("error");
  });
});

describe("pôr um campo no texto", () => {
  it.each([
    ["Oi, !", 4, 4, "Oi, {contato}!", 4],
    ["Oi", 2, 2, "Oi {contato}", 3],
    ["Oi, tudo bem?", 4, 4, "Oi, {contato} tudo bem?", 4],
    ["Oi, {cliente}{mês}", 13, 13, "Oi, {cliente} {contato} {mês}", 14],
    ["Oi, fulano!", 4, 10, "Oi, {contato}!", 4],
    ["", 0, 0, "{contato}", 0],
    // O cursor no fim da palavra, com o lugar do campo já deixado.
    ["Ficou para . Confirma?", 10, 10, "Ficou para {contato}. Confirma?", 11],
    ["Ficou para (ver anexo)", 10, 10, "Ficou para {contato} (ver anexo)", 11],
  ])("%j, de %i a %i", (text, from, to, out, at) => {
    expect(putField(text, from, to, "contato")).toEqual({ text: out, at });
  });
});

describe("os quatro de todo escritório", () => {
  it("seguem as regras da Meta, com o nome do escritório e amostras inventadas em todos os campos", () => {
    for (const kind of STANDARD_TEMPLATES) {
      const t = standardTemplate(kind, "Silva & Souza {Contábil}");
      expect(t.body).toContain("escritório Silva & Souza Contábil");
      expect(placeholdersValid(t.body)).toBe(true);
      expect(t.examples).toHaveLength(t.fields.length);
      expect(t.examples.every((e) => e.trim().length >= 3)).toBe(true);
    }
    expect(standardTemplate("pedido", "Silva").examples).toEqual(["novembro de 2026", "Mercado São José", "extrato do banco e notas de compra"]);
    expect(standardTemplate("retomar", "Silva").examples).toEqual(["Ana", "a certidão que você pediu"]);
  });

  it("vale o aprovado; dois aprovados, o mais novo; nenhum, o mais novo mostra a situação", () => {
    const t = (id: string, status: ChatTemplate["status"], createdAt: string, standard: ChatTemplate["standard"] = "documento") => ({ id, status, createdAt, standard });
    expect(currentStandard([t("a", "aprovado", "1"), t("b", "analise", "2")], "documento")?.id).toBe("a");
    expect(currentStandard([t("a", "aprovado", "1"), t("b", "aprovado", "2")], "documento")?.id).toBe("b");
    expect(currentStandard([t("a", "recusado", "1"), t("b", "analise", "2")], "documento")?.id).toBe("b");
    expect(currentStandard([t("a", "desligado", "1")], "documento")).toBeUndefined();
    expect(currentStandard([t("a", "aprovado", "1", "aviso")], "documento")).toBeUndefined();
  });
});

describe("usar um modelo", () => {
  const { body, fields } = standardTemplate("documento", "Silva");

  it("preenche com o que o portal sabe; o digitado vale por cima, numa linha só", () => {
    const { values, missing } = templateValues(fields, { cliente: "Mercado São José", documento: "DAS de novembro\n de  2026" });
    expect(missing).toEqual([]);
    expect(templateText({ body }, values)).toBe("Olá! Aqui é do escritório Silva. Segue um documento de Mercado São José: DAS de novembro de 2026.\n\nSe tiver dúvida, responda por aqui.");
    expect(templateValues(fields, { cliente: "Mercado São José", documento: "x" }, ["Mercado Filial"]).values[0]).toBe("Mercado Filial");
    expect(templateValues(fields, { cliente: "Mercado São José" }).missing).toEqual(["Documento"]);
    expect(templateValues([{ key: "livre", label: "Assunto" }], AUTO_FIELDS.cliente as object).missing).toEqual(["Assunto"]);
  });

  it("mostra os campos pelo nome, e pergunta os de modelo criado fora do portal", () => {
    expect(templateReading({ body, fields })).toContain("Segue um documento de {Cliente}: {Documento}.");
    expect(unknownFields("Oi {{1}}, sobre {{2}}")).toEqual([{ key: "livre", label: "Campo 1" }, { key: "livre", label: "Campo 2" }]);
  });

  it("a amostra dos campos do portal já vem, e a dos livres é de quem escreve", () => {
    const fields = [{ key: "atendente", label: "Atendente" }, { key: "livre", label: "Assunto" }, { key: "livre", label: "Quando" }] as const;
    expect(templateExamples(fields, ["ignorado", " a  certidão "])).toEqual(["Ana", "a certidão", ""]);
    expect(withoutExample(fields, ["Ana", "a certidão", ""])).toEqual(fields[2]);
    expect(withoutExample(fields, ["Ana", "a certidão", "sexta"])).toBeUndefined();
  });

  it("dos quatro prontos, faltam os que não existem e os que a Meta recusou", () => {
    const made = (standard: ChatTemplate["standard"], status: ChatTemplate["status"]) => ({ standard, status, createdAt: "2026-12-01T00:00:00.000Z" });
    expect(missingStandards([])).toEqual(["documento", "pedido", "retomar", "aviso"]);
    expect(missingStandards([made("documento", "aprovado"), made("pedido", "analise"), made("retomar", "recusado"), made("aviso", "pausado"), made(undefined, "aprovado")])).toEqual(["retomar"]);
    expect(missingStandards([made("documento", "desligado"), made("pedido", "aprovado"), made("retomar", "aprovado"), made("aviso", "aprovado")])).toEqual(["documento"]);
  });

  it("diz em português por que um modelo não serve", () => {
    expect([templateProblem({ status: "aprovado", reason: "x" }), templateProblem({ status: "analise" })]).toEqual([null, null]);
    expect(templateProblem({ status: "recusado", reason: "INCORRECT_CATEGORY" })).toContain("troque a marca de divulgação");
    expect(templateProblem({ status: "recusado", reason: "The variables are not in order." })).toBe("A Meta recusou: The variables are not in order.");
    expect(templateProblem({ status: "recusado" })).toContain("não disse por quê");
    expect(templateProblem({ status: "pausado", reason: "FIRST_PAUSE" })).toContain("volta sozinho");
    expect(templateProblem({ status: "desligado" })).toContain("Crie outro");
  });

  it("só o aprovado sai, e o que leva arquivo só com arquivo", () => {
    const t = { status: "aprovado", category: "utilidade", header: "documento" } as const;
    expect(usableTemplate(t, true)).toBe(true);
    expect(usableTemplate(t, false)).toBe(false);
    expect(usableTemplate({ ...t, header: undefined }, false)).toBe(true);
    expect(usableTemplate({ ...t, header: "outro" }, false)).toBe(false);
    expect(usableTemplate({ ...t, status: "pausado" }, true)).toBe(false);
    expect(usableTemplate({ ...t, category: "outra", header: undefined }, false)).toBe(false);
  });

  it("entende a situação e a categoria da Meta", () => {
    expect(["APPROVED", "PENDING", "REJECTED", "PAUSED", "DISABLED", "FLAGGED", undefined].map(templateStatusOf)).toEqual(["aprovado", "analise", "recusado", "pausado", "desligado", null, null]);
    expect(["UTILITY", "MARKETING", "AUTHENTICATION", undefined].map(templateCategoryOf)).toEqual(["utilidade", "divulgacao", "outra", "outra"]);
  });
});

describe("recusas do WhatsApp", () => {
  it("diz o que fazer; a desconhecida leva o texto e o código da Meta", () => {
    expect(refusalText(131026)).toBe("Este número não recebe WhatsApp, ou bloqueou o escritório.");
    expect(refusalText(190)).toContain("ligar o número de novo");
    expect(refusalText(999, "Algo deu errado.")).toBe("O WhatsApp recusou a mensagem: Algo deu errado (código 999).");
    expect(refusalText(undefined)).toBe("O WhatsApp recusou a mensagem.");
  });
});
