/**
 * Assistente de IA no banco (seção 8.7), pelas portas de entrada: a tela, as ações e a rota. Cada pessoa vê as próprias
 * conversas e as que os outros compartilharam; quem só consulta lê e não pergunta; o que é de outro escritório não existe.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const jar = new Map<string, string>();
let address = new URLSearchParams();
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: (name: string) => (jar.has(name) ? { value: jar.get(name)! } : undefined), set: () => undefined })) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
  unstable_rethrow: () => undefined,
  useRouter: () => ({ refresh: () => undefined, replace: () => undefined, push: () => undefined }),
  usePathname: () => "/portal-contador/assistente",
  useSearchParams: () => address,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: () => undefined }));

import AssistantScreen from "@/app/(contador)/portal-contador/assistente/page";
import { POST } from "@/app/api/portal-contador/assistente/route";
import { COLLECTIONS, type ActionResult } from "@/domain/types";
import { ASSISTANT_EXAMPLES, assistantUsageId, type AssistantChat, type AssistantTurn, type AssistantUsage } from "@/domain/partners/office-assistant";
import type { PartnerRole } from "@/domain/partners/types";
import { create, getById, update } from "@/server/db";
import { CHATS_PAGE_SIZE, getAssistant, type AssistantQuery } from "@/server/accountant-portal/assistant";
import { changeChatAction, rateAnswerAction, removeChatAction } from "@/server/accountant-portal/assistant-actions";
import { PARTNER_SESSION_COOKIE, encodePartnerSession } from "@/server/auth/partner-session-token";
import { NOW, days, minutes, fakeOutside, removeWorlds, restoreOutside, world, type World } from "./client-app-world";

beforeAll(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
beforeEach(() => {
  jar.clear();
  address = new URLSearchParams();
  fakeOutside();
  vi.stubEnv("ANTHROPIC_API_KEY", "chave-de-teste");
});
afterEach(restoreOutside);
afterAll(async () => {
  vi.useRealTimers();
  await removeWorlds();
});

type Who = "ana" | "bruno" | "carla";
const ROLES: Record<Who, PartnerRole> = { ana: "responsavel", bruno: "operador", carla: "consulta" };
const SUBMODULES = ["meus-clientes", "assistente"];
const signIn = (w: World, who: Who) => jar.set(PARTNER_SESSION_COOKIE, encodePartnerSession(w[who].id, w.id, "auth", Date.now(), false));
const home = (w: World, who: Who, query: Partial<AssistantQuery> = {}, submodules = SUBMODULES) =>
  getAssistant({ officeId: w.id, partnerUserId: w[who].id, role: ROLES[who], submodules: new Set(submodules) } as never, { id: w.id }, { page: 1, ...query }, { usage: who === "ana" }, NOW);
const screen = async (query: Record<string, string> = {}) => {
  address = new URLSearchParams(query);
  return renderToStaticMarkup(await AssistantScreen({ searchParams: Promise.resolve(query) })).replace(/\u00a0|&nbsp;/g, " ");
};

let made = 0;
/** Conversa com uma pergunta respondida. */
async function chat(w: World, who: Who, title: string, data: Partial<AssistantChat> = {}, turn: Partial<AssistantTurn> = {}): Promise<{ id: string; turnId: string }> {
  const at = data.lastAt ?? NOW.toISOString();
  const { id } = await create<AssistantChat>(COLLECTIONS.partnerAiChats, { officeId: w.id, ownerId: w[who].id, ownerName: w[who].name, title, shared: false, lastAt: at, ...data }, `${w.id}_conversa_${++made}`);
  const { id: turnId } = await create<AssistantTurn>(COLLECTIONS.partnerAiTurns, { officeId: w.id, chatId: id, ownerId: w[who].id, question: title, status: "pronta", weight: 1, month: "2026-12", answer: `Resposta de ${title}`, createdAt: at, ...turn }, `${id}_p1`);
  return { id, turnId };
}
const usage = (w: World, byPerson: Record<string, number>) => {
  const used = Object.values(byPerson).reduce((a, b) => a + b, 0);
  return create<AssistantUsage>(COLLECTIONS.partnerAiUsage, { officeId: w.id, month: "2026-12", used, tries: used, byPerson, answers: used, searches: 0, costMicros: 0, helpful: 0, unhelpful: 0 }, assistantUsageId(w.id, "2026-12"));
};

interface Office extends World {
  chats: Record<"daAna" | "doBruno" | "aberta", { id: string; turnId: string }>;
}
/** Uma conversa particular de Ana, uma de Bruno e uma que Bruno compartilhou, sobre a Clínica. */
async function busy(): Promise<Office> {
  const w = await world({ app: false, submodules: SUBMODULES });
  const chats = {
    daAna: await chat(w, "ana", "Férias vencidas", { lastAt: days(-1).toISOString() }),
    doBruno: await chat(w, "bruno", "Multa da DCTFWeb", { lastAt: days(-2).toISOString() }),
    aberta: await chat(w, "bruno", "Retenção do INSS", { shared: true, clientId: w.clinica, lastAt: days(-3).toISOString() }),
  };
  return { ...w, chats };
}

describe("o que cada pessoa lê", () => {
  it("as próprias e as compartilhadas, da mais nova para a mais antiga; a particular de outra pessoa não existe", async () => {
    const w = await busy();
    const seen = async (who: Who) => (await home(w, who)).chats.map((c) => [c.title, c.mine, c.ownerName, c.clientName]);
    const shared = (mine: boolean) => ["Retenção do INSS", mine, "Bruno", "Clínica Vida"];
    expect(await seen("ana")).toEqual([["Férias vencidas", true, "Ana", undefined], shared(false)]);
    expect(await seen("bruno")).toEqual([["Multa da DCTFWeb", true, "Bruno", undefined], shared(true)]);
    expect(await seen("carla")).toEqual([shared(false)]);
    expect((await home(w, "ana", { chatId: w.chats.doBruno.id })).chat).toBeNull();
    expect((await home(w, "bruno", { chatId: w.chats.doBruno.id })).chat).toMatchObject({ title: "Multa da DCTFWeb", mine: true, turns: [{ id: w.chats.doBruno.turnId, status: "pronta" }] });
    expect((await home(w, "carla", { chatId: w.chats.aberta.id })).chat).toMatchObject({ mine: false, ownerName: "Bruno", clientName: "Clínica Vida", turns: [{ answer: "Resposta de Retenção do INSS" }] });
    expect((await home(w, "ana")).chat).toBeUndefined();
  });

  it("um escritório não vê nada do outro, nem a compartilhada", async () => {
    const [w, other] = [await busy(), await world({ app: false, submodules: SUBMODULES })];
    expect(await home(other, "ana", { chatId: w.chats.aberta.id })).toMatchObject({ chats: [], total: 0, chat: null, quota: { used: 0, limit: 100 }, people: [] });
  });

  it("a busca acha por nome, cliente e autor, sem acento; a página não passa do fim nem do começo", async () => {
    const w = await busy();
    const found = async (q: string) => (await home(w, "ana", { q })).chats.map((c) => c.title);
    expect(await Promise.all(["FERIAS", "retencao", "clinica", "bruno", "ana", "multa"].map(found))).toEqual([["Férias vencidas"], ["Retenção do INSS"], ["Retenção do INSS"], ["Retenção do INSS"], [], []]);
    await Promise.all(Array.from({ length: CHATS_PAGE_SIZE }, (_, i) => chat(w, "ana", `Dúvida ${i}`, { lastAt: minutes(-i).toISOString() })));
    const page = async (n: number) => {
      const h = await home(w, "ana", { page: n });
      return [h.page, h.total, h.chats[0].title, h.chats.length];
    };
    const [first, last] = [[1, CHATS_PAGE_SIZE + 2, "Dúvida 0", CHATS_PAGE_SIZE], [2, CHATS_PAGE_SIZE + 2, "Férias vencidas", 2]];
    expect(await Promise.all([1, 2, 9, 0, -3, 1.5].map(page))).toEqual([first, last, last, first, first, first]);
  });

  it("quem usou: só para o responsável, com quem já saiu; o cliente inativo não aparece para escolher", async () => {
    const w = await busy();
    await usage(w, { [w.ana.id]: 2, [w.bruno.id]: 5, [`pu_${w.id}_antiga`]: 1, [w.carla.id]: 0 });
    await update(COLLECTIONS.partnerMemberships, (await import("@/domain/partners/types")).membershipId(w.id, w.bruno.id), { status: "desligado" } as never);
    await update(COLLECTIONS.partnerOfficeClients, w.oficina, { status: "inativo" } as never);
    const h = await home(w, "ana");
    expect(h.people?.map((p) => [p.name, p.used])).toEqual([["Bruno", 5], ["Ana", 2], ["Quem saiu do escritório", 1]]);
    expect(h.quota).toMatchObject({ used: 8, left: 92 });
    expect(h.clients.map((c) => c.name)).toEqual(["Clínica Vida", "Padaria Central"]);
    expect((await home(w, "bruno")).people).toBeUndefined();
    expect((await home(w, "ana", {}, ["assistente"])).clients).toEqual([]);
  });
});

describe("a tela", () => {
  it("começa pela pergunta, com os exemplos; quem só consulta não tem campo", async () => {
    const w = await busy();
    signIn(w, "ana");
    const first = await screen();
    for (const text of ["Qual é a dúvida?", 'aria-label="Pergunta"', ASSISTANT_EXAMPLES[0].question, "Férias vencidas", "Retenção do INSS", "0 de 100", "CPF, PIS, e-mail e telefone saem da pergunta antes de ela ir para a IA; nomes, não."]) expect(first).toContain(text);
    expect(first).not.toContain("Multa da DCTFWeb");
    signIn(w, "carla");
    const reading = await screen();
    expect(reading).toContain("Conversas do escritório");
    for (const text of ["Qual é a dúvida?", 'aria-label="Pergunta"', ASSISTANT_EXAMPLES[0].question, "Férias vencidas"]) expect(reading).not.toContain(text);
  });

  it("na conversa própria: continua, avalia e mexe; na dos outros, só lê; na particular alheia, nada", async () => {
    const w = await busy();
    const tools = (html: string) => ["Continue a conversa", "A resposta ajudou", "Opções da conversa", "Copiar a resposta"].map((t) => html.includes(t));
    signIn(w, "ana");
    expect(tools(await screen({ conversa: w.chats.daAna.id }))).toEqual([true, true, true, true]);
    // O responsável ainda pode excluir a que o outro compartilhou.
    expect(tools(await screen({ conversa: w.chats.aberta.id }))).toEqual([false, false, true, true]);
    const hidden = await screen({ conversa: w.chats.doBruno.id });
    expect(hidden).toContain("Conversa não encontrada");
    expect(hidden).not.toContain("Multa da DCTFWeb");
    signIn(w, "carla");
    expect(tools(await screen({ conversa: w.chats.aberta.id }))).toEqual([false, false, false, true]);
  });

  it("o mês no fim, a conversa cheia e a IA sem chave dizem por que não dá para perguntar", async () => {
    const w = await busy();
    signIn(w, "ana");
    await usage(w, { [w.bruno.id]: 85 });
    expect(await screen()).toContain("Restam 15 perguntas");
    await update<AssistantUsage>(COLLECTIONS.partnerAiUsage, assistantUsageId(w.id, "2026-12"), { used: 100 });
    const over = await screen();
    expect(over).toContain("As 100 perguntas deste mês acabaram. Elas voltam em 01/01.");
    expect(over).not.toContain('aria-label="Pergunta"');
    await update<AssistantUsage>(COLLECTIONS.partnerAiUsage, assistantUsageId(w.id, "2026-12"), { used: 1 });
    await Promise.all(Array.from({ length: 19 }, (_, i) => create<AssistantTurn>(COLLECTIONS.partnerAiTurns, { officeId: w.id, chatId: w.chats.daAna.id, ownerId: w.ana.id, question: `P${i}`, status: "pronta", weight: 1, month: "2026-12", answer: "R" })));
    expect(await screen({ conversa: w.chats.daAna.id })).toContain("Esta conversa chegou a 20 perguntas");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(await screen()).toContain("O assistente ainda não está ligado neste ambiente");
  });

  it("a resposta antiga, a cortada e a sem fonte avisam; endereço que não é oficial não vira link", async () => {
    const w = await busy();
    signIn(w, "ana");
    const { id } = await chat(w, "ana", "Teto do MEI", { lastAt: "2026-09-10T12:00:00Z" }, { cut: true, answer: "Veja [o blog](https://blog.example/x) e [a lei](https://www.planalto.gov.br/x)." });
    const html = await screen({ conversa: id });
    for (const text of ["Resposta de 10/09/2026. Regra e prazo mudam", "chegou ao tamanho máximo", "Sem fonte oficial nesta resposta", 'href="https://www.planalto.gov.br/x"']) expect(html).toContain(text);
    expect(html).not.toContain("blog.example");
  });
});

describe("quem pode o quê", () => {
  const post = (officeId: string) => {
    const form = new FormData();
    form.set("dados", JSON.stringify({ officeId, code: "codigo-de-teste-0001", question: "" }));
    return POST(new Request("https://sistema.example/api/portal-contador/assistente", { method: "POST", body: form }));
  };
  const attempts = (w: Office): Record<string, () => Promise<ActionResult<unknown>>> => ({
    nome: () => changeChatAction({ officeId: w.id, chatId: w.chats.aberta.id, kind: "nome", title: "Outro nome" }),
    compartilhar: () => changeChatAction({ officeId: w.id, chatId: w.chats.aberta.id, kind: "compartilhar", shared: true }),
    avaliar: () => rateAnswerAction({ officeId: w.id, turnId: w.chats.aberta.turnId, helpful: true }),
    excluir: () => removeChatAction({ officeId: w.id, chatId: w.chats.aberta.id }),
  });
  const results = async (w: Office) => {
    const out: Record<string, string> = {};
    for (const [name, attempt] of Object.entries(attempts(w))) {
      const r = await attempt();
      out[name] = r.ok ? "ok" : /permiss|acesso/i.test(r.error) ? "sem permissão" : /não encontrada/.test(r.error) ? "não existe" : r.error;
    }
    return out;
  };

  it("consulta não muda nada; o responsável só exclui a que o outro compartilhou; o dono faz tudo", async () => {
    const w = await busy();
    signIn(w, "carla");
    expect(await results(w)).toEqual({ nome: "sem permissão", compartilhar: "sem permissão", avaliar: "sem permissão", excluir: "sem permissão" });
    expect((await post(w.id)).status).toBe(403);
    signIn(w, "bruno");
    expect(await results(w)).toEqual({ nome: "ok", compartilhar: "ok", avaliar: "ok", excluir: "ok" });
    signIn(w, "ana");
    const again = await busy();
    signIn(again, "ana");
    expect(await results(again)).toEqual({ nome: "não existe", compartilhar: "não existe", avaliar: "não existe", excluir: "ok" });
    expect(await getById(COLLECTIONS.partnerAiChats, again.chats.aberta.id)).toBeNull();
    expect(await getById(COLLECTIONS.partnerAiTurns, again.chats.aberta.turnId)).toBeNull();
  });

  it("a tela aberta com o escritório anterior não muda o atual", async () => {
    const [w, other] = [await busy(), await busy()];
    signIn(other, "bruno");
    for (const attempt of Object.values(attempts(w))) expect(await attempt()).toMatchObject({ ok: false, error: expect.stringMatching(/escritório/i) });
    expect((await post(w.id)).status).toBe(409);
    expect(await getById(COLLECTIONS.partnerAiChats, w.chats.aberta.id)).toMatchObject({ title: "Retenção do INSS" });
  });

  it("sem entrar ou sem o módulo, nada abre", async () => {
    expect((await post("x")).status).toBe(401);
    const w = await world({ app: false, submodules: ["meus-clientes"] });
    signIn(w, "ana");
    await expect(screen()).rejects.toThrow(/REDIRECT .*sem-permissao/);
    expect((await post(w.id)).status).toBe(403);
    expect(await rateAnswerAction({ officeId: w.id, turnId: "x", helpful: true })).toMatchObject({ ok: false });
  });
});
