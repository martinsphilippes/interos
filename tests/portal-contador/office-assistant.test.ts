/** Assistente de IA: cota do mês, o que vai do cliente e do histórico, fontes numeradas e o que a tela recebe. Puro. */
import { describe, expect, it } from "vitest";
import {
  ASSISTANT_EXAMPLES,
  ASSISTANT_FAILURES,
  ASSISTANT_FILE_MAX_BYTES,
  ASSISTANT_HISTORY_MAX_TEXT,
  ASSISTANT_MAX_CHAT_QUESTIONS,
  ASSISTANT_MAX_QUESTION,
  ASSISTANT_MAX_TITLE,
  AnswerBuilder,
  OFFICIAL_DOMAINS,
  answerCostMicros,
  assistantFileKind,
  assistantFileProblem,
  assistantLimit,
  assistantQuota,
  chatHistory,
  chatTitle,
  clientFacts,
  costLabel,
  isChatFull,
  isStuck,
  officialUrl,
  questionWeight,
  quotaNotice,
  quotaProblem,
  safeUrl,
  sourceHost,
  turnView,
  type AssistantTurn,
} from "@/domain/partners/office-assistant";

describe("perguntas do mês", () => {
  it("avisa perto do fim, trava no fim e diz quando volta", () => {
    expect(assistantQuota(0, 100, "2026-12")).toEqual({ used: 0, limit: 100, left: 100, state: "ok", renewsOn: "2027-01-01" });
    expect(assistantQuota(79, 100, "2026-09").state).toBe("ok");
    expect(assistantQuota(80, 100, "2026-09")).toMatchObject({ state: "perto", left: 20, renewsOn: "2026-10-01" });
    expect(assistantQuota(100, 100, "2026-01")).toMatchObject({ state: "esgotado", left: 0, renewsOn: "2026-02-01" });
  });

  it("limite reduzido depois de usado não fica negativo", () => {
    expect(assistantQuota(60, 50, "2026-12")).toMatchObject({ left: 0, state: "esgotado" });
  });

  it("sem número na ficha do escritório, vale o padrão", () => {
    expect(assistantLimit(undefined)).toBe(100);
    expect(assistantLimit(300)).toBe(300);
  });

  it("diz por que a pergunta não cabe", () => {
    const at = (used: number) => assistantQuota(used, 100, "2026-12");
    expect(quotaProblem(at(99), 1)).toBeNull();
    expect(quotaProblem(at(97), 3)).toBeNull();
    expect(quotaProblem(at(100), 1)).toBe("As 100 perguntas deste mês acabaram. Elas voltam em 01/01. Se o escritório precisa de mais, fale com a Intercert.");
    expect(quotaProblem(at(98), 3)).toContain("conta por 3, e restam 2 neste mês");
    expect(quotaProblem(at(99), 3)).toContain("resta 1 neste mês");
  });

  it("avisa o responsável só quando passou de 80% ou acabou", () => {
    const notice = (used: number) => quotaNotice(assistantQuota(used, 100, "2026-12"), "2026-12");
    const body = "Elas voltam em 01/01. Se o escritório precisa de mais, fale com a Intercert.";
    expect(notice(79)).toBeNull();
    expect(notice(80)).toEqual({ title: "Assistente de IA: 80 das 100 perguntas de dezembro já foram", body });
    expect(notice(100)).toEqual({ title: "Assistente de IA: as 100 perguntas de dezembro acabaram", body });
  });

  it("a conversa enche com 20 respostas; a que falhou não ocupa lugar", () => {
    const turns = (n: number, status: AssistantTurn["status"]) => Array.from({ length: n }, () => ({ status }));
    expect(isChatFull([...turns(ASSISTANT_MAX_CHAT_QUESTIONS - 1, "pronta"), ...turns(5, "falhou")])).toBe(false);
    expect(isChatFull(turns(ASSISTANT_MAX_CHAT_QUESTIONS, "pronta"))).toBe(true);
  });

  it("arquivo conta por três uma vez só na conversa, e só se a resposta veio", () => {
    const file = { name: "a.pdf", size: 10, sha256: "aa" };
    expect(questionWeight(undefined, [])).toBe(1);
    expect(questionWeight(file, [])).toBe(3);
    expect(questionWeight(file, [{ status: "pronta", file }])).toBe(1);
    expect(questionWeight(file, [{ status: "falhou", file }])).toBe(3);
    expect(questionWeight(file, [{ status: "pronta", file: { ...file, sha256: "bb" } }])).toBe(3);
    // Sem a impressão digital (o navegador não calculou), a tela diz o maior: quem conta é o servidor.
    expect(questionWeight({ sha256: "" }, [{ status: "pronta", file }, { status: "respondendo", file: { sha256: "" } }])).toBe(3);
  });

  it("resposta parada há mais de cinco minutos não chega mais", () => {
    const now = new Date("2026-12-28T12:10:00Z");
    expect(isStuck({ status: "respondendo", createdAt: "2026-12-28T12:06:00Z" }, now)).toBe(false);
    expect(isStuck({ status: "respondendo", createdAt: "2026-12-28T12:04:00Z" }, now)).toBe(true);
    expect(isStuck({ status: "pronta", createdAt: "2026-12-28T10:00:00Z" }, now)).toBe(false);
  });
});

describe("o que sai daqui para a IA", () => {
  it("do cliente vai a regra, nunca quem é", () => {
    const client = { document: "11222333000181", taxRegime: "simples" as const, city: "Recife", state: "PE", tags: ["Tem folha", "Amiga da Dona Rita"] };
    expect(clientFacts(client)).toBe("Simples Nacional, em Recife/PE. Tem folha.");
    expect(clientFacts({ document: "52998224725" })).toBe("Pessoa física.");
    expect(clientFacts({ document: "11222333000181", state: "SP" })).toBe("Empresa, regime tributário não informado, em SP.");
  });

  it("o histórico leva só o que foi respondido, sem as marcas e com o endereço das fontes", () => {
    const history = chatHistory([
      { status: "pronta", question: "Prazo das férias?", answer: "Dois dias antes[^1].", sources: [{ url: "https://www.planalto.gov.br/clt", title: "CLT" }] },
      { status: "falhou", question: "E a rescisão?" },
      { status: "pronta", question: "O que é isto?", answer: "Uma guia.", file: { name: "guia.pdf", size: 1, sha256: "a" } },
      { status: "respondendo", question: "E agora?" },
    ]);
    expect(history).toEqual([
      { role: "user", text: "Prazo das férias?" },
      { role: "assistant", text: "Dois dias antes.\n\nFontes: https://www.planalto.gov.br/clt" },
      { role: "user", text: "[Pergunta feita com um arquivo]\nO que é isto?" },
      { role: "assistant", text: "Uma guia." },
    ]);
  });

  it("a conversa comprida leva só as mais recentes, sem pular nenhuma no meio", () => {
    const turn = (question: string, size: number) => ({ status: "pronta" as const, question, answer: "x".repeat(size) });
    const kept = chatHistory([turn("1", 10), turn("2", ASSISTANT_HISTORY_MAX_TEXT), turn("3", 100), turn("4", 100)]);
    expect(kept.flatMap((m) => (m.role === "user" ? [m.text] : []))).toEqual(["3", "4"]);
  });
});

describe("título da conversa", () => {
  it("é o começo da pergunta, sem cortar palavra", () => {
    expect(chatTitle("  Qual o prazo do DAS?\nÉ do Simples. ")).toBe("Qual o prazo do DAS?");
    const long = chatTitle("Como calcular o Fator R e em que situação a empresa de serviços passa do Anexo V para o Anexo III?");
    expect(long).toBe("Como calcular o Fator R e em que situação a empresa de serviços passa do Anexo…");
    expect(long.length).toBeLessThanOrEqual(ASSISTANT_MAX_TITLE);
    expect(chatTitle("x".repeat(200))).toHaveLength(ASSISTANT_MAX_TITLE);
    // O emoji que cairia bem no corte sai inteiro: a metade dele derrubaria a gravação.
    expect(chatTitle(`${"x".repeat(ASSISTANT_MAX_TITLE - 2)}👍👍`)).toBe(`${"x".repeat(ASSISTANT_MAX_TITLE - 2)}…`);
    expect(chatTitle("\n")).toBe("Conversa");
  });
});

describe("arquivo da pergunta", () => {
  it("reconhece pelo nome e recusa com o motivo", () => {
    expect(["a.PDF", "nota.xml", "b.xlsx", "c.csv", "d.jpeg", "e.zip", "sem"].map(assistantFileKind)).toEqual(["pdf", "texto", "planilha", "planilha", "imagem", null, null]);
    expect(assistantFileProblem({ name: "nota.xml", size: 1000 })).toBeNull();
    expect(assistantFileProblem({ name: "e.zip", size: 1000 })).toContain("tipo de arquivo não serve");
    expect(assistantFileProblem({ name: "a.pdf", size: 0 })).toBe("O arquivo está vazio.");
    expect(assistantFileProblem({ name: "a.pdf", size: ASSISTANT_FILE_MAX_BYTES + 1 })).toContain("passa de 4 MB");
  });
});

describe("a resposta, conforme chega", () => {
  const url = "https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp123.htm";

  it("numera a fonte no fim do trecho, antes do espaço e da quebra", () => {
    const b = new AnswerBuilder();
    const out: string[] = [];
    out.push(b.add("O Fator R é "), b.add("a folha dividida "));
    out.push(b.add("pela receita.\n"));
    b.cite({ url, title: "LC 123" });
    out.push(b.endBlock(), b.add("- Se der 28% ou mais, Anexo III"));
    b.cite({ url, title: "LC 123" });
    b.cite({ url: "https://www.gov.br/receitafederal/x", title: "" });
    out.push(b.endBlock(), b.add("."));
    expect(b.answer).toBe("O Fator R é a folha dividida pela receita.[^1]\n- Se der 28% ou mais, Anexo III[^1][^2].");
    // O que foi mandado à tela, somado, é a própria resposta.
    expect(out.join("")).toBe(b.answer);
    expect(b.sources).toEqual([
      { url, title: "LC 123" },
      { url: "https://www.gov.br/receitafederal/x", title: "gov.br" },
    ]);
  });

  it("a marca que a IA escreve por conta própria não vira número de fonte, nem partida em dois pedaços", () => {
    const b = new AnswerBuilder();
    const out = [b.add("A regra[^1] vale"), b.add(" [")];
    out.push(b.add("^2], veja [^^3] e [a lei](https://www.gov.br/x)"));
    b.cite({ url, title: "LC 123" });
    out.push(b.endBlock(), b.add(" Fim ["));
    expect(b.answer).toBe("A regra[1] vale [2], veja [3] e [a lei](https://www.gov.br/x)[^1] Fim");
    expect(out.join("")).toBe(b.answer);
  });

  it("o que o banco recusaria não chega à resposta nem ao título da fonte", () => {
    const b = new AnswerBuilder();
    b.add("Certo\u0000 \ud83d. 👍");
    b.cite({ url, title: "LC\u0000 123" });
    b.endBlock();
    expect(b).toMatchObject({ answer: "Certo . 👍[^1]", sources: [{ title: "LC 123" }] });
  });

  it("endereço que não é de internet não vira fonte", () => {
    const b = new AnswerBuilder();
    b.add("Texto");
    b.cite({ url: "javascript:alert(1)", title: "x" });
    b.cite({ url: "nada", title: "x" });
    b.endBlock();
    expect(b).toMatchObject({ answer: "Texto", sources: [] });
    expect(safeUrl("ftp://x")).toBeNull();
  });

  it("no texto, só endereço de site oficial vira link", () => {
    for (const good of [url, "http://gov.br", "https://portal.cfc.org.br/a", "https://www.tst.jus.br/x?y=1"]) expect(officialUrl(good), good).not.toBeNull();
    for (const bad of ["https://gov.br.golpe.com", "https://meugov.br", "https://planalto.gov.br@golpe.com/x", "https://golpe.com/?u=https://gov.br", "javascript:alert(1)", "gov.br"]) expect(officialUrl(bad), bad).toBeNull();
  });

  it("mostra de quem é a fonte", () => {
    expect(sourceHost(url)).toBe("planalto.gov.br");
    expect(sourceHost("https://www8.receita.fazenda.gov.br/a")).toBe("receita.fazenda.gov.br");
  });
});

describe("custo, falhas e exemplos", () => {
  it("confere com a conta apresentada: US$ 0,03 sem busca e US$ 0,09 com duas", () => {
    const none = { cacheRead: 0, cacheWrite: 0 };
    expect(answerCostMicros("claude-sonnet-5-6", { ...none, input: 6000, output: 1500, searches: 0 })).toBe(27_000);
    expect(answerCostMicros("claude-sonnet-5-6", { ...none, input: 26_000, output: 1500, searches: 2 })).toBe(87_000);
    expect(answerCostMicros("claude-opus-5-6", { ...none, input: 6000, output: 1500, searches: 0 })).toBe(54_000);
    expect(answerCostMicros("claude-sonnet-5-6", { input: 0, output: 0, cacheRead: 1000, cacheWrite: 1000, searches: 0 })).toBe(2600);
  });

  it("mostra o custo em dólar, com centavos", () => {
    expect([0, 27_000, 1_234_560_000].map((m) => costLabel(m).replace(/\u00a0/g, " "))).toEqual(["US$ 0,00", "US$ 0,03", "US$ 1.234,56"]);
  });

  it("toda falha diz que a pergunta não contou", () => {
    for (const text of Object.values(ASSISTANT_FAILURES)) expect(text).toMatch(/não contou/);
  });

  it("domínios no formato que a busca aceita e exemplos que cabem no campo", () => {
    for (const d of OFFICIAL_DOMAINS) expect(d).toMatch(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/);
    for (const e of ASSISTANT_EXAMPLES) expect(e.question.length).toBeLessThan(ASSISTANT_MAX_QUESTION);
  });
});

describe("o que a tela recebe", () => {
  const now = new Date("2026-12-28T12:00:00Z");
  const at = "2026-12-28T11:59:00Z";
  const turn = (data: Partial<AssistantTurn> = {}): AssistantTurn => ({ id: "t", organizationId: "org", createdAt: at, updatedAt: at, officeId: "e", chatId: "c", ownerId: "p", question: "?", status: "pronta", weight: 3, month: "2026-12", ...data });

  it("só o que ela mostra: nem quem perguntou, nem o peso, nem o que a pessoa contou à Intercert", () => {
    const file = { name: "a.pdf", size: 1, sha256: "f" };
    expect(turnView(turn({ answer: "R", file, helpful: false, feedback: "Faltou o artigo" }), now)).toEqual({ id: "t", question: "?", file: { name: "a.pdf", sha256: "f" }, status: "pronta", answer: "R", sources: [], helpful: false, told: true, at });
  });

  it("a falha vem com a frase; a que ficou presa aparece como interrompida, antes de a varredura passar", () => {
    expect(turnView(turn({ status: "falhou", failure: "recusada" }), now)).toMatchObject({ status: "falhou", failure: ASSISTANT_FAILURES.recusada });
    expect(turnView(turn({ status: "respondendo" }), now)).toMatchObject({ status: "respondendo", failure: undefined });
    expect(turnView(turn({ status: "respondendo", createdAt: "2026-12-28T11:50:00Z" }), now)).toMatchObject({ status: "falhou", failure: ASSISTANT_FAILURES.interrompida });
  });

  it("resposta de mais de 60 dias pede para conferir de novo", () => {
    expect(turnView(turn({ createdAt: "2026-10-30T12:00:00Z" }), now).old).toBeUndefined();
    expect(turnView(turn({ createdAt: "2026-10-28T12:00:00Z" }), now).old).toBe(true);
  });
});
