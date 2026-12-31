/**
 * ConnectInter no banco (seção 8.9), pelas portas de entrada do escritório: o que as telas leem, as rotas e as ações. Cada
 * papel vê e faz só o que lhe cabe; o que é de outro escritório não existe; nada que é segredo chega ao navegador.
 */
import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => (jar.has(name) ? { value: jar.get(name)! } : undefined),
    // Com um objeto só: o cookie da ida à Meta. A renovação da sessão passa o nome separado, e aqui não interessa.
    set: (cookie: string | { name: string; value: string }) => (typeof cookie === "string" ? undefined : void jar.set(cookie.name, cookie.value)),
    delete: ({ name }: { name: string }) => void jar.delete(name),
  })),
  headers: vi.fn(async () => new Headers({ host: "interos.com.br" })),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
  unstable_rethrow: () => undefined,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => Promise<unknown>) => void background.push(run()) }));

import { GET as NEWS } from "@/app/api/portal-contador/conversas/route";
import { GET as OPEN, PATCH as READ, POST as SEND } from "@/app/api/portal-contador/conversas/[conversa]/route";
import { GET as DRIVE } from "@/app/api/portal-contador/conversas/[conversa]/documentos/route";
import { POST as ATTACH } from "@/app/api/portal-contador/conversas/anexos/route";
import { DELETE as DROP, PUT as PART } from "@/app/api/portal-contador/conversas/anexos/[arquivo]/route";
import { GET as MEDIA } from "@/app/api/portal-contador/conversas/midia/[mensagem]/route";
import { POST as BATCH } from "@/app/api/portal-contador/conversas/envios/route";
import { GET as BATCH_NOW, POST as BATCH_GO } from "@/app/api/portal-contador/conversas/envios/[envio]/route";
import { GET as SHEET } from "@/app/api/portal-contador/conversas/envios/[envio]/planilha/route";
import { POST as FIND, PUT as CONNECT } from "@/app/api/portal-contador/conversas/numeros/route";
import { create, getById, list, update } from "@/server/db";
import { COLLECTIONS, type ActionResult } from "@/domain/types";
import { addMonths } from "@/domain/partners/bank-calendar";
import { CHAT_MESSAGES_PAGE, type Chat, type ChatChannel, type ChatMessage, type ChatUsage } from "@/domain/partners/office-chat";
import type { ChatBatchItem } from "@/domain/partners/office-chat-batch";
import type { DriveFile } from "@/domain/partners/office-drive";
import type { OfficeTask } from "@/domain/partners/office-tasks";
import type { PartnerMembership, PartnerRole } from "@/domain/partners/types";
import * as actions from "@/server/accountant-portal/chat-actions";
import { getChatHome, getChatSummary, type ChatNews, type MessagePage, type MessageView, type OpenChat } from "@/server/accountant-portal/chat";
import { getBatchSetup, getBatchStart, listBatches, type BatchDetail, type BatchSetup } from "@/server/accountant-portal/chat-batches";
import type { ChatDriveFiles } from "@/server/accountant-portal/chat-drive";
import { getSettingsHome, getTemplateAccounts, type ChannelView } from "@/server/accountant-portal/chat-settings";
import type { PortalScope } from "@/server/accountant-portal/scope";
import { ACCESS_DENIED_MESSAGE } from "@/server/auth/errors";
import { requirePortalScreen } from "@/server/auth/partner-session";
import { PARTNER_SESSION_COOKIE, encodePartnerSession } from "@/server/auth/partner-session-token";
import type { BatchReview } from "@/server/partners/chat/batches";
import { changeFiles } from "@/server/partners/drive";
import { FULL, driveFile, fileOf, ownFolders, removeWorlds, restoreOutside, type World } from "./client-app-world";
import { JOANA, background, change, channelNow, chatWith, chatWorld, fakeMeta, hashOf, linesOf, linkNumber, makeChat, makeTemplate, messagesOf, meta, metaSays, notify, onTuesday, receive, refusal, seconds, sentMessages, stored, thisMonth, wamid, type ChatWorld } from "./chat-world";

beforeEach(() => {
  jar.clear();
  fakeMeta();
});
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(background.splice(0));
  restoreOutside();
});
afterAll(removeWorlds);

type Who = "ana" | "bruno" | "carla";
const ROLES: Record<Who, PartnerRole> = { ana: "responsavel", bruno: "operador", carla: "consulta" };
const signIn = (w: World, who: Who = "bruno") => void jar.set(PARTNER_SESSION_COOKIE, encodePartnerSession(w[who].id, w.id, "auth", Date.now(), false));
const SUBMODULES = ["escritorio", "meus-clientes", "tarefas", "documentos", "app-cliente", "conversas"];
const scope = (w: World, who: Who = "bruno") => ({ officeId: w.id, partnerUserId: w[who].id, role: ROLES[who], submodules: new Set(SUBMODULES) }) as unknown as PortalScope;
/** O escritório, com alguém já na tela. */
async function office(who: Who = "bruno", options?: Parameters<typeof chatWorld>[0]) {
  const w = await chatWorld(options);
  signIn(w, who);
  return w;
}
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
async function ok<T>(result: Promise<ActionResult<T>>): Promise<T> {
  const r = await result;
  if (!r.ok) throw new Error(r.error);
  return r.data;
}
const refused = async (result: Promise<ActionResult<unknown>>): Promise<string> => {
  const r = await result;
  return r.ok ? "aceitou" : r.error;
};

const API = "https://sistema.example/api/portal-contador/conversas";
const at = <T extends object>(params: T) => ({ params: Promise.resolve(params) });
const get = (w: World, path = "", query: Record<string, string> = {}) => new Request(`${API}${path}?${new URLSearchParams({ escritorio: w.id, ...query })}`);
const post = (w: World, data: object, method = "POST") => new Request(API, { method, body: JSON.stringify({ officeId: w.id, ...data }) });
interface Reply<T> {
  status: number;
  data: T;
  error?: string;
}
async function reply<T>(response: Response | Promise<Response>): Promise<Reply<T>> {
  const r = await response;
  return { status: r.status, ...((await r.json()) as { data: T; error?: string }) };
}
const news = (w: World, query: Record<string, string> = {}) => reply<ChatNews>(NEWS(get(w, "", query)));
const names = async (w: World, query: Record<string, string> = {}) => (await news(w, query)).data.list!.rows.map((r) => r.name);
const open = (w: World, id: string, query: Record<string, string> = {}) => reply<OpenChat>(OPEN(get(w, `/${id}`, query), at({ conversa: id })));
let clicks = 0;
const send = (w: World, id: string, data: object) => reply<MessageView>(SEND(post(w, { requestId: `clique-${++clicks}`, ...data }), at({ conversa: id })));
const makeMessage = async (w: ChatWorld, chat: Chat, data: Partial<ChatMessage> = {}) => {
  const id = `${chat.id}_m${++clicks}`;
  await create<ChatMessage>(COLLECTIONS.partnerChatMessages, { officeId: w.id, channelId: w.channel.id, chatId: chat.id, at: ago(10), from: "cliente", kind: "texto", text: "Oi", wamid: wamid(id), ...data } as never, id);
  return (await getById<ChatMessage>(COLLECTIONS.partnerChatMessages, id))!;
};

// ---------------------------------------------------------------------------

describe("lista", () => {
  /** Uma conversa em cada situação. */
  async function several(who: Who = "bruno") {
    const w = await office(who);
    await makeChat(w, { profileName: "Livre", waitingSince: ago(5), lastAt: ago(5), department: "fiscal" });
    await makeChat(w, { profileName: "Do Bruno", waitingSince: ago(60), lastAt: ago(20), assigneeId: w.bruno.id });
    await makeChat(w, { profileName: "Respondida", waitingSince: undefined, lastAt: ago(1), assigneeId: w.ana.id });
    await makeChat(w, { profileName: "Encerrada", waitingSince: undefined, status: "encerrada", lastAt: ago(3000), assigneeId: w.bruno.id });
    await makeChat(w, { profileName: "Reservada", waitingSince: ago(90), lastAt: ago(90), assigneeId: w.ana.id, reserved: true });
    await makeChat(w, { profileName: "Família", personal: true });
    await makeChat(w, { profileName: "Só na agenda", status: undefined, live: undefined, waitingSince: undefined, lastAt: undefined });
    return w;
  }

  it("cada aba traz o que é dela, e a contagem bate", async () => {
    const w = await several();
    expect(await names(w)).toEqual(["Do Bruno", "Livre"]);
    expect(await names(w, { aba: "minhas" })).toEqual(["Do Bruno"]);
    expect(await names(w, { aba: "livres" })).toEqual(["Livre"]);
    expect(await names(w, { aba: "todas" })).toEqual(["Respondida", "Livre", "Do Bruno", "Encerrada"]);
    expect((await news(w, { aba: "inventada" })).data.list).toMatchObject({ total: 2, counts: { responder: 2, minhas: 1, livres: 1, todas: 4 } });
    expect(await getChatSummary(scope(w))).toMatchObject({ toReply: 2, mine: 1, free: 1 });
  });

  it("a reservada é só do responsável; a particular e a que é só um nome da agenda, de ninguém", async () => {
    const w = await several("ana");
    expect(await names(w)).toEqual(["Reservada", "Do Bruno", "Livre"]);
    expect((await news(w, { busca: "reserv" })).data.list!.rows).toMatchObject([{ name: "Reservada", reserved: true }]);
    signIn(w, "carla");
    expect(await names(w, { busca: "reserv" })).toEqual([]);
    expect(await names(w, { aba: "todas", busca: "família" })).toEqual([]);
    expect(await names(w, { busca: "agenda" })).toEqual([]);
    expect(await getChatSummary(scope(w, "ana"))).toMatchObject({ toReply: 3 });
  });

  it("procura por nome, telefone e cliente em todas, e filtra por departamento e número", async () => {
    const w = await several();
    await receive(w, { id: "a1", name: "Joana Prado", text: "Bom dia" });
    const other = await linkNumber(w, { label: "Fiscal" });
    expect(await names(w, { busca: "encerrada" })).toEqual(["Encerrada"]);
    expect(await names(w, { busca: "padaria" })).toEqual(["Joana Prado"]);
    expect(await names(w, { busca: "99911-2233" })).toEqual(["Joana Prado"]);
    expect(await names(w, { aba: "todas", departamento: "fiscal" })).toEqual(["Livre"]);
    expect(await names(w, { aba: "todas", numero: other.id })).toEqual([]);
    expect((await news(w, { busca: "joana" })).data.list!.rows[0]).toMatchObject({ clients: ["Oficina Boa Vista", "Padaria Central"], phone: "(88) 99911-2233", unread: 1, lastText: "Bom dia" });
  });

  it.each(["Rescisao.pdf", "Rescisão 12/2026.pdf", "Rescisão: João.pdf", "Rescisão  João.pdf", undefined])("o que foi apagado ou corrigido não fica na lista, nem o nome do arquivo (%s)", async (filename) => {
    const w = await office("carla");
    meta.mime = "application/pdf";
    const [gone, fixed] = [`some${++clicks}`, `muda${++clicks}`];
    const file = (from: string, id: string, caption: string) => receive(w, { id, from, at: new Date(Date.now() - 300_000), raw: { type: "document", document: { id: "m1", mime_type: "application/pdf", ...(filename ? { filename } : {}), caption } } });
    await file(JOANA, gone, "Demissão do João Silva");
    await receive(w, { id: `${gone}x`, raw: { type: "revoke", revoke: { original_message_id: wamid(gone) } } });
    await file("558897700113", fixed, "Senha do banco: 1234");
    await receive(w, { id: `${fixed}x`, from: "558897700113", raw: { type: "edit", edit: { original_message_id: wamid(fixed), message: { type: "document", document: { caption: "Segue" } } } } });
    const { rows } = (await news(w, { aba: "todas" })).data.list!;
    expect(rows.map((r) => r.lastText).sort()).toEqual(["Documento: Segue", "Mensagem apagada"]);
  });

  it("a mensagem antiga que a conversa esconde da equipe também não aparece na lista", async () => {
    const w = await office();
    const phone = "558897700112";
    const past = (id: string, minutes: number, text: string) => notify(w.wabaId, [change(w, "history", { history: [{ metadata: { progress: 100 }, threads: [{ id: phone, messages: [{ id: wamid(id), from: phone, timestamp: seconds(new Date(Date.now() - minutes * 60_000)), type: "text", text: { body: text } }] }] }] })]);
    await receive(w, { id: "velha1", from: phone, name: "Marcos", at: new Date(Date.now() - 180 * 60_000), text: "Bom dia" });
    await past("velha2", 60, "Saiu o resultado do meu exame");
    const seen = async () => [(await news(w, { aba: "todas" })).data.list!.rows[0].lastText, (await open(w, (await chatWith(w, phone)).id)).data.messages.map((m) => m.text)];
    expect(await seen()).toEqual(["Bom dia", ["Bom dia"]]);
    signIn(w, "ana");
    expect((await seen())[1]).toEqual(["Bom dia", "Saiu o resultado do meu exame"]);
  });

  it("quem saiu do escritório, ou só consulta, não cuida de conversa", async () => {
    const w = await office();
    const chat = await makeChat(w, { assigneeId: w.carla.id });
    expect((await news(w)).data.list!.rows[0].assigneeId).toBeUndefined();
    expect(await names(w, { aba: "livres" })).toEqual(["Joana"]);
    expect((await open(w, chat.id)).data.chat.assigneeId).toBeUndefined();
    expect(await getChatSummary(scope(w))).toMatchObject({ free: 1 });
  });

  it("com o mesmo pulso só volta ele; qualquer mensagem muda o pulso", async () => {
    const w = await office();
    const first = (await news(w)).data;
    expect(first).toMatchObject({ list: { total: 0 }, channels: [{ id: w.channel.id, status: "ativo" }] });
    expect((await news(w, { pulso: first.pulse })).data).toEqual({ pulse: first.pulse });
    await receive(w, { id: "p1" });
    const next = (await news(w, { pulso: first.pulse, conversa: (await chatWith(w, JOANA)).id })).data;
    expect(next.pulse).not.toBe(first.pulse);
    expect(next).toMatchObject({ list: { total: 1 }, open: { chat: { name: "Joana" }, messages: [{ text: "Bom dia" }] } });
    // O número que caiu também é novidade.
    await update(COLLECTIONS.partnerChatChannels, w.channel.id, { status: "caiu", statusReason: "A senha mudou" } as never);
    expect((await news(w, { pulso: next.pulse })).data.channels).toMatchObject([{ status: "caiu", reason: "A senha mudou" }]);
  });

  it("os modelos, as respostas prontas e a equipe só vêm quando a tela pede", async () => {
    const w = await office();
    expect((await news(w)).data.home).toBeUndefined();
    await makeTemplate(w, { title: "Guia do mês" });
    const { home, pulse } = (await news(w, { casa: "1" })).data;
    expect(home?.templates).toMatchObject([{ title: "Guia do mês" }]);
    expect(home?.people.map((p) => p.name)).toContain("Bruno");
    // Sem novidade na lista, a resposta continua curta.
    expect((await news(w, { casa: "1", pulso: pulse })).data).toEqual({ pulse });
  });

  it("de quarenta em quarenta, com o total", async () => {
    const w = await office();
    for (let i = 0; i < 45; i++) await makeChat(w, { profileName: `Pessoa ${i}` });
    expect((await news(w)).data.list).toMatchObject({ total: 45, rows: { length: 40 } });
    expect((await news(w, { linhas: "80" })).data.list!.rows).toHaveLength(45);
  });

  it("a tela de outro escritório não lê este, e sem sessão não há resposta", async () => {
    const [w, other] = [await office(), await chatWorld()];
    const chat = await makeChat(other);
    expect(await news(other)).toMatchObject({ status: 409, error: expect.stringContaining("escritório ativo mudou") });
    expect((await news(w, { conversa: chat.id })).data.open).toBeNull();
    expect((await open(w, chat.id)).status).toBe(404);
    jar.clear();
    expect((await NEWS(get(w))).status).toBe(401);
  });

  it("sem o módulo contratado, ninguém entra", async () => {
    const w = await office("ana", { submodules: ["meus-clientes"] });
    expect((await NEWS(get(w))).status).toBe(403);
    expect(await refused(actions.saveChatSettingsAction({ officeId: w.id, settings: { sign: true } }))).not.toBe("aceitou");
  });
});

describe("conversa", () => {
  it("de quem é, até quando dá para escrever, e nada do que é do servidor", async () => {
    const w = await office();
    await receive(w, { id: "c1", name: "Joana P." });
    const chat = await chatWith(w, JOANA);
    const { data } = await open(w, chat.id);
    expect(data.chat).toMatchObject({ name: "Joana P.", baseName: "Joana P.", dial: "5588999112233", phone: "(88) 99911-2233", started: true, linked: [{ name: "Oficina Boa Vista" }, { name: "Padaria Central" }] });
    expect(Date.parse(data.chat.windowUntil!)).toBeGreaterThan(Date.now() + 23 * 3_600_000);
    const all = JSON.stringify([data, (await news(w)).data, await getChatHome(scope(w)), await getBatchStart(scope(w)), await getSettingsHome(scope(w, "ana"), 1)]);
    for (const secret of ["tokenSealed", "pinSealed", "chave-do-escritorio", "keys", "mediaId", "segredo-do-app", "senha-do-endereco"]) expect(all).not.toContain(secret);
  });

  it("as mensagens vêm de cinquenta em cinquenta, sem partir as do mesmo instante", async () => {
    const w = await office();
    const chat = await makeChat(w);
    // Três no mesmo segundo, bem na divisa da página.
    const start = Date.now() - 3_600_000;
    for (let i = 0; i < CHAT_MESSAGES_PAGE + 6; i++) await makeMessage(w, chat, { text: `m${i}`, at: new Date(start + (i >= 5 && i <= 7 ? 5 : i) * 1000).toISOString() });
    const page = (await open(w, chat.id)).data;
    expect(page.messages.at(-1)!.text).toBe(`m${CHAT_MESSAGES_PAGE + 5}`);
    expect(page.messages[0].text).toBe("m5");
    const older = await reply<MessagePage>(OPEN(get(w, `/${chat.id}`, { antes: page.before! }), at({ conversa: chat.id })));
    expect(older.data.messages.map((m) => m.text)).toEqual(["m0", "m1", "m2", "m3", "m4"]);
    expect(older.data.before).toBeUndefined();
    expect((await open(w, chat.id, { antes: "ontem" })).status).toBe(400);
  });

  it("citação daqui, de outra página e do que não existe mais", async () => {
    const w = await office();
    const chat = await makeChat(w);
    const old = await makeMessage(w, chat, { text: "Quanto deu o imposto?", at: ago(5000) });
    for (let i = 0; i < CHAT_MESSAGES_PAGE; i++) await makeMessage(w, chat, { at: ago(500 - i) });
    await makeMessage(w, chat, { from: "escritorio", text: "R$ 200", quote: old.wamid, at: ago(2) });
    await makeMessage(w, chat, { text: "?", quote: "wamid.sumiu", at: ago(1) });
    const { messages } = (await open(w, chat.id)).data;
    expect(messages.slice(-2).map((m) => m.quote)).toEqual([{ id: old.id, from: "cliente", text: "Quanto deu o imposto?" }, { text: "Mensagem anterior" }]);
  });

  it("a apagada aparece como apagada; o que dizia, só o responsável abre, e fica registrado", async () => {
    const w = await office();
    const chat = await makeChat(w);
    const file = await stored(w, { name: "Nota.pdf", status: "conversa" } as never);
    const m = await makeMessage(w, chat, { text: "", original: "Me mande os valores", deletedAt: ago(1), deletedBy: "cliente", kind: "documento", file: { id: file, name: "Nota.pdf", mime: "application/pdf", size: 500, state: "pronto" } });
    const seen = (await open(w, chat.id)).data.messages[0];
    expect(seen).toMatchObject({ text: "", deletedBy: "cliente" });
    expect(JSON.stringify(seen)).not.toMatch(/valores|Nota|hasOriginal/);
    expect((await MEDIA(get(w, `/midia/${m.id}`), at({ mensagem: m.id }))).status).toBe(404);
    expect(await refused(actions.revealMessageAction({ officeId: w.id, id: m.id }))).toBe(ACCESS_DENIED_MESSAGE);
    signIn(w, "ana");
    expect((await open(w, chat.id)).data.messages[0].hasOriginal).toBe(true);
    // O arquivo dela também só abre depois do registro.
    expect((await MEDIA(get(w, `/midia/${m.id}`), at({ mensagem: m.id }))).status).toBe(404);
    expect(await ok(actions.revealMessageAction({ officeId: w.id, id: m.id }))).toEqual({ text: "Me mande os valores", file: { state: "pronto", name: "Nota.pdf", mime: "application/pdf", size: 500 } });
    expect((await MEDIA(get(w, `/midia/${m.id}`), at({ mensagem: m.id }))).status).toBe(200);
    expect((await messagesOf(chat)).at(-1)!.text).toBe("Ana abriu uma mensagem apagada");
  });

  it("as antigas de quem não é cliente só o responsável vê, até liberar", async () => {
    const w = await office();
    const chat = await makeChat(w, { oldHidden: true });
    for (let i = 0; i < 3; i++) await makeMessage(w, chat, { history: true, text: `antiga ${i}`, at: ago(900 - i) });
    await makeMessage(w, chat, { text: "nova" });
    expect((await open(w, chat.id)).data.messages.map((m) => m.text)).toEqual(["nova"]);
    expect((await open(w, chat.id)).data.chat.oldHidden).toBeUndefined();
    signIn(w, "ana");
    expect((await open(w, chat.id)).data).toMatchObject({ chat: { oldHidden: true }, messages: { length: 4 } });
    await ok(actions.restrictChatAction({ officeId: w.id, id: chat.id, change: { kind: "liberar-antigas" } }));
    signIn(w, "bruno");
    expect((await open(w, chat.id)).data.messages.filter((m) => m.history)).toHaveLength(3);
  });
});

describe("responder", () => {
  it("manda, e a resposta já vem como a tela mostra; a recusa da Meta vem na mensagem", async () => {
    const w = await office();
    const chat = await makeChat(w);
    const [asked] = [await makeMessage(w, chat, { text: "Quando vence?" })];
    const sent = await send(w, chat.id, { text: "Dia 20", quoteId: asked.id });
    expect(sent).toMatchObject({ status: 200, data: { from: "escritorio", text: "Dia 20", state: "enviada", byId: w.bruno.id, quote: { id: asked.id, text: "Quando vence?" } } });
    metaSays("/messages", refusal(131026));
    const no = await send(w, chat.id, { text: "De novo" });
    expect(no).toMatchObject({ status: 200, data: { state: "falhou", error: expect.any(String) } });
    expect(await send(w, chat.id, { text: "   " })).toMatchObject({ status: 400 });
    expect(await reply(SEND(new Request(API, { method: "POST", body: "{" }), at({ conversa: chat.id })))).toMatchObject({ status: 400, error: "A mensagem chegou incompleta. Tente de novo." });
  });

  it("a tela reconhece a que ela mesma mandou; para os outros, o id do clique não vai", async () => {
    const w = await office();
    const chat = await makeChat(w);
    const sent = await send(w, chat.id, { requestId: "clique-meu-1", text: "Dia 20" });
    expect(sent.data.requestId).toBe("clique-meu-1");
    const note = await ok(actions.writeChatNoteAction({ officeId: w.id, chatId: chat.id, requestId: "clique-meu-2", text: "Pagou" }));
    expect(note.requestId).toBe("clique-meu-2");
    const clicksOf = async () => (await open(w, chat.id)).data.messages.map((m) => m.requestId);
    expect(await clicksOf()).toEqual(["clique-meu-1", "clique-meu-2"]);
    signIn(w, "ana");
    expect(await clicksOf()).toEqual([undefined, undefined]);
  });

  it("abrir a conversa tira a contagem", async () => {
    const w = await office();
    const chat = await makeChat(w, { unread: 4 });
    expect((await READ(post(w, {}, "PATCH"), at({ conversa: chat.id }))).status).toBe(200);
    expect((await news(w)).data.list!.rows[0].unread).toBe(0);
  });

  it("quem só consulta lê, e não escreve, não muda e não manda", async () => {
    const w = await office("carla");
    const chat = await makeChat(w);
    expect((await open(w, chat.id)).status).toBe(200);
    const id = chat.id;
    for (const r of [
      SEND(post(w, { requestId: "clique-xyz", text: "Oi" }), at({ conversa: id })),
      READ(post(w, {}, "PATCH"), at({ conversa: id })),
      ATTACH(post(w, { name: "a.pdf", size: 10, sha256: "x" })),
      BATCH(post(w, {})),
      BATCH_GO(post(w, { kind: "continuar" }), at({ envio: "x" })),
      FIND(post(w, {})),
      CONNECT(post(w, {}, "PUT")),
    ])
      expect((await r).status).toBe(403);
    const base = { officeId: w.id, id, chatId: id, channelId: w.channel.id };
    const all: ActionResult<unknown>[] = await Promise.all(Object.values(actions).map((action) => (action as (input: unknown) => Promise<ActionResult<unknown>>)(base)));
    expect(all).toHaveLength(19);
    expect(new Set(all.map((r) => (r.ok ? "aceitou" : r.error)))).toEqual(new Set([ACCESS_DENIED_MESSAGE]));
    expect(sentMessages()).toEqual([]);
  });

  it("a equipe não configura nem reserva", async () => {
    const w = await office("bruno");
    const chat = await makeChat(w);
    const { turnOffNumberAction, labelNumberAction, saveChatSettingsAction, saveQuickReplyAction, removeQuickReplyAction, restrictChatAction, deleteChatAction, revealMessageAction } = actions;
    for (const action of [turnOffNumberAction, labelNumberAction, saveChatSettingsAction, saveQuickReplyAction, removeQuickReplyAction, restrictChatAction, deleteChatAction, revealMessageAction])
      expect(await refused(action({ officeId: w.id, id: chat.id }))).toBe(ACCESS_DENIED_MESSAGE);
    expect((await FIND(post(w, {}))).status).toBe(403);
  });
});

describe("arquivos", () => {
  const bytes = new Uint8Array(3000).map((_, i) => (i * 7) % 253);
  const start = (w: World, name = "guia.pdf") => reply<{ id: string; chunkCount: number }>(ATTACH(post(w, { name, size: bytes.byteLength, sha256: hashOf(bytes) })));
  const part = (w: World, id: string, data = bytes) => PART(new Request(`${API}/anexos/${id}?parte=0`, { method: "PUT", body: data }), at({ arquivo: id }));
  const media = (w: World, id: string, query: Record<string, string> = {}, headers: Record<string, string> = {}) => MEDIA(new Request(`${API}/midia/${id}?${new URLSearchParams(query)}`, { headers }), at({ mensagem: id }));

  it("do computador: sobe em partes, vai com a mensagem e abre pela conversa", async () => {
    const w = await office();
    const chat = await makeChat(w);
    const upload = (await start(w)).data;
    expect((await part(w, upload.id)).status).toBe(200);
    const sent = (await send(w, chat.id, { text: "Segue", uploadId: upload.id })).data;
    expect(sent.file).toEqual({ state: "pronto", name: "guia.pdf", mime: "application/pdf", size: 3000 });
    const whole = await media(w, sent.id);
    expect(whole.headers.get("content-disposition")).toContain("inline");
    expect(createHash("sha256").update(new Uint8Array(await whole.arrayBuffer())).digest("hex")).toBe(hashOf(bytes).slice(7));
    const piece = await media(w, sent.id, {}, { range: "bytes=100-199" });
    expect([piece.status, piece.headers.get("content-range"), (await piece.arrayBuffer()).byteLength]).toEqual([206, "bytes 100-199/3000", 100]);
    expect((await media(w, sent.id, { download: "1" })).headers.get("content-disposition")).toContain("attachment");
  });

  it("desistir devolve o espaço, e o anexo de outra pessoa não se usa", async () => {
    const w = await office();
    const chat = await makeChat(w);
    const upload = (await start(w)).data;
    await part(w, upload.id);
    signIn(w, "ana");
    expect((await send(w, chat.id, { text: "Oi", uploadId: upload.id })).status).toBe(400);
    expect((await part(w, upload.id)).status).toBe(400);
    signIn(w, "bruno");
    expect((await DROP(post(w, {}, "DELETE"), at({ arquivo: upload.id }))).status).toBe(200);
    expect(await getById<DriveFile>(COLLECTIONS.partnerFiles, upload.id)).toBeNull();
    expect((await reply(PART(new Request(`${API}/anexos/x?parte=abc`, { method: "PUT", body: bytes }), at({ arquivo: "x" })))).status).toBe(400);
  });

  it("guardado numa pasta reservada, some para a equipe, até o nome", async () => {
    const w = await office("ana");
    await ownFolders(w);
    const chat = await makeChat(w);
    const file = await stored(w, { name: "Retirada.pdf", folder: "f_socios" });
    const m = await makeMessage(w, chat, { kind: "documento", text: "", file: { id: file, name: "Retirada.pdf", mime: "application/pdf", size: 500, state: "pronto" } });
    expect((await open(w, chat.id)).data.messages[0].file).toMatchObject({ state: "pronto", inDrive: true });
    await makeMessage(w, chat, { text: "Recebi", quote: m.wamid, at: ago(2) });
    signIn(w, "bruno");
    const seen = async () => (await open(w, chat.id)).data.messages;
    expect((await seen())[0].file).toEqual({ state: "fora" });
    expect((await seen())[1].quote).toMatchObject({ id: m.id, text: "Documento" });
    expect((await media(w, m.id)).status).toBe(404);
    // Na lixeira, o nome continua escondido.
    await changeFiles(w.id, [file], { kind: "excluir" }, w.ana, FULL);
    expect(JSON.stringify(await seen())).not.toContain("Retirada");
  });

  it("o arquivo da pasta reservada não vai de novo pela mão de quem não a vê", async () => {
    const w = await office("ana");
    await ownFolders(w);
    const chat = await makeChat(w);
    const driveFileId = await stored(w, { name: "Retirada.pdf", folder: "f_socios" });
    metaSays("/messages", refusal(131026), true);
    const sent = (await send(w, chat.id, { driveFileId })).data;
    expect([sent.state, (await news(w)).data.list!.rows[0].lastText]).toEqual(["falhou", "Oi"]);
    signIn(w, "bruno");
    expect((await send(w, chat.id, { again: sent.id })).status).toBe(400);
    signIn(w, "ana");
    expect((await send(w, chat.id, { again: sent.id })).data.state).toBe("enviada");
    expect((await news(w, { aba: "todas" })).data.list!.rows[0].lastText).toBe("Documento");
  });

  it("o registro do arquivo no DriveInter não diz para quem foi, se a conversa é reservada", async () => {
    const w = await office("ana");
    const [reserved, common] = [await makeChat(w, { reserved: true, profileName: "Sócio Marcos" }), await makeChat(w, { profileName: "Beto" })];
    for (const [chat, name] of [[reserved, "Acordo.pdf"], [common, "Guia.pdf"]] as const) await send(w, chat.id, { driveFileId: await stored(w, { name }) });
    const files = await list<DriveFile>(COLLECTIONS.partnerFiles, { where: [["officeId", "==", w.id]] });
    expect(files.map((f) => f.log.at(-1)!.text).sort()).toEqual(["Mandou pelo WhatsApp para Beto", "Mandou pelo WhatsApp para uma conversa reservada"]);
  });

  it("o que o navegador não abre só baixa, e quem abre o endereço errado lê o motivo", async () => {
    const w = await office();
    const chat = await makeChat(w);
    const file = await stored(w, { name: "Planilha.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", status: "conversa" } as never);
    const m = await makeMessage(w, chat, { kind: "documento", text: "", file: { id: file, name: "Planilha.xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: 500, state: "pronto" } });
    expect((await media(w, m.id)).headers.get("content-disposition")).toContain("attachment");
    const page = await media(w, "nada", {}, { accept: "text/html" });
    expect([page.status, await page.text()]).toEqual([404, expect.stringContaining("Voltar às conversas")]);
    jar.clear();
    // Sem sessão: a tela de entrar, que depois volta a este arquivo.
    const signIn = await media(w, m.id, {}, { accept: "text/html" });
    expect([signIn.status, signIn.headers.get("location")]).toEqual([303, expect.stringMatching(/^\/login\?(sessao=expirada&)?next=%2Fapi%2Fportal-contador%2F/)]);
  });

  describe("do DriveInter", () => {
    const pick = (w: World, chat: Pick<Chat, "id">, query: Record<string, string> = {}) => reply<ChatDriveFiles>(DRIVE(get(w, `/${chat.id}/documentos`, query), at({ conversa: chat.id })));
    const found = async (...args: Parameters<typeof pick>) => (await pick(...args)).data.files.map((f) => `${f.name} (${f.clientName})`).sort();

    it("traz os dos clientes de quem a pessoa fala; os dos outros, só quando se pede", async () => {
      const w = await office();
      await ownFolders(w);
      const month = thisMonth();
      const add = (data: Partial<DriveFile>) => driveFile(w, { competence: month, completedAt: ago(10), sentMonth: month, ...data });
      await add({ name: "DAS.pdf" });
      await add({ name: "Folha.pdf", clientId: w.oficina, folder: "pessoal" });
      await add({ name: "Laudo.pdf", clientId: w.clinica });
      await add({ name: "Tabela de honorários.pdf", clientId: null, folder: "f_contratos" });
      await add({ name: "Retirada.pdf", folder: "f_socios" });
      await add({ name: "Apagado.pdf", status: "lixeira" });
      // Joana responde pela Padaria e pela Oficina, pelo telefone do cadastro.
      const joana = await makeChat(w, { phone: JOANA });
      expect(await found(w, joana)).toEqual(["DAS.pdf (Padaria Central)", "Folha.pdf (Oficina Boa Vista)"]);
      expect(await found(w, joana, { todos: "1" })).toEqual(["DAS.pdf (Padaria Central)", "Folha.pdf (Oficina Boa Vista)", "Laudo.pdf (Clínica Vida)", "Tabela de honorários.pdf (Do escritório)"]);
      expect(await found(w, joana, { busca: "folha" })).toEqual(["Folha.pdf (Oficina Boa Vista)"]);
      expect(await found(w, joana, { busca: "laudo" })).toEqual([]);
      // Quem não é de nenhum cliente escolhe entre todos.
      expect(await found(w, await makeChat(w))).toHaveLength(4);
      signIn(w, "ana");
      expect(await found(w, joana)).toContain("Retirada.pdf (Padaria Central)");
    });

    it("só para quem atende, e numa conversa que a pessoa vê", async () => {
      const w = await office("carla");
      const chat = await makeChat(w);
      const reserved = await makeChat(w, { reserved: true });
      expect((await pick(w, chat)).status).toBe(403);
      signIn(w, "bruno");
      expect((await pick(w, reserved)).status).toBe(404);
      expect((await pick(await chatWorld(), chat)).status).toBe(409);
    });
  });

  it("guardar no DriveInter e criar tarefa, a partir da mensagem", async () => {
    const w = await office();
    const chat = await makeChat(w);
    const file = await stored(w, { name: "IMG-1.jpg", clientId: undefined, folder: "conversas", competence: undefined, status: "conversa" } as never);
    const m = await makeMessage(w, chat, { kind: "imagem", text: "Conta de luz", file: { id: file, name: "IMG-1.jpg", mime: "image/jpeg", size: 500, state: "pronto" } });
    await ok(actions.keepChatFileAction({ officeId: w.id, messageId: m.id, clientId: w.padaria, folder: "fiscal", competence: "2026-11", name: "Conta de luz.jpg" }));
    expect(await fileOf(file)).toMatchObject({ status: "ativo", clientId: w.padaria, folder: "fiscal", name: "Conta de luz.jpg" });
    expect(await refused(actions.keepChatFileAction({ officeId: w.id, messageId: m.id, clientId: w.padaria, folder: "fiscal", competence: "2026-11", name: " " }))).toBe("Dê um nome ao arquivo");
    await ok(actions.createChatTaskAction({ officeId: w.id, chatId: chat.id, messageId: m.id, title: "Lançar conta de luz", department: "fiscal", dueDate: "2026-12-31", clientId: w.padaria, assigneeId: "" }));
    const [task] = await list<OfficeTask>(COLLECTIONS.partnerTasks, { where: [["officeId", "==", w.id]] });
    expect((await open(w, chat.id)).data.messages[0]).toMatchObject({ file: { inDrive: true, name: "IMG-1.jpg" }, task: { id: task.id, title: "Lançar conta de luz", done: false } });
    expect(await refused(actions.createChatTaskAction({ officeId: w.id, chatId: chat.id, title: "x", department: "fiscal", dueDate: "amanhã" }))).toBe("Data inválida");
  });
});

describe("organizar", () => {
  it("abre, assume, passa, dá nome, liga ao cliente, escreve recado e encerra", async () => {
    const w = await office();
    const { id } = await ok(actions.openChatAction({ officeId: w.id, channelId: w.channel.id, phone: "88 99911-2233", name: "Joana", clientId: w.padaria }));
    const change = (c: object) => ok(actions.changeChatAction({ officeId: w.id, id, change: c }));
    // Sem mensagem ainda, só abre pelo endereço.
    expect(await names(w, { aba: "todas" })).toEqual([]);
    expect((await open(w, id)).data.chat).toMatchObject({ started: false, name: "Joana" });
    await change({ kind: "reabrir" });
    await change({ kind: "assumir" });
    await change({ kind: "nome", name: "Joana da Padaria" });
    await change({ kind: "cliente", clientId: w.oficina, on: false });
    await change({ kind: "lote", receives: false });
    expect((await open(w, id)).data.chat).toMatchObject({ name: "Joana da Padaria", ownName: "Joana da Padaria", assigneeId: w.bruno.id, noBatch: true, linked: [{ id: w.padaria }] });
    const note = await ok(actions.writeChatNoteAction({ officeId: w.id, chatId: id, requestId: "recado-0001", text: "Prefere áudio" }));
    expect(note).toMatchObject({ from: "recado", text: "Prefere áudio", byName: "Bruno" });
    await change({ kind: "passar", personId: w.ana.id });
    expect((await open(w, id)).data.chat.assigneeId).toBe(w.ana.id);
    await change({ kind: "encerrar" });
    expect((await open(w, id)).data.chat.open).toBe(false);
    expect(await refused(actions.openChatAction({ officeId: w.id, channelId: w.channel.id, phone: "123" }))).toBe("Confira o telefone, com o DDD.");
    expect(await refused(actions.changeChatAction({ officeId: w.id, id, change: { kind: "reservar", on: true } }))).not.toBe("aceitou");
  });

  it("reservar, particular e excluir são do responsável", async () => {
    const w = await office("ana");
    const [chat, gone] = [await makeChat(w), await makeChat(w, { profileName: "Vai sair" })];
    await makeMessage(w, chat);
    await makeMessage(w, gone);
    await ok(actions.restrictChatAction({ officeId: w.id, id: chat.id, change: { kind: "reservar", on: true } }));
    expect((await open(w, chat.id)).data.chat.reserved).toBe(true);
    await ok(actions.restrictChatAction({ officeId: w.id, id: chat.id, change: { kind: "reservar", on: false } }));
    await ok(actions.restrictChatAction({ officeId: w.id, id: chat.id, change: { kind: "particular", on: true } }));
    expect((await open(w, chat.id)).status).toBe(404);
    expect((await getSettingsHome(scope(w, "ana"), 1)).personal).toMatchObject([{ id: chat.id, name: "Joana" }]);
    await ok(actions.restrictChatAction({ officeId: w.id, id: chat.id, change: { kind: "particular", on: false } }));
    expect((await getSettingsHome(scope(w, "ana"), 1)).personal).toEqual([]);
    expect(await ok(actions.deleteChatAction({ officeId: w.id, id: gone.id }))).toEqual({ messages: 1 });
    expect((await open(w, gone.id)).status).toBe(404);
  });
});

describe("envio em lote", () => {
  /** Guias da Padaria e da Oficina (as duas da Joana, que está conversando) e da Clínica, sem telefone. */
  async function guides(count = 3) {
    const w = await office();
    const chat = await makeChat(w, { phone: "5588999112233" });
    for (let i = 1; i <= count; i++) await stored(w, { name: `Guia ${i}.pdf` });
    return { w, chat };
  }
  const ask = (w: ChatWorld, more: object = {}) => actions.reviewBatchAction({ officeId: w.id, ask: { kind: "documentos", channelId: w.channel.id, from: { folder: "fiscal", competence: "2026-11" }, ...more } });
  const order = (w: ChatWorld, r: BatchReview, more: object = {}) =>
    post(w, { requestId: `envio-${++clicks}`, channelId: w.channel.id, kind: "documentos", title: "Guias de novembro", templateId: r.model.id, lines: linesOf("documentos", r.rows), ...more });
  const detail = (w: World, id: string, query: Record<string, string> = {}) => reply<BatchDetail>(BATCH_NOW(get(w, `/envios/${id}`, query), at({ envio: id })));
  const settle = async () => void (await Promise.all(background.splice(0)));

  it("da sugestão à planilha", async () => {
    onTuesday();
    const { w } = await guides();
    await driveFile(w, { name: "DARF.pdf", clientId: w.clinica });
    expect((await getBatchStart(scope(w))).suggestions).toEqual(expect.arrayContaining([{ folder: "fiscal", competence: "2026-11", files: 4, clients: 2 }]));
    const review = await ok(ask(w));
    expect(review.skipped).toMatchObject([{ label: "DARF.pdf", client: "Clínica Vida" }]);
    const made = await reply<{ id: string }>(BATCH(order(w, review)));
    expect(made.status).toBe(200);
    await settle();
    expect(sentMessages()).toHaveLength(3);
    const { data } = await detail(w, made.data.id);
    expect(data).toMatchObject({ batch: { status: "pronto", total: 3, sent: 3, byName: "Bruno" }, counts: { enviadas: 3, fila: 0, falharam: 0 }, total: 3, page: 1 });
    expect(data.rows.map((r) => [r.clientName, r.title, r.state])).toEqual([1, 2, 3].map((i) => ["Padaria Central", `Guia ${i}`, "enviada"]));
    expect((await listBatches(scope(w))).rows).toMatchObject([{ id: made.data.id, title: "Guias de novembro" }]);
    const sheet = await SHEET(get(w, `/envios/${made.data.id}/planilha`), at({ envio: made.data.id }));
    expect(sheet.headers.get("content-disposition")).toMatch(/envio-\d{4}-\d{2}-\d{2}\.xlsx/);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await sheet.arrayBuffer());
    const rows = book.worksheets[0];
    expect(rows.rowCount).toBe(4);
    expect([1, 2, 3, 4, 5, 6].map((c) => rows.getRow(2).getCell(c).value)).toEqual(["Padaria Central", "Joana", "(88) 99911-2233", "Guia 1", "Guia 1.pdf", "Enviada"]);
    // A hora de São Paulo, como ela aparece no Excel.
    const local = new Date(Date.parse(data.rows[0].sentAt!) - 3 * 3_600_000).toISOString().slice(0, 16);
    expect((rows.getRow(2).getCell(8).value as Date).toISOString().slice(0, 16)).toBe(local);
  });

  it("recortes, busca e páginas; o que falhou vai de novo", async () => {
    const { w } = await guides(3);
    metaSays("/messages", refusal(131026), true);
    const made = await reply<{ id: string }>(BATCH(order(w, await ok(ask(w)))));
    await settle();
    const { id } = made.data;
    expect((await detail(w, id)).data.counts).toMatchObject({ enviadas: 2, falharam: 1 });
    expect((await detail(w, id, { situacao: "falharam" })).data).toMatchObject({ total: 1, rows: [{ state: "falhou", error: expect.any(String) }] });
    expect((await detail(w, id, { busca: "guia 2" })).data.rows.map((r) => r.title)).toEqual(["Guia 2"]);
    for (const busca of ["joana padaria", "99911-2233", "88 99911 2233"]) expect((await detail(w, id, { busca })).data.total).toBe(3);
    expect((await detail(w, id, { busca: "oficina" })).data.total).toBe(0);
    expect((await detail(w, id, { pagina: "9" })).data).toMatchObject({ page: 1, total: 3 });
    expect(await reply(BATCH_GO(post(w, { kind: "reenviar" }), at({ envio: id })))).toMatchObject({ status: 200, data: { count: 1 } });
    await settle();
    expect((await detail(w, id)).data).toMatchObject({ counts: { enviadas: 3, falharam: 0 }, batch: { status: "pronto" } });
    expect((await reply(BATCH_GO(post(w, { kind: "reenviar" }), at({ envio: id })))).error).toBe("Nenhuma mensagem deste envio falhou.");
  });

  it("sem confirmação: contadas à parte, e mandadas de novo só a pedido", async () => {
    const { w } = await guides(2);
    metaSays("/messages", "sem resposta", true);
    const { id } = (await reply<{ id: string }>(BATCH(order(w, await ok(ask(w)))))).data;
    await settle();
    expect((await detail(w, id)).data).toMatchObject({ batch: { status: "pronto", sent: 1, failed: 0, unsure: 1 }, counts: { enviadas: 1, incertas: 1, falharam: 0 } });
    expect((await detail(w, id, { situacao: "incertas" })).data).toMatchObject({ total: 1, rows: [{ state: "incerta" }] });
    expect(await reply(BATCH_GO(post(w, { kind: "reenviar", which: "incerta" }), at({ envio: id })))).toMatchObject({ status: 200, data: { count: 1 } });
    await settle();
    expect((await detail(w, id)).data.batch).toMatchObject({ status: "pronto", sent: 2, unsure: 0 });
  });

  it("o clique repetido depois de mudar a revisão diz que valeu o primeiro", async () => {
    onTuesday();
    const { w } = await guides(2);
    const review = await ok(ask(w));
    const send = (more: object) => reply<{ id: string; changed?: true }>(BATCH(order(w, review, { requestId: "mesmo-clique-1", later: true, ...more })));
    const { data } = await send({});
    expect(data).toEqual({ id: data.id });
    expect((await send({})).data).toEqual(data);
    expect((await send({ title: "Outro nome" })).data).toEqual({ id: data.id, changed: true });
  });

  it("pasta reservada não aparece no começo do envio, nem para o responsável", async () => {
    onTuesday();
    const { w } = await guides(1);
    await ownFolders(w);
    await driveFile(w, { name: "Retirada.pdf", folder: "f_socios" });
    signIn(w, "ana");
    const { folders, own, suggestions } = await getBatchStart(scope(w, "ana"));
    expect([folders.some((f) => f.key === "f_socios"), own.some((f) => f.id === "f_socios"), suggestions.map((s) => s.folder)]).toEqual([false, false, ["fiscal"]]);
  });

  it("marcado para depois não sai agora; dá para adiantar ou cancelar", async () => {
    onTuesday();
    const { w } = await guides(1);
    const later = await reply<{ id: string }>(BATCH(order(w, await ok(ask(w)), { later: true })));
    await settle();
    expect(sentMessages()).toEqual([]);
    expect((await detail(w, later.data.id)).data.batch).toMatchObject({ status: "agendado", nextAt: expect.any(String) });
    expect((await BATCH_GO(post(w, { kind: "continuar" }), at({ envio: later.data.id }))).status).toBe(200);
    await settle();
    expect(sentMessages()).toHaveLength(1);
    const again = await reply<{ id: string }>(BATCH(order(w, await ok(ask(w, { forced: [] })), { later: true })).catch(() => new Response("{}")));
    // Tudo já foi: sem nada para mandar, não há envio.
    expect(again.status).toBe(400);
    await stored(w, { name: "Guia nova.pdf" });
    const third = await reply<{ id: string }>(BATCH(order(w, await ok(ask(w)), { later: true })));
    await ok(actions.cancelBatchAction({ officeId: w.id, id: third.data.id }));
    expect((await detail(w, third.data.id)).data).toMatchObject({ batch: { status: "cancelado", endedByName: "Bruno" }, counts: { canceladas: 1 } });
    expect(await refused(actions.cancelBatchAction({ officeId: w.id, id: third.data.id }))).toBe("Este envio já terminou.");
  });

  it("a linha da conversa reservada não diz para quem foi, nem na planilha, nem na busca", async () => {
    const { w, chat } = await guides(1);
    const { data } = await reply<{ id: string }>(BATCH(order(w, await ok(ask(w)))));
    await settle();
    await update(COLLECTIONS.partnerChats, chat.id, { reserved: true } as never);
    const [row] = (await detail(w, data.id)).data.rows;
    expect(row).toEqual({ id: expect.any(String), state: "enviada", sentAt: expect.any(String), clientName: "Conversa reservada", contactName: "", title: "" });
    expect((await detail(w, data.id, { busca: "padaria" })).data.total).toBe(0);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await (await SHEET(get(w), at({ envio: data.id }))).arrayBuffer());
    expect(JSON.stringify(book.worksheets[0].getRow(2).values)).not.toMatch(/Padaria|Guia|Joana|9991/);
    signIn(w, "ana");
    expect((await detail(w, data.id)).data.rows[0]).toMatchObject({ clientName: "Padaria Central", chatId: chat.id });
    // Excluída a conversa, a linha dela continua sem dizer.
    await ok(actions.deleteChatAction({ officeId: w.id, id: chat.id }));
    signIn(w, "carla");
    expect((await detail(w, data.id)).data.rows[0]).toMatchObject({ clientName: "Conversa reservada", contactName: "", title: "" });
  });

  it("o de outro escritório não existe, e o pedido torto é recusado", async () => {
    const { w } = await guides(1);
    const { data } = await reply<{ id: string }>(BATCH(order(w, await ok(ask(w)))));
    await settle();
    const other = await office();
    expect((await detail(other, data.id)).status).toBe(404);
    expect((await SHEET(get(other), at({ envio: data.id }))).status).toBe(404);
    expect((await reply(BATCH_GO(post(other, { kind: "reenviar" }), at({ envio: data.id })))).status).toBe(400);
    expect(await reply(BATCH(post(other, { requestId: "envio-xyz-1", kind: "documentos" })))).toMatchObject({ status: 400, error: "O envio chegou incompleto. Confira a revisão de novo." });
    expect(await refused(actions.reviewBatchAction({ officeId: other.id, ask: { kind: "documentos", channelId: w.channel.id, from: { fileIds: [] } } }))).not.toBe("aceitou");
  });

  it("aviso para um regime, com o que falta preencher", async () => {
    const { w } = await guides(0);
    const template = await makeTemplate(w, { title: "Aviso", standard: "aviso", header: undefined, body: "Olá, {{1}}! {{2}}", fields: [{ key: "cliente", label: "Cliente" }, { key: "livre", label: "Aviso" }] });
    const all = await ok(actions.reviewBatchAction({ officeId: w.id, ask: { kind: "aviso", channelId: w.channel.id } }));
    expect([all.model.id, all.rows.map((r) => r.clientName)]).toEqual([template.id, ["Oficina Boa Vista", "Padaria Central"]]);
    const simples = all.rows.filter((r) => r.clientId === w.padaria);
    const made = await reply<{ id: string }>(BATCH(post(w, { requestId: "aviso-0001", channelId: w.channel.id, kind: "aviso", title: "Recesso", templateId: template.id, typed: [null, "Fechado dia 24."], lines: linesOf("aviso", simples) })));
    expect(made.status).toBe(200);
    await settle();
    expect(sentMessages()).toMatchObject([{ text: { body: "Olá, Padaria Central! Fechado dia 24." } }]);
  });

  it("o que a tela de conferir recebe: o nome do envio, os modelos que servem e, num aviso, os clientes", async () => {
    const { w } = await guides();
    const doc = await makeTemplate(w);
    const notice = await makeTemplate(w, { title: "Aviso", standard: "aviso", header: undefined });
    await makeTemplate(w, { title: "Outra conta", wabaId: "999" });
    await makeTemplate(w, { title: "Em análise", status: "analise" });
    // Outro número, de outra conta: a tela troca de número sem recarregar, e precisa saber que modelos ele tem.
    const other = await linkNumber(w, { label: "Fiscal" });
    const theirs = await makeTemplate(w, { title: "Guia", wabaId: other.wabaId });
    const setup = async (who: "ana" | "bruno", from?: Parameters<typeof getBatchSetup>[1]) => {
      signIn(w, who);
      return (await getBatchSetup(await requirePortalScreen("contador.conversas"), from)) as BatchSetup;
    };
    await create(COLLECTIONS.partnerChatBatches, { officeId: w.id, channelId: w.channel.id, status: "pronto" } as never);
    const folder = await setup("bruno", { folder: "fiscal", competence: "2026-11" });
    expect(folder.templates).toMatchObject([{ id: doc.id, channelIds: [w.channel.id] }, { id: theirs.id, channelIds: [other.id] }]);
    expect(folder).toMatchObject({ channelId: w.channel.id, folder: "Fiscal de novembro de 2026", clients: [], review: { rows: [{ clientId: w.padaria, docs: [{}, {}, {}] }], model: { id: doc.id } } });
    const [one] = folder.review.rows[0].docs;
    expect(await setup("bruno", { fileIds: [one.fileId] })).toMatchObject({ folder: undefined, review: { rows: [{ docs: [one] }] } });
    expect(await setup("bruno")).toMatchObject({ channelId: w.channel.id, templates: [{ id: notice.id }], clients: [{ id: w.clinica }, { id: w.oficina, taxRegime: "mei" }, { id: w.padaria, tags: ["Tem folha"] }], tags: ["Tem folha"] });
    expect(await setup("bruno", { folder: "sumiu", competence: "outubro" })).toEqual({ problem: "Escolha a pasta e o mês." });
    // O número do último envio caiu: outro que esteja ligado; sem nenhum, só o motivo.
    await update(COLLECTIONS.partnerChatChannels, w.channel.id, { status: "caiu" } as never);
    expect(await setup("bruno")).toMatchObject({ channelId: other.id, channels: [{ id: other.id }] });
    await update(COLLECTIONS.partnerChatChannels, other.id, { status: "caiu" } as never);
    expect(await setup("bruno")).toEqual({ problem: "Nenhum número do escritório está ligado no ConnectInter." });
  });

  it("vinte envios por página, do mais novo ao mais antigo", async () => {
    const w = await office();
    for (let i = 0; i < 23; i++) {
      const { id } = await create(COLLECTIONS.partnerChatBatches, { officeId: w.id, channelId: w.channel.id, kind: "aviso", title: `Envio ${i}`, status: "pronto", createdByName: "Bruno", total: 1, sent: 1, delivered: 0, read: 0, failed: 0 } as never, `${w.id}_b${i}`);
      await update(COLLECTIONS.partnerChatBatches, id, { createdAt: ago(100 - i) } as never);
    }
    const first = await listBatches(scope(w));
    expect([first.rows.length, first.rows[0].title]).toEqual([20, "Envio 22"]);
    expect((await listBatches(scope(w), first.before)).rows.map((r) => r.title)).toEqual(["Envio 2", "Envio 1", "Envio 0"]);
  });
});

describe("números, modelos e ajustes", () => {
  it("a ida à Meta e a volta: só no navegador e no escritório em que começou, e uma vez só", async () => {
    const [w, other] = [await office("ana"), await chatWorld()];
    const start = async () => new URL((await ok(actions.startNumberAction({ officeId: w.id }))).url).searchParams;
    const query = await start();
    expect(query.get("redirect_uri")).toBe("https://interos.com.br/portal-contador/conversas/ajustes");
    const state = query.get("state")!;
    expect(state.length).toBeGreaterThan(30);
    const cookies = [...jar];
    const back = (w: World, state: string) => reply(FIND(post(w, { code: "codigo-da-volta-da-meta", state })));
    const EXPIRED = "A autorização venceu, ou começou em outro navegador ou escritório. Clique em Ligar um número e tente de novo.";
    expect(await back(w, "inventado")).toMatchObject({ status: 400, error: EXPIRED });
    signIn(other, "ana");
    expect(await back(other, state)).toMatchObject({ status: 400, error: EXPIRED });
    expect(meta.calls).toEqual([]);
    // A volta certa é gasta mesmo quando a Meta recusa o código.
    signIn(w, "ana");
    metaSays("oauth/access_token", refusal(100));
    expect((await back(w, state)).error).toContain("A Meta não deixou ligar o número");
    expect(await back(w, state)).toMatchObject({ status: 400, error: EXPIRED });
    // Quem não é responsável nem começa.
    jar.clear();
    signIn(w, "bruno");
    expect(await refused(actions.startNumberAction({ officeId: w.id }))).toBe(ACCESS_DENIED_MESSAGE);
    cookies.forEach(([name, value]) => name.includes("connectinter") && jar.set(name, value));
    expect((await back(w, state)).status).toBe(403);
  });

  it("acha os números da conta e liga um", async () => {
    const w = await office("ana");
    await ok(actions.turnOffNumberAction({ officeId: w.id, id: w.channel.id }));
    const state = new URL((await ok(actions.startNumberAction({ officeId: w.id }))).url).searchParams.get("state")!;
    metaSays("oauth/access_token", { json: { access_token: "chave-nova-do-escritorio" } });
    metaSays("debug_token", { json: { data: { is_valid: true, app_id: "9001", scopes: ["whatsapp_business_management", "whatsapp_business_messaging"], granular_scopes: [{ scope: "whatsapp_business_management", target_ids: ["8001"] }] } } });
    metaSays("8001/phone_numbers", { json: { data: [{ id: "70012345", display_phone_number: "+55 88 3511-0009", verified_name: "Alfa", is_on_biz_app: true }] } });
    const found = await reply<ChannelView[]>(FIND(post(w, { code: "codigo-da-volta-da-meta", state })));
    expect(found).toMatchObject({ status: 200, data: [{ status: "desligado", authorized: true, onApp: true, phone: "(88) 3511-0009" }] });
    expect(JSON.stringify(found)).not.toContain("chave-nova");
    const id = found.data[0].id;
    // Achado e ainda não ligado: aparece nos ajustes, e em mais lugar nenhum.
    expect((await getSettingsHome(scope(w, "ana"), 1)).channels.map((c) => [c.phone, c.connectedAt === undefined])).toEqual([["(88) 3511-0000", false], ["(88) 3511-0009", true]]);
    expect((await getChatHome(scope(w))).channels.map((c) => c.phone)).toEqual(["(88) 3511-0000"]);
    expect(await reply(CONNECT(post(w, { id, history: true }, "PUT")))).toMatchObject({ status: 200, data: { state: "ligado", templates: 4 } });
    expect(await getById<ChatChannel>(COLLECTIONS.partnerChatChannels, id)).toMatchObject({ status: "ativo", historySync: "pedida" });
    expect((await reply(CONNECT(post(w, { id, pin: "12" }, "PUT")))).error).toBe("O código tem seis números.");
    expect((await reply(FIND(post(w, { code: "" })))).status).toBe(400);
    await ok(actions.labelNumberAction({ officeId: w.id, id, label: "Recepção" }));
    const home = await getSettingsHome(scope(w, "ana"), 2);
    expect(home.limit).toBe(2);
    expect(home.channels.map((c) => [c.label, c.status])).toEqual([["Recepção", "ativo"], ["(88) 3511-0000", "desligado"]]);
  });

  it("o uso de cada mês, com o que a Meta cobra e em quanto tempo se respondeu", async () => {
    const w = await office("ana");
    const month = thisMonth();
    const use = async () => (await getSettingsHome(scope(w, "ana"), 1)).use[w.channel.id];
    const count = (at: string, data: object) => create<ChatUsage>(COLLECTIONS.partnerChatUsage, { officeId: w.id, channelId: w.channel.id, month: at, ...data } as never, `${w.channel.id}__${at}`);
    // Recém-ligado: só o mês corrente, ainda sem nada.
    expect(await use()).toMatchObject([{ month, received: 0, sent: 0, reais: 0, billed: {} }]);
    await count(month, { received: 12, sent: 30, billed: { gratis: 20, utilidade: 10 }, waits: { "15min": 4 } });
    expect(await use()).toMatchObject([{ month, received: 12, sent: 30, reais: expect.closeTo(0.35), waits: { "15min": 4, "1h": 0 } }]);
    // Vai até o primeiro mês com uso, sem pular o que ficou parado no meio, e no máximo seis.
    await count(addMonths(month, -2), { received: 5, sent: 1 });
    await count(addMonths(month, -6), { received: 9, sent: 9 });
    expect((await use()).map((m) => [m.month, m.received])).toEqual([[month, 12], [addMonths(month, -1), 0], [addMonths(month, -2), 5]]);
  });

  it("a assinatura aparece como vale: sem escolha, ligada quando mais de uma pessoa atende", async () => {
    const w = await office("ana");
    const sign = async () => (await getSettingsHome(scope(w, "ana"), 1)).settings.sign;
    expect(await sign()).toBe(true);
    const memberships = await list<PartnerMembership>(COLLECTIONS.partnerMemberships, { where: [["officeId", "==", w.id]] });
    await update(COLLECTIONS.partnerMemberships, memberships.find((m) => m.partnerUserId === w.bruno.id)!.id, { status: "desligado" } as never);
    expect(await sign()).toBe(false);
    // Mudar outra coisa não escolhe por ele.
    await ok(actions.saveChatSettingsAction({ officeId: w.id, settings: { showRead: true } }));
    await update(COLLECTIONS.partnerMemberships, memberships.find((m) => m.partnerUserId === w.bruno.id)!.id, { status: "ativo" } as never);
    expect(await sign()).toBe(true);
  });

  it("ajustes e respostas prontas chegam às conversas", async () => {
    const w = await office("ana");
    await ok(actions.saveChatSettingsAction({ officeId: w.id, settings: { sign: false, warnMinutes: 30, closedOn: true, hours: [null, { from: "08:00", to: "18:00" }, null, null, null, null, null] } }));
    expect(await refused(actions.saveChatSettingsAction({ officeId: w.id, settings: { hours: [{ from: "8h", to: "18h" }, null, null, null, null, null, null] } }))).toBe("Confira os horários · Confira os horários");
    const reply = await ok(actions.saveQuickReplyAction({ officeId: w.id, title: "Pix", text: "A chave é o CNPJ." }));
    expect((await getSettingsHome(scope(w, "ana"), 1)).settings).toMatchObject({ sign: false, warnMinutes: 30, closedOn: true, hours: { 1: { from: "08:00", to: "18:00" } } });
    expect((await getChatHome(scope(w))).quickReplies).toEqual([reply]);
    await ok(actions.removeQuickReplyAction({ officeId: w.id, id: reply.id }));
    expect((await getChatHome(scope(w))).quickReplies).toEqual([]);
  });

  it("modelos: os quatro num clique, um próprio, e a lista da Meta", async () => {
    const w = await office();
    const base = { officeId: w.id, channelId: w.channel.id };
    expect((await getTemplateAccounts(scope(w)))[0]).toMatchObject({ ready: true, missing: ["documento", "pedido", "retomar", "aviso"], templates: [] });
    expect(await ok(actions.createStandardTemplatesAction(base))).toEqual({ created: 4 });
    expect(await ok(actions.createChatTemplateAction({ ...base, title: "Reunião", text: "Olá, {cliente}! A reunião é {quando}. Até lá.", examples: ["", "terça, às 14h"] }))).toEqual({ status: "analise" });
    const [account] = await getTemplateAccounts(scope(w));
    expect(account).toMatchObject({ channelId: w.channel.id, labels: ["(88) 3511-0000"], missing: [], templates: { length: 5 } });
    expect(account.templates.at(-1)).toMatchObject({ title: "Reunião", status: "analise", createdByName: "Bruno" });
    // Em análise não serve para mandar.
    expect((await getChatHome(scope(w))).templates).toEqual([]);
    await makeTemplate(w, { title: "Documento" });
    expect((await getChatHome(scope(w))).templates).toMatchObject([{ title: "Documento", withFile: true, channelIds: [w.channel.id] }]);
    metaSays("/message_templates", refusal(190));
    expect(await refused(actions.syncChatTemplatesAction(base))).not.toBe("aceitou");
  });

  it("o número de outro escritório não se mexe daqui", async () => {
    const [w, other] = [await office("ana"), await chatWorld()];
    expect(await refused(actions.turnOffNumberAction({ officeId: w.id, id: other.channel.id }))).not.toBe("aceitou");
    expect(await refused(actions.labelNumberAction({ officeId: w.id, id: other.channel.id, label: "Meu" }))).not.toBe("aceitou");
    expect(await refused(actions.syncChatTemplatesAction({ officeId: w.id, channelId: other.channel.id }))).not.toBe("aceitou");
    expect((await reply(CONNECT(post(w, { id: other.channel.id }, "PUT")))).status).toBe(400);
    expect((await channelNow(other)).status).toBe("ativo");
    expect(meta.calls).toEqual([]);
    expect((await list<ChatBatchItem>(COLLECTIONS.partnerChatBatchItems, { where: [["officeId", "==", w.id]] })).length).toBe(0);
  });
});
