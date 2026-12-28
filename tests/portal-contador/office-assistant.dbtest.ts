/**
 * Assistente de IA no banco (seção 8.7): a reserva do mês (mesmo com várias perguntas ao mesmo tempo), a devolução de
 * quem falha, o envio repetido, a conversa que é só de quem perguntou, os avisos de limite, a rota em fluxo e a varredura.
 * A IA é um servidor falso no mesmo formato: nada sai daqui nem custa.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { create, getById, list, update } from "@/server/db";
import { closeDocdb, docdb } from "@/server/docdb";
import { COLLECTIONS, type DomainEvent, type Notification } from "@/domain/types";
import { ASSISTANT_FAILURES, assistantUsageId, type AssistantChat, type AssistantLine, type AssistantTurn, type AssistantUsage } from "@/domain/partners/office-assistant";
import { officeClientId, type OfficeClient } from "@/domain/partners/office-clients";
import { membershipId, type PartnerNotice, type PartnerOffice } from "@/domain/partners/types";
import type { PartnerContext } from "@/server/auth/partner-session";
import { askAssistant } from "@/server/accountant-portal/assistant-http";
import { answerTurn, assistantComments, assistantMonth, assistantUsage, changeChat, failQuestion, rateAnswer, removeChat, startQuestion, sweepAssistant, turnsOf, type QuestionInput } from "@/server/partners/assistant";
import { fakeAnswer, fakeSearch, fakeText, startFakeAnthropic, type FakeAnthropic } from "./fake-anthropic";

const background: Promise<unknown>[] = [];
vi.mock("next/server", async (original) => ({ ...(await original<object>()), after: (work: () => Promise<unknown>) => void background.push(work()) }));

const RUN = `ai${Date.now().toString(36)}`;
const [A, B, C, D] = ["a", "b", "c", "d"].map((x) => `${RUN}_${x}`);
const [ANA, BRUNO, CARLA, DANI, SAIU] = ["ana", "bruno", "carla", "dani", "saiu"].map((x) => `pu_${RUN}_${x}`);
const person = (id: string, name: string) => ({ kind: "parceiro" as const, id, name });
const [ana, bruno] = [person(ANA, "Ana Souza"), person(BRUNO, "Bruno Dias")];
const NOW = new Date("2026-12-28T15:00:00Z");
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const PLANALTO = { url: "https://www.planalto.gov.br/lcp123.htm", title: "LC 123" };
const [PADARIA, OUTRA] = [officeClientId(A, "11222333000181"), officeClientId(B, "11444777000161")];
const PDF = { name: "Holerite Joana.pdf", size: 1000, sha256: "f".repeat(64) };

let codes = 0;
const code = () => `${RUN}-pergunta-${++codes}`;
const q = (over: Partial<QuestionInput> = {}): QuestionInput => ({ code: code(), question: "Qual é o Fator R?", ...over });
const officeOf = async (id: string) => (await getById<PartnerOffice>(COLLECTIONS.partnerOffices, id))!;
const usageOf = async (id: string, month = "2026-12") => await getById<AssistantUsage>(COLLECTIONS.partnerAiUsage, assistantUsageId(id, month));
const turnOf = async (id: string) => await getById<AssistantTurn>(COLLECTIONS.partnerAiTurns, id);
const chatOf = async (id: string) => await getById<AssistantChat>(COLLECTIONS.partnerAiChats, id);
const noticesOf = (officeId: string) => list<PartnerNotice>(COLLECTIONS.partnerNotices, { where: [["officeId", "==", officeId]] });
const good = (text = "É a folha dividida pela receita.") => fakeAnswer([fakeSearch("fator r"), fakeText(text, PLANALTO)], { usage: { input_tokens: 1000, output_tokens: 100, searches: 1 } });

let api: FakeAnthropic;
/** Pergunta e espera a resposta, como a rota faz. */
async function ask(officeId: string, input: Partial<QuestionInput> = {}, actor = ana, now = NOW) {
  const office = await officeOf(officeId);
  const { turn, context } = await startQuestion(office, q(input), actor, now);
  return answerTurn(office, turn, context!, undefined, () => undefined);
}

beforeAll(async () => {
  api = await startFakeAnthropic();
  for (const [id, assistantQuestions] of [[A, undefined], [B, 5], [C, 10], [D, 4]] as const) {
    await create<PartnerOffice>(COLLECTIONS.partnerOffices, { name: `Escritório ${id}`, document: "45678912000155", kind: "contabil", status: "ativo", submodules: ["meus-clientes", "assistente"], assistantQuestions, salesRepId: id === C ? `user_${RUN}` : undefined }, id);
  }
  for (const [id, name] of [[ANA, "Ana Souza"], [BRUNO, "Bruno Dias"], [CARLA, "Carla Luz"], [DANI, "Dani Reis"]]) await create(COLLECTIONS.partnerUsers, { name, email: `${id}@x.test`, active: true } as never, id);
  const base = { invitedAt: NOW.toISOString(), invitedBy: "user_admin", invitedByKind: "interno" };
  for (const office of [A, B, C, D]) for (const [id, role] of [[ANA, "responsavel"], [BRUNO, "operador"], [CARLA, "consulta"]]) await create(COLLECTIONS.partnerMemberships, { ...base, officeId: office, partnerUserId: id, role, status: "ativo" } as never, membershipId(office, id));
  for (const [office, document] of [[A, "11222333000181"], [B, "11444777000161"]]) await create<OfficeClient>(COLLECTIONS.partnerOfficeClients, { officeId: office, document, tradeName: "Padaria da Joana", status: "ativo", source: "manual", taxRegime: "simples", city: "Recife", state: "PE" }, officeClientId(office, document));
});
afterAll(async () => {
  await api.close();
  const sql = docdb.sql();
  const like = `${RUN}%`;
  for (const table of ["partner_ai_chats", "partner_ai_turns", "partner_ai_usage", "partner_notices", "partner_office_clients", "partner_memberships"]) await sql.unsafe(`delete from interos.${table} where data->>'officeId' like $1`, [like]);
  await sql`delete from interos.partner_users where id like ${`pu_${RUN}%`}`;
  await sql`delete from interos.events where data->'payload'->>'officeId' like ${like}`;
  await sql`delete from interos.notifications where data->>'userId' = ${`user_${RUN}`}`;
  await sql`delete from interos.partner_offices where id like ${like}`;
  await closeDocdb();
});
beforeEach(() => {
  api.reset();
  vi.stubEnv("ANTHROPIC_BASE_URL", api.url);
  vi.stubEnv("ANTHROPIC_API_KEY", `chave-de-teste-${Math.random()}`);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("perguntar", () => {
  it("a primeira pergunta abre a conversa, reserva o lugar no mês e guarda a resposta com a fonte e o custo", async () => {
    const office = await officeOf(A);
    const start = await startQuestion(office, q({ question: "  Fator R do 529.982.247-25?  ", clientId: PADARIA }), ana, NOW);
    expect(start.quota).toMatchObject({ used: 1, limit: 100, left: 99, state: "ok" });
    expect(start.turn).toMatchObject({ question: "Fator R do [CPF omitido]?", status: "respondendo", weight: 1, month: "2026-12", ownerId: ANA });
    expect(start.context).toEqual({ history: [], facts: "Simples Nacional, em Recife/PE." });
    expect(await usageOf(A)).toMatchObject({ used: 1, tries: 1, answers: 0, byPerson: { [ANA]: 1 } });

    api.reply(good());
    const pieces: string[] = [];
    const settled = await answerTurn(office, start.turn, start.context!, undefined, (p) => void pieces.push(p.kind === "texto" ? p.text : `[${p.query}]`));
    expect(pieces.join("")).toBe("[fator r]É a folha dividida pela receita.[^1]");
    expect(settled.turn).toMatchObject({ status: "pronta", answer: "É a folha dividida pela receita.[^1]", sources: [PLANALTO] });
    expect(settled.turn).toEqual(await turnOf(start.turn.id));
    expect(await usageOf(A)).toMatchObject({ used: 1, answers: 1, searches: 1, costMicros: 2000 + 1000 + 10_000 });
    expect(await chatOf(start.turn.chatId)).toMatchObject({ title: "Fator R do [CPF omitido]?", shared: false, ownerId: ANA, ownerName: "Ana Souza", clientId: PADARIA });
    // Nada que diga quem é: nem o nome do cliente nem o da pessoa.
    const sent = JSON.stringify(api.requests);
    for (const secret of ["Joana", "Ana Souza", ANA, A, "529.982"]) expect(sent).not.toContain(secret);
  });

  it("a seguinte leva a conversa junto e o mesmo cliente, sem poder trocar", async () => {
    const office = await officeOf(A);
    const [chat] = await list<AssistantChat>(COLLECTIONS.partnerAiChats, { where: [["officeId", "==", A]] });
    api.reply(good("28% ou mais."));
    const start = await startQuestion(office, q({ chatId: chat.id, clientId: OUTRA, question: "E qual é o mínimo?" }), ana, later(1));
    expect(start.context).toMatchObject({ facts: "Simples Nacional, em Recife/PE.", history: [{ role: "user", text: "Fator R do [CPF omitido]?" }, { role: "assistant" }] });
    await answerTurn(office, start.turn, start.context!, undefined, () => undefined);
    expect((await turnsOf(chat)).map((t) => t.question)).toEqual(["Fator R do [CPF omitido]?", "E qual é o mínimo?"]);
    expect(await chatOf(chat.id)).toMatchObject({ title: chat.title, clientId: PADARIA, lastAt: later(1).toISOString() });
  });

  it("recusa a vazia, a comprida demais e a que fala de cliente de outro escritório", async () => {
    const office = await officeOf(A);
    const before = await usageOf(A);
    await expect(startQuestion(office, q({ question: "   " }), ana, NOW)).rejects.toThrow("Escreva a pergunta.");
    await expect(startQuestion(office, q({ question: "a".repeat(4001) }), ana, NOW)).rejects.toThrow(/passou de 4.000 letras/);
    await expect(startQuestion(office, q({ clientId: OUTRA }), ana, NOW)).rejects.toThrow(/Cliente não encontrado/);
    expect(await usageOf(A)).toEqual(before);
  });

  it("emoji cortado no meio e caractere nulo, que o banco recusa, não derrubam a pergunta, o nome nem o comentário", async () => {
    const office = await officeOf(A);
    const name = "x".repeat(78);
    const start = await startQuestion(office, q({ question: `${name}👍 e o resto\u0000 \ud83d` }), bruno, new Date("2027-08-10T12:00:00Z"));
    expect(start.turn.question).toBe(`${name}👍 e o resto`);
    expect(await chatOf(start.turn.chatId)).toMatchObject({ title: `${name}…` });
    api.reply(good("Certo\u0000 👍"));
    expect((await answerTurn(office, start.turn, start.context!, undefined, () => undefined)).turn).toMatchObject({ status: "pronta", answer: "Certo 👍[^1]" });
    await changeChat(A, start.turn.chatId, { kind: "nome", title: `\u0000${"y".repeat(79)}👍` }, bruno);
    expect(await chatOf(start.turn.chatId)).toMatchObject({ title: "y".repeat(79) });
    await rateAnswer(office, start.turn.id, { helpful: false, feedback: `${"z".repeat(499)}👍` }, bruno);
    expect(await turnOf(start.turn.id)).toMatchObject({ feedback: "z".repeat(499) });
    await rateAnswer(office, start.turn.id, { helpful: true }, bruno);
  });

  it("o mesmo envio, repetido pelo navegador, não pergunta nem conta de novo", async () => {
    const office = await officeOf(A);
    const input = q({ question: "Prazo da DCTFWeb?" });
    const [one, two] = await Promise.all([startQuestion(office, input, ana, NOW), startQuestion(office, input, ana, NOW)]);
    expect([one.context, two.context].filter(Boolean)).toHaveLength(1);
    expect(one.turn).toEqual(two.turn);
    const used = (await usageOf(A))!.used;
    const { turn, context } = one.context ? one : two;
    api.reply(good());
    await answerTurn(office, turn, context!, undefined, () => undefined);
    const again = await startQuestion(office, input, ana, later(1));
    expect(again).toMatchObject({ turn: { status: "pronta" }, quota: { used } });
    expect(again.context).toBeUndefined();
    // O código é da pessoa: outra não lê a resposta com ele.
    await expect(startQuestion(office, input, bruno, later(1))).rejects.toThrow(/não encontrada/);
  });
});

describe("limite do mês", () => {
  it("dez perguntas ao mesmo tempo nunca passam do limite, e cada pessoa tem uma resposta por vez", async () => {
    const office = await officeOf(B);
    const people = Array.from({ length: 10 }, (_, i) => person(`pu_${RUN}_x${i}`, `Pessoa ${i}`));
    const results = await Promise.allSettled(people.map((p) => startQuestion(office, q(), p, NOW)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(5);
    for (const r of results) if (r.status === "rejected") expect(String(r.reason)).toMatch(/As 5 perguntas deste mês acabaram. Elas voltam em 01\/01/);
    expect(await usageOf(B)).toMatchObject({ used: 5, tries: 5 });

    // Uma falha devolve o lugar, uma vez só, por mais que a repitam.
    const mine = results.flatMap((r) => (r.status === "fulfilled" ? [r.value.turn] : []));
    await Promise.all([failQuestion(office, mine[0], "ocupado", NOW), failQuestion(office, mine[0], "ocupado", NOW), failQuestion(office, mine[0], "ocupado", NOW)]);
    expect(await usageOf(B)).toMatchObject({ used: 4, tries: 5, byPerson: { [mine[0].ownerId]: 0, [mine[1].ownerId]: 1 } });
    const again = person(mine[0].ownerId, "Pessoa");
    const same = await Promise.allSettled([startQuestion(office, q(), again, NOW), startQuestion(office, q(), again, NOW)]);
    expect(same.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await usageOf(B)).toMatchObject({ used: 5 });
    // No mês seguinte, começa de novo.
    expect((await startQuestion(office, q(), ana, new Date("2027-01-01T12:00:00Z"))).quota).toMatchObject({ used: 1, left: 4 });
  });

  it("o arquivo conta por 3, e só uma vez na mesma conversa", async () => {
    const office = await officeOf(D);
    const start = await startQuestion(office, q({ file: PDF }), ana, NOW);
    expect(start).toMatchObject({ quota: { used: 3, left: 1 }, turn: { weight: 3, file: PDF } });
    await expect(startQuestion(office, q({ file: PDF }), bruno, NOW)).rejects.toThrow(/conta por 3, e resta 1 neste mês/);
    api.reply(good());
    await answerTurn(office, start.turn, start.context!, undefined, () => undefined);
    expect((await startQuestion(office, q({ chatId: start.turn.chatId, file: PDF }), ana, later(1))).quota).toMatchObject({ used: 4, left: 0, state: "esgotado" });
  });

  it("falha devolve o lugar, fica escrita na conversa e sai dela na pergunta seguinte", async () => {
    const before = (await usageOf(A))!;
    api.reply(...Array.from({ length: 3 }, () => ({ status: 529, error: "overloaded_error" })));
    const failed = await ask(A, { question: "Vai falhar?" });
    expect(failed.turn).toMatchObject({ status: "falhou", failure: "ocupado" });
    expect(await usageOf(A)).toMatchObject({ used: before.used, tries: before.tries + 1, answers: before.answers });
    api.reply(good());
    await ask(A, { question: "Agora vai", chatId: failed.turn!.chatId }, ana, later(1));
    expect((await turnsOf({ id: failed.turn!.chatId, officeId: A })).map((t) => t.question)).toEqual(["Agora vai"]);
    // O registro do servidor diz o motivo, nunca a pergunta.
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("Vai falhar");
  });

  it("a falha não conta como pergunta, mas o que a IA cobrou por ela entra na conta do escritório", async () => {
    const before = (await usageOf(A))!;
    api.reply(fakeAnswer([fakeSearch("x"), fakeText("Bem")], { stop: "refusal", usage: { input_tokens: 1000, output_tokens: 100, searches: 1 } }));
    expect((await ask(A, { question: "Vai ser recusada" })).turn).toMatchObject({ status: "falhou", failure: "recusada" });
    expect(await usageOf(A)).toMatchObject({ used: before.used, answers: before.answers, searches: before.searches + 1, costMicros: before.costMicros + 13_000 });
  });

  it("quem só provoca falha é pausado: três tentativas por pergunta do limite", async () => {
    const [office, dani] = [{ ...(await officeOf(A)), assistantQuestions: 2 }, person(DANI, "Dani")];
    const month = new Date("2027-03-10T12:00:00Z");
    for (let i = 0; i < 6; i++) await failQuestion(office, (await startQuestion(office, q(), dani, month)).turn, "recusada", month);
    expect(await usageOf(A, "2027-03")).toMatchObject({ used: 0, tries: 6 });
    await expect(startQuestion(office, q(), dani, month)).rejects.toThrow(/falhou vezes demais neste mês/);
  });

  it("a que ficou presa volta quando a pessoa pergunta de novo; antes disso, ela espera", async () => {
    const office = await officeOf(A);
    const { turn } = await startQuestion(office, q(), bruno, NOW);
    const used = (await usageOf(A))!.used;
    await expect(startQuestion(office, q(), bruno, later(4))).rejects.toThrow(/ainda está respondendo/);
    const next = await startQuestion(office, q(), bruno, later(6));
    expect(next.quota.used).toBe(used);
    expect(await turnOf(turn.id)).toMatchObject({ status: "falhou", failure: "interrompida" });
    // A resposta atrasada não troca o que já foi fechado, mas o custo dela entra.
    const cost = (await usageOf(A))!.costMicros;
    api.reply(good());
    expect((await answerTurn(office, turn, { history: [] }, undefined, () => undefined)).turn).toMatchObject({ status: "falhou" });
    expect(await usageOf(A)).toMatchObject({ used, costMicros: cost + 13_000 });
    await failQuestion(office, next.turn, "interrompida", later(6));
  });

  it("a presa de uma pessoa não segura o escritório: a tela já desconta, e a pergunta de outra ocupa o lugar", async () => {
    const office = { ...(await officeOf(A)), assistantQuestions: 3 };
    const [may, after] = [new Date("2027-05-10T12:00:00Z"), new Date("2027-05-10T12:06:00Z")];
    const { turn } = await startQuestion(office, q({ file: PDF }), ana, may);
    await expect(startQuestion(office, q(), bruno, may)).rejects.toThrow(/acabaram/);
    expect((await assistantUsage(office, may)).quota).toMatchObject({ used: 3, state: "esgotado" });
    expect(await assistantUsage(office, after)).toMatchObject({ quota: { used: 0, left: 3 }, usage: { used: 0, byPerson: { [ANA]: 0 } } });
    // Só na leitura: quem abre a tela não muda nada.
    expect(await usageOf(A, "2027-05")).toMatchObject({ used: 3 });
    const next = await startQuestion(office, q(), bruno, after);
    expect(next.quota).toMatchObject({ used: 1, left: 2 });
    expect(await turnOf(turn.id)).toMatchObject({ status: "falhou", failure: "interrompida" });
    expect(await usageOf(A, "2027-05")).toMatchObject({ used: 1, byPerson: { [ANA]: 0, [BRUNO]: 1 } });
    await failQuestion(office, next.turn, "interrompida", after);
  });

  it("excluir a conversa com uma pergunta presa devolve o lugar dela no mês", async () => {
    const june = new Date("2027-06-10T12:00:00Z");
    const { turn } = await startQuestion(await officeOf(A), q(), bruno, june);
    await expect(removeChat(A, turn.chatId, { shared: false }, bruno, june)).rejects.toThrow(/ainda está respondendo/);
    expect(await usageOf(A, "2027-06")).toMatchObject({ used: 1 });
    await removeChat(A, turn.chatId, { shared: false }, bruno, new Date("2027-06-10T12:06:00Z"));
    expect(await chatOf(turn.chatId)).toBeNull();
    expect(await usageOf(A, "2027-06")).toMatchObject({ used: 0, byPerson: { [BRUNO]: 0 } });
  });

  it("o aviso dos 80% sai mesmo quando falha justo a pergunta que passou deles, e uma vez só", async () => {
    const office = { ...(await officeOf(A)), assistantQuestions: 5 };
    const july = new Date("2027-07-10T12:00:00Z");
    const start = (actor = ana) => startQuestion(office, q(), actor, july);
    const answer = async ({ turn, context }: Awaited<ReturnType<typeof start>>) => {
      api.reply(good());
      return (await answerTurn(office, turn, context!, undefined, () => undefined)).tell;
    };
    const titles = async () => (await noticesOf(A)).map((n) => n.title).filter((t) => t.includes("julho"));
    expect([await answer(await start()), await answer(await start()), await answer(await start())]).toEqual([false, false, false]);
    const [fourth, fifth] = [await start(ana), await start(bruno)];
    await failQuestion(office, fourth.turn, "ocupado", july);
    expect(await titles()).toEqual([]);
    expect(await answer(fifth)).toBe(true);
    expect(await titles()).toEqual(["Assistente de IA: 4 das 5 perguntas de julho já foram"]);
    // A quinta falha e volta; a avaliação da quarta não avisa de novo.
    await failQuestion(office, (await start()).turn, "ocupado", july);
    expect(await usageOf(A, "2027-07")).toMatchObject({ used: 4, told: ["5_perto"] });
    await rateAnswer(office, fifth.turn.id, { helpful: true }, bruno, july);
    expect(await usageOf(A, "2027-07")).toMatchObject({ told: ["5_perto"], helpful: 1 });
    expect(await titles()).toHaveLength(1);
  });

  it("avisa o responsável aos 80% e no fim, uma vez cada, e no fim também o vendedor", async () => {
    const answered = async (n: number) => {
      for (let i = 0; i < n; i++) {
        api.reply(good());
        await ask(C, {}, bruno);
      }
    };
    await answered(7);
    expect(await noticesOf(C)).toEqual([]);
    await answered(1);
    const [near] = await noticesOf(C);
    expect(near).toMatchObject({ kind: "assistente_limite", partnerUserId: ANA, title: "Assistente de IA: 8 das 10 perguntas de dezembro já foram", href: "/portal-contador/assistente" });
    // A nona falha: volta para 8 e não avisa de novo.
    api.reply(...Array.from({ length: 3 }, () => ({ status: 529, error: "overloaded_error" })));
    await ask(C, {}, bruno);
    await answered(1);
    expect(await noticesOf(C)).toHaveLength(1);
    await answered(1);
    expect((await noticesOf(C)).map((n) => n.title).sort()).toEqual(["Assistente de IA: 8 das 10 perguntas de dezembro já foram", "Assistente de IA: as 10 perguntas de dezembro acabaram"]);
    const events = await list<DomainEvent>(COLLECTIONS.events, { where: [["type", "==", "partner.assistant_limit"], ["entityId", "==", C]] });
    expect(events).toHaveLength(1);
    const told = await list<Notification>(COLLECTIONS.notifications, { where: [["userId", "==", `user_${RUN}`]] });
    expect(told).toMatchObject([{ title: `Escritório ${C} usou as 10 perguntas do mês no Assistente de IA`, href: `/admin/parceiros/${C}` }]);
    // Ganhou um limite maior no meio do mês: volta a perguntar, e o aviso novo sai na hora certa.
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, C, { assistantQuestions: 13 });
    await answered(1);
    expect((await noticesOf(C)).map((n) => n.title)).toContain("Assistente de IA: 11 das 13 perguntas de dezembro já foram");
  });
});

describe("conversas", () => {
  let chatId = "";
  let turnId = "";
  beforeAll(async () => {
    api.reset();
    vi.stubEnv("ANTHROPIC_BASE_URL", api.url);
    vi.stubEnv("ANTHROPIC_API_KEY", "chave-de-teste-conversas");
    api.reply(good());
    const { turn } = await ask(A, { question: "Férias vencidas pagam em dobro?" }, bruno, later(30));
    [chatId, turnId] = [turn!.chatId, turn!.id];
  });

  it("só quem perguntou continua, renomeia, compartilha, avalia e exclui; de outro escritório, nem existe", async () => {
    const [a, b] = [await officeOf(A), await officeOf(B)];
    for (const [office, actor] of [[a, ana], [b, bruno]] as const) {
      await expect(startQuestion(office, q({ chatId }), actor, later(31))).rejects.toThrow(/não encontrada/);
      await expect(changeChat(office.id, chatId, { kind: "nome", title: "X" }, actor)).rejects.toThrow(/não encontrada/);
      await expect(changeChat(office.id, chatId, { kind: "compartilhar", shared: true }, actor)).rejects.toThrow(/não encontrada/);
      await expect(rateAnswer(office, turnId, { helpful: true }, actor)).rejects.toThrow(/não encontrada/);
      for (const shared of [false, true]) await expect(removeChat(office.id, chatId, { shared }, actor)).rejects.toThrow(/não encontrada/);
    }
    await changeChat(A, chatId, { kind: "nome", title: "  Férias   da ana@x.test " }, bruno);
    await changeChat(A, chatId, { kind: "compartilhar", shared: true }, bruno);
    expect(await chatOf(chatId)).toMatchObject({ title: "Férias da [e-mail omitido]", shared: true });
    await expect(changeChat(A, chatId, { kind: "nome", title: " " }, bruno)).rejects.toThrow(/Escreva o nome/);
  });

  it("a avaliação troca de lado sem contar duas vezes, e só o que a pessoa escreve chega à Intercert", async () => {
    const office = await officeOf(A);
    await rateAnswer(office, turnId, { helpful: true }, bruno);
    await rateAnswer(office, turnId, { helpful: true }, bruno);
    expect(await usageOf(A)).toMatchObject({ helpful: 1, unhelpful: 0 });
    await rateAnswer(office, turnId, { helpful: false }, bruno);
    expect(await usageOf(A)).toMatchObject({ helpful: 0, unhelpful: 1 });
    expect(await assistantComments(A)).toEqual([]);
    await rateAnswer(office, turnId, { helpful: false, feedback: " Faltou o artigo. Meu CPF é 529.982.247-25. " }, bruno);
    expect(await assistantComments(A)).toMatchObject([{ id: turnId, question: "Férias vencidas pagam em dobro?", feedback: "Faltou o artigo. Meu CPF é [CPF omitido]." }]);
    expect(await assistantComments(B)).toEqual([]);
    await rateAnswer(office, turnId, { helpful: true, feedback: "ignorado" }, bruno);
    expect(await assistantComments(A)).toEqual([]);
    expect((await turnOf(turnId))!.feedback).toBeUndefined();
    expect(await usageOf(A)).toMatchObject({ helpful: 1, unhelpful: 0 });
  });

  it("o que a pessoa escreveu vem com a resposta e as fontes, e não some atrás das avaliações sem texto", async () => {
    const rated = (data: Partial<AssistantTurn>) =>
      create<AssistantTurn>(COLLECTIONS.partnerAiTurns, { officeId: D, chatId: `${D}_conversa`, ownerId: ANA, question: "P", status: "pronta", weight: 1, month: "2026-12", answer: "R[^1]", sources: [PLANALTO], helpful: false, ...data });
    // A resposta pode citar o que a IA leu num PDF, que vai inteiro para ela.
    const told = await rated({ feedback: "Faltou o prazo", question: "E o de 529.982.247-25?", answer: "Joana, CPF 529.982.247-25[^1]" });
    for (let i = 0; i < 25; i++) await rated({ helpful: i % 2 === 0 });
    expect(await assistantComments(D)).toEqual([{ id: told.id, question: "E o de [CPF omitido]?", answer: "Joana, CPF [CPF omitido][^1]", sources: [PLANALTO], feedback: "Faltou o prazo", at: told.updatedAt }]);
  });

  it("não exclui no meio da resposta; excluir não devolve pergunta, e o responsável tira do ar a compartilhada", async () => {
    const office = await officeOf(A);
    const { turn } = await startQuestion(office, q({ chatId }), bruno, later(32));
    await expect(removeChat(A, chatId, { shared: false }, bruno, later(33))).rejects.toThrow(/ainda está respondendo/);
    await failQuestion(office, turn, "interrompida", later(33));
    const { used } = (await usageOf(A))!;
    await removeChat(A, chatId, { shared: true }, ana, later(33));
    expect(await chatOf(chatId)).toBeNull();
    expect(await turnsOf({ id: chatId, officeId: A })).toEqual([]);
    expect((await usageOf(A))!.used).toBe(used);
  });

  it("a conversa tem no máximo 20 perguntas", async () => {
    const chat = await create<AssistantChat>(COLLECTIONS.partnerAiChats, { officeId: A, ownerId: ANA, ownerName: "Ana Souza", title: "Longa", shared: false, lastAt: NOW.toISOString() });
    for (let i = 0; i < 20; i++) await create<AssistantTurn>(COLLECTIONS.partnerAiTurns, { officeId: A, chatId: chat.id, ownerId: ANA, question: `P${i}`, status: "pronta", weight: 1, month: "2026-11", answer: "R" });
    await expect(startQuestion(await officeOf(A), q({ chatId: chat.id }), ana, later(40))).rejects.toThrow(/chegou a 20 perguntas. Comece outra/);
  });
});

describe("a rota", () => {
  const ctxOf = async (officeId: string, id = ANA, name = "Ana Souza") => ({ office: await officeOf(officeId), user: { id, name }, role: "responsavel" }) as unknown as PartnerContext;
  const post = async (ctx: PartnerContext, dados: unknown, file?: File) => {
    const form = new FormData();
    form.set("dados", typeof dados === "string" ? dados : JSON.stringify(dados));
    if (file) form.set("arquivo", file);
    return askAssistant(ctx, new Request("http://portal.test/api", { method: "POST", body: form }));
  };
  const linesOf = async (r: Response) => (await r.text()).trim().split("\n").map((l) => JSON.parse(l) as AssistantLine);

  it("responde em linhas, na ordem, e termina com a pergunta gravada", async () => {
    const ctx = await ctxOf(A);
    api.reply(good());
    const r = await post(ctx, { officeId: A, code: code(), question: "Qual é o Fator R? Fale com ana@x.test" });
    expect(r.headers.get("content-type")).toMatch(/ndjson/);
    const lines = await linesOf(r);
    expect(lines[0]).toMatchObject({ kind: "inicio", question: "Qual é o Fator R? Fale com [e-mail omitido]" });
    expect(lines[1]).toEqual({ kind: "busca", query: "fator r" });
    expect(lines.flatMap((l) => (l.kind === "texto" ? [l.text] : [])).join("")).toBe("É a folha dividida pela receita.[^1]");
    expect(lines.at(-1)).toMatchObject({ kind: "fim", turn: { status: "pronta", sources: [PLANALTO] } });
  });

  it("quem fecha a tela não perde a resposta: o servidor termina e grava", async () => {
    const ctx = await ctxOf(A);
    api.reply({ ...good(), pauseMs: 15 });
    const r = await post(ctx, { officeId: A, code: code(), question: "Prazo do IRPF?" });
    const reader = r.body!.getReader();
    const first = JSON.parse(new TextDecoder().decode((await reader.read()).value).split("\n")[0]) as { chatId: string };
    await reader.cancel();
    await Promise.all(background.splice(0));
    expect(await turnsOf({ id: first.chatId, officeId: A })).toMatchObject([{ status: "pronta" }]);
  });

  it("a falha chega como fim, com o motivo; o que não dá para perguntar nem começa", async () => {
    const ctx = await ctxOf(A);
    api.reply(fakeAnswer([], { stop: "refusal" }));
    expect((await linesOf(await post(ctx, { officeId: A, code: code(), question: "?" }))).at(-1)).toMatchObject({ kind: "fim", turn: { status: "falhou", failure: ASSISTANT_FAILURES.recusada } });
    const refused = async (r: Response) => [r.status, ((await r.json()) as { error: string }).error];
    expect(await refused(await post(ctx, { officeId: B, code: code(), question: "?" }))).toEqual([409, expect.stringMatching(/escritório/i)]);
    expect(await refused(await post(ctx, "{"))).toEqual([400, expect.stringMatching(/Pergunta inválida/)]);
    expect(await refused(await post(ctx, { officeId: A, code: "../x", question: "?" }))).toEqual([400, expect.stringMatching(/Pergunta inválida/)]);
    expect(await refused(await askAssistant(ctx, new Request("http://portal.test/api", { method: "POST", body: "nada" })))).toEqual([400, expect.stringMatching(/Pergunta inválida/)]);
    expect(await refused(await post(ctx, { officeId: A, code: code(), question: "?" }, new File(["x"], "a.pdf")))).toEqual([400, expect.stringMatching(/corrompido/)]);
    expect(await refused(await post(ctx, { officeId: A, code: code(), question: "?" }, new File([new Uint8Array(4_400_000)], "a.pdf")))).toEqual([413, expect.stringMatching(/tamanho permitido/)]);
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(await refused(await post(ctx, { officeId: A, code: code(), question: "?" }))).toEqual([503, expect.stringMatching(/ainda não está ligado/)]);
    expect(api.requests).toHaveLength(1);
  });

  it("o arquivo vai para a IA sem o nome e não fica guardado", async () => {
    const ctx = await ctxOf(A);
    api.reply(good());
    const lines = await linesOf(await post(ctx, { officeId: A, code: code(), question: "O que há de errado?" }, new File(["Nome;CPF\nJosé;529.982.247-25"], "Folha da Joana.csv")));
    expect(lines.at(-1)).toMatchObject({ kind: "fim", turn: { status: "pronta", file: { name: "Folha da Joana.csv", sha256: expect.stringMatching(/^[0-9a-f]{64}$/) } } });
    const sent = JSON.stringify(api.requests[0].body);
    expect(sent).toContain("[CPF omitido]");
    expect(sent).not.toContain("Joana");
    const { turn } = lines.at(-1) as { turn: { id: string } };
    expect(JSON.stringify(await turnOf(turn.id))).not.toContain("José");
  });
});

describe("varredura", () => {
  it("devolve as presas e apaga só as particulares de quem saiu há mais de 30 dias", async () => {
    const office = await officeOf(A);
    const now = new Date("2027-02-15T09:00:00Z");
    await create(COLLECTIONS.partnerMemberships, { officeId: A, partnerUserId: SAIU, role: "operador", status: "desligado", endedAt: "2027-01-10T12:00:00Z", invitedAt: NOW.toISOString(), invitedBy: "x", invitedByKind: "interno" } as never, membershipId(A, SAIU));
    const chat = (ownerId: string, shared: boolean) => create<AssistantChat>(COLLECTIONS.partnerAiChats, { officeId: A, ownerId, ownerName: "X", title: "T", shared, lastAt: NOW.toISOString() });
    const [mine, open, active] = [await chat(SAIU, false), await chat(SAIU, true), await chat(BRUNO, false)];
    const elsewhere = await create<AssistantChat>(COLLECTIONS.partnerAiChats, { officeId: B, ownerId: SAIU, ownerName: "X", title: "T", shared: false, lastAt: NOW.toISOString() });
    const old = await create<AssistantTurn>(COLLECTIONS.partnerAiTurns, { officeId: A, chatId: mine.id, ownerId: SAIU, question: "P", status: "pronta", weight: 1, month: "2026-12", answer: "R" });
    const { turn } = await startQuestion(office, q(), bruno, new Date("2027-02-14T12:00:00Z"));
    const fresh = await startQuestion(office, q(), ana, new Date("2027-02-15T08:59:00Z"));

    expect(await sweepAssistant(now, { deadline: 1 })).toEqual({ stuck: 0, removed: 0, pending: true });
    const r = await sweepAssistant(now);
    expect(r).toMatchObject({ removed: 1, pending: false });
    expect(await turnOf(turn.id)).toMatchObject({ status: "falhou", failure: "interrompida" });
    expect(await turnOf(fresh.turn.id)).toMatchObject({ status: "respondendo" });
    expect(await usageOf(A, "2027-02")).toMatchObject({ used: 1 });
    expect(await Promise.all([mine, open, active, elsewhere].map(async (c) => Boolean(await chatOf(c.id))))).toEqual([false, true, true, true]);
    expect(await turnOf(old.id)).toBeNull();
    expect(await sweepAssistant(new Date("2027-02-08T12:00:00Z"))).toMatchObject({ removed: 0 });
  });
});

describe("para a Intercert", () => {
  it("vê quantidades e custo do mês, de um escritório e de todos", async () => {
    expect((await assistantUsage(await officeOf(C), NOW)).quota).toMatchObject({ used: 11, limit: 13 });
    expect(await assistantUsage({ id: `${RUN}_novo` }, NOW)).toMatchObject({ usage: null, quota: { used: 0, limit: 100 } });
    const month = await assistantMonth(NOW);
    expect(month.month).toBe("2026-12");
    expect(month.used).toBeGreaterThanOrEqual(11 + 5);
    expect(month.costMicros).toBeGreaterThanOrEqual(11 * 13_000);
  });
});
