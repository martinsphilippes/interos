/**
 * ConnectInter no banco (seção 8.9): o que chega do WhatsApp, pela rota de verdade. Aviso repetido, fora de ordem ou ao
 * mesmo tempo dá no mesmo; o contato é um só pelo telefone e pelo código; o que não é para guardar não é guardado.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => Promise<unknown>) => void background.push(run()) }));

import { NextRequest } from "next/server";
import { GET } from "@/app/api/webhooks/connectinter/route";
import { col, create, getById, list, update } from "@/server/db";
import { COLLECTIONS } from "@/domain/types";
import type { Chat, ChatMessage } from "@/domain/partners/office-chat";
import type { ChatBatch, ChatBatchItem } from "@/domain/partners/office-chat-batch";
import type { ChatTemplate } from "@/domain/partners/office-chat-templates";
import type { DriveFile, OfficeDrive } from "@/domain/partners/office-drive";
import type { PartnerNotice } from "@/domain/partners/types";
import { sweepFiles } from "@/server/partners/chat/media";
import { applyState } from "@/server/partners/chat/states";
import { sweepNotices, type InboxNotice } from "@/server/partners/chat/inbox";
import { driveFile, fileOf, minutes, removeWorlds, restoreOutside, type World } from "./client-app-world";
import { JOANA, OFFICE_PHONE, background, change, channelNow, chatWith, chatWorld, chatsOf, echoed, fakeMeta, inbound, makeChat, makeTemplate, messagesOf, meta, metaSays, notify, receive, refusal, seconds, sentMessages, settings, status, usageOf, wamid, type ChatWorld } from "./chat-world";

beforeEach(fakeMeta);
afterEach(restoreOutside);
afterAll(removeWorlds);

const ago = (n: number) => minutes(-n, new Date());
const inbox = () => list<InboxNotice>(COLLECTIONS.partnerChatInbox);
const only = async (w: World) => {
  const chats = await chatsOf(w);
  expect(chats).toHaveLength(1);
  return chats[0];
};
const texts = async (chat: Pick<Chat, "id">) => (await messagesOf(chat)).map((m) => m.text);
const say = (id: string, data: Record<string, unknown>) => update(COLLECTIONS.partnerChats, id, data as never);

describe("a porta de entrada", () => {
  it("só entra o que a Meta assinou, e o aviso some depois de tratado", async () => {
    const w = await chatWorld();
    expect((await notify(w.wabaId, [inbound(w, { id: "a1" })], "sha256=00")).status).toBe(401);
    expect(await chatsOf(w)).toEqual([]);
    expect(await (await receive(w, { id: "a1" })).json()).toEqual({ received: 1 });
    expect(await texts(await only(w))).toEqual(["Bom dia"]);
    expect(await inbox()).toEqual([]);
  });

  it("a Meta confere o endereço com a senha combinada", async () => {
    const ask = (token: string) => GET(new NextRequest(`https://sistema.example/api/webhooks/connectinter?hub.mode=subscribe&hub.challenge=123&hub.verify_token=${token}`));
    expect(await ask("senha-do-endereco").text()).toBe("123");
    expect(ask("outra").status).toBe(403);
  });

  it("número que ninguém ligou, escritório suspenso ou sem o módulo: nada é guardado", async () => {
    const [w, off] = [await chatWorld(), await chatWorld({ submodules: ["documentos"] })];
    await notify("1", [{ ...inbound(w, { id: "b1" }), value: { ...inbound(w, { id: "b1" }).value, metadata: { display_phone_number: "1", phone_number_id: "1" } } }]);
    await receive(off, { id: "b2" });
    await update(COLLECTIONS.partnerOffices, w.id, { status: "suspenso" } as never);
    await receive(w, { id: "b3" });
    expect([...(await chatsOf(w)), ...(await chatsOf(off)), ...(await inbox())]).toEqual([]);
  });

  it("o tratamento que falha volta na rotina", async () => {
    const w = await chatWorld();
    const raw = JSON.stringify({ entryId: w.wabaId, ...inbound(w, { id: "c1" }) });
    await create<InboxNotice>(COLLECTIONS.partnerChatInbox, { raw, receivedAt: ago(3).toISOString(), leaseUntil: ago(1).toISOString(), tries: 0 } as never, "c1");
    expect(await sweepNotices(new Date(), Date.now() + 60_000)).toEqual({ done: 1, waiting: 0, dropped: 0 });
    expect(await texts(await only(w))).toEqual(["Bom dia"]);
    await create<InboxNotice>(COLLECTIONS.partnerChatInbox, { raw: "não é json", receivedAt: ago(3).toISOString(), leaseUntil: ago(1).toISOString(), tries: 9 } as never, "c2");
    expect(await sweepNotices(new Date(), Date.now() + 60_000)).toEqual({ done: 0, waiting: 1, dropped: 0 });
    const [failed] = await inbox();
    expect(failed).toMatchObject({ tries: 10, failedAt: expect.any(String) });
    // Uma semana depois, some.
    expect(await sweepNotices(minutes(7 * 1440 + 1, new Date()), Date.now() + 60_000)).toEqual({ done: 0, waiting: 0, dropped: 1 });
    expect(await inbox()).toEqual([]);
  });
});

describe("mensagem do cliente", () => {
  it("abre a conversa com quem cuida do cliente, e o repetido não duplica", async () => {
    const w = await chatWorld();
    // O WhatsApp entrega o celular sem o nono dígito, e o cadastro tem com.
    await receive(w, { id: "d1", text: "Cadê minha guia?" });
    await receive(w, { id: "d1", text: "Cadê minha guia?" });
    const chat = await only(w);
    expect(chat).toMatchObject({ phone: JOANA, profileName: "Joana", status: "aberta", live: true, unread: 1, assigneeId: w.bruno.id, lastText: "Cadê minha guia?", lastFrom: "cliente" });
    expect(chat.waitingSince).toBe(chat.lastInboundAt);
    expect(await usageOf(w)).toMatchObject({ received: 1 });
    expect((await channelNow(w)).pulse).toBeTruthy();
  });

  it("duas mensagens juntas de alguém novo abrem uma conversa só", async () => {
    const w = await chatWorld();
    await Promise.all(["e1", "e2", "e3"].map((id) => receive(w, { id, from: "5588988001122", text: id })));
    const chat = await only(w);
    expect(chat.unread).toBe(3);
    expect((await texts(chat)).sort()).toEqual(["e1", "e2", "e3"]);
    expect(await usageOf(w)).toMatchObject({ received: 3 });
  });

  it("a mesma pessoa pelo código e pelo telefone vira uma conversa só, sem perder nada", async () => {
    const w = await chatWorld();
    await receive(w, { id: "f1", text: "pelo telefone", at: ago(5) });
    await receive(w, { id: "f2", from: "", userId: "BR.9", text: "pelo código", at: ago(4) });
    expect(await chatsOf(w)).toHaveLength(2);
    await receive(w, { id: "f3", userId: "BR.9", text: "os dois", at: ago(3) });
    const chat = await only(w);
    expect(chat).toMatchObject({ phone: JOANA, userId: "BR.9", unread: 3 });
    expect(await texts(chat)).toEqual(["pelo telefone", "pelo código", "os dois"]);
  });

  it("telefone que passou para outra pessoa não leva a conversa da antiga", async () => {
    const w = await chatWorld();
    const old = await makeChat(w, { phone: "5588988110022", userId: "BR.velha", profileName: "Antiga" });
    const known = await makeChat(w, { phone: undefined, userId: "BR.nova", profileName: "Nova" });
    await receive(w, { id: "g1", from: "5588988110022", userId: "BR.nova", name: "Nova" });
    const chats = await chatsOf(w);
    expect(chats.find((c) => c.id === old.id)).toMatchObject({ userId: "BR.velha", profileName: "Antiga" });
    expect(chats.find((c) => c.id === old.id)!.phone).toBeUndefined();
    expect(chats.find((c) => c.id === known.id)).toMatchObject({ phone: "5588988110022", userId: "BR.nova" });
    // Escrevendo de novo só pelo telefone, cai na pessoa certa.
    await receive(w, { id: "g2", from: "5588988110022", text: "de novo" });
    expect(await texts(known)).toEqual(["Bom dia", "de novo"]);
  });

  it("reabre a encerrada com quem cuidava; quem saiu do escritório não cuida mais", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w, { phone: "5588988110033", status: "encerrada", assigneeId: w.ana.id, waitingSince: undefined, unread: undefined, lastReplyAt: ago(5).toISOString() });
    await receive(w, { id: "h1", from: "5588988110033" });
    expect(await only(w)).toMatchObject({ status: "aberta", assigneeId: w.ana.id, unread: 1 });
    await say(chat.id, { status: "encerrada" });
    await update(COLLECTIONS.partnerMemberships, `${w.id}__${w.ana.id}`, { status: "encerrado" } as never);
    await receive(w, { id: "h2", from: "5588988110033" });
    const back = await only(w);
    expect(back.status).toBe("aberta");
    expect(back.assigneeId).toBeUndefined();
  });

  it("de conversa particular, nada é guardado", async () => {
    const w = await chatWorld();
    await makeChat(w, { phone: "5588988110044", personal: true, status: undefined, lastText: undefined, unread: undefined, waitingSince: undefined, lastInboundAt: undefined });
    await receive(w, { id: "i1", from: "5588988110044", raw: { type: "image", image: { id: "m1", mime_type: "image/jpeg" } } });
    await echoed(w, { id: "i2", from: "5588988110044" });
    const chat = await only(w);
    expect(await messagesOf(chat)).toEqual([]);
    expect(chat.lastText).toBeUndefined();
    expect(await usageOf(w)).toBeUndefined();
    expect(meta.calls).toEqual([]);
  });
});

describe("o que sai pelo celular", () => {
  it("entra na conversa e tira de Para responder, sem dizer quem foi", async () => {
    const w = await chatWorld();
    await receive(w, { id: "j1", at: ago(10) });
    await echoed(w, { id: "j2", text: "Já mando", at: ago(5) });
    const chat = await only(w);
    expect(chat).toMatchObject({ unread: 0, lastText: "Já mando", lastFrom: "escritorio", status: "aberta" });
    expect(chat.waitingSince).toBeUndefined();
    const [, mine] = await messagesOf(chat);
    expect(mine).toMatchObject({ from: "escritorio", byPhone: true, state: "enviada" });
    expect(mine.byId).toBeUndefined();
    expect(await usageOf(w)).toMatchObject({ received: 1, sent: 1, waits: { "15min": 1 } });
    // O celular às vezes repete o que o portal mandou.
    await echoed(w, { id: "j2", text: "Já mando", at: ago(5) });
    expect(await messagesOf(chat)).toHaveLength(2);
  });
});

describe("sobre uma mensagem que já está na conversa", () => {
  const about = (w: ChatWorld, id: string, raw: Record<string, unknown>) => receive(w, { id, raw });

  it("reação, edição e mensagem apagada", async () => {
    const w = await chatWorld();
    await receive(w, { id: "k1", text: "Me manda o DAS", at: ago(5) });
    await about(w, "k2", { type: "reaction", reaction: { message_id: wamid("k1"), emoji: "👍" } });
    await about(w, "k3", { type: "edit", edit: { original_message_id: wamid("k1"), message: { type: "text", text: { body: "Me manda o DAS de novembro" } } } });
    let chat = await only(w);
    let [m] = await messagesOf(chat);
    expect(m).toMatchObject({ text: "Me manda o DAS de novembro", original: "Me manda o DAS", reactions: { cliente: "👍" }, editedAt: expect.any(String) });
    expect(chat.lastText).toBe("Me manda o DAS de novembro");
    await about(w, "k4", { type: "reaction", reaction: { message_id: wamid("k1") } });
    await about(w, "k5", { type: "revoke", revoke: { original_message_id: wamid("k1") } });
    chat = await only(w);
    [m] = await messagesOf(chat);
    expect(m).toMatchObject({ text: "", original: "Me manda o DAS", deletedBy: "cliente" });
    expect(m.reactions?.cliente).toBeUndefined();
    expect(chat.lastText).toBe("Mensagem apagada");
    expect(await messagesOf(chat)).toHaveLength(1);
  });

  it("um lado não apaga a mensagem do outro", async () => {
    const w = await chatWorld();
    await receive(w, { id: "l1", text: "original", at: ago(5) });
    await echoed(w, { id: "l2", raw: { type: "revoke", revoke: { original_message_id: wamid("l1") } } });
    expect(await texts(await only(w))).toEqual(["original"]);
  });

  it("chegou antes da mensagem: espera uma vez e depois desiste", async () => {
    const w = await chatWorld();
    await about(w, "n1", { type: "reaction", reaction: { message_id: wamid("n2"), emoji: "🙏" } });
    expect((await inbox()).map((n) => n.tries)).toEqual([1]);
    await receive(w, { id: "n2" });
    expect(await sweepNotices(minutes(2, new Date()), Date.now() + 60_000)).toMatchObject({ done: 1 });
    expect((await messagesOf(await only(w)))[0].reactions).toEqual({ cliente: "🙏" });
    await about(w, "n3", { type: "reaction", reaction: { message_id: wamid("nunca"), emoji: "🙏" } });
    expect(await sweepNotices(minutes(2, new Date()), Date.now() + 60_000)).toMatchObject({ done: 1 });
    expect(await inbox()).toEqual([]);
  });
});

describe("a situação de cada mensagem", () => {
  const outgoing = async (w: ChatWorld, chat: Chat, data: Partial<ChatMessage> = {}) => {
    const id = `${w.id}_saida${Math.random().toString(36).slice(2, 8)}`;
    await create<ChatMessage>(COLLECTIONS.partnerChatMessages, { officeId: w.id, channelId: w.channel.id, chatId: chat.id, at: ago(2).toISOString(), from: "escritorio", kind: "texto", text: "Segue", byId: w.ana.id, byName: "Ana", state: "enviando", ...data } as never, id);
    return id;
  };
  const now = (id: string) => getById<ChatMessage>(COLLECTIONS.partnerChatMessages, id).then((m) => m!);

  it("só anda para a frente, conta uma vez e cobra a entregue", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w);
    const id = await outgoing(w, chat);
    // O aviso chega antes da resposta da Meta ao envio: o nosso código acha a mensagem.
    await status(w, wamid("o1"), "delivered", { biz_opaque_callback_data: id, pricing: { type: "regular", category: "service" } });
    await applyState(id, { state: "enviada", at: new Date().toISOString(), wamid: wamid("o1") });
    await status(w, wamid("o1"), "sent");
    await status(w, wamid("o1"), "read", { pricing: { type: "regular", category: "service" } });
    expect(await now(id)).toMatchObject({ state: "lida", wamid: wamid("o1"), billing: "servico", deliveredAt: expect.any(String), readAt: expect.any(String) });
    expect(await usageOf(w)).toMatchObject({ sent: 1, billed: { servico: 1 }, waits: { "15min": 1 } });
    const after = await only(w);
    expect(after).toMatchObject({ assigneeId: w.ana.id, unread: 0, lastText: "Segue" });
    expect(after.waitingSince).toBeUndefined();
  });

  it("aceita que volta recusada: o cliente continua esperando, e o motivo aparece", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w);
    const id = await outgoing(w, chat);
    await applyState(id, { state: "enviada", at: new Date().toISOString(), wamid: wamid("p1") });
    expect((await only(w)).waitingSince).toBeUndefined();
    await status(w, wamid("p1"), "failed", { errors: [{ code: 131026, title: "x" }] });
    expect(await now(id)).toMatchObject({ state: "falhou", errorCode: 131026, error: "Este número não recebe WhatsApp, ou bloqueou o escritório." });
    expect((await only(w)).waitingSince).toBe(chat.lastInboundAt);
    expect(await usageOf(w)).toMatchObject({ sent: 0 });
  });

  it("no envio em lote, acerta a linha, o total e a marca do arquivo", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w);
    const file = await driveFile(w, {});
    await create<ChatBatch>(COLLECTIONS.partnerChatBatches, { officeId: w.id, channelId: w.channel.id, total: 1, sent: 0 } as never, `${w.id}_lote`);
    const itemId = `${w.id}_item`;
    const id = await outgoing(w, chat, { batchId: `${w.id}_lote`, itemId, kind: "documento", file: { id: file, name: "DAS.pdf", state: "pronto" }, template: { id: "t", title: "Documento", values: [] } });
    await create<ChatBatchItem>(COLLECTIONS.partnerChatBatchItems, { officeId: w.id, batchId: `${w.id}_lote`, chatId: chat.id, messageId: id, state: "enviando" } as never, itemId);
    await applyState(id, { state: "enviada", at: new Date().toISOString(), wamid: wamid("q1") });
    expect((await fileOf(file)).wa).toMatchObject({ messageId: id, byName: "Ana" });
    // O lote não responde a pergunta de ninguém.
    expect(await only(w)).toMatchObject({ waitingSince: chat.waitingSince, templateAt: expect.any(String) });
    await status(w, wamid("q1"), "delivered");
    expect(await getById<ChatBatchItem>(COLLECTIONS.partnerChatBatchItems, itemId)).toMatchObject({ state: "entregue", deliveredAt: expect.any(String) });
    expect(await getById<ChatBatch>(COLLECTIONS.partnerChatBatches, `${w.id}_lote`)).toMatchObject({ sent: 1, delivered: 1 });
  });
});

describe("sobre a pessoa", () => {
  it("trocou de número: a conversa vai junto", async () => {
    const w = await chatWorld();
    await receive(w, { id: "r1", at: ago(5) });
    await notify(w.wabaId, [change(w, "messages", { messages: [{ id: wamid("r2"), from: JOANA, timestamp: seconds(new Date()), type: "system", system: { type: "user_changed_number", wa_id: "558877665544" } }] })]);
    const chat = await only(w);
    expect(chat.phone).toBe("558877665544");
    expect(await texts(chat)).toEqual(["Bom dia", "Trocou de número: agora é (88) 97766-5544"]);
    await receive(w, { id: "r3", from: "558877665544", text: "Oi do novo" });
    expect(await only(w)).toMatchObject({ unread: 2 });
  });

  it("a agenda do celular dá nome, e quem nunca escreveu não aparece até escrever", async () => {
    const w = await chatWorld();
    await receive(w, { id: "s1", at: ago(5) });
    const contacts = [
      { full_name: "Joana da Padaria", phone_number: JOANA },
      { full_name: "Seu Raimundo", phone_number: "5588988776655" },
    ];
    const sync = () => notify(w.wabaId, [change(w, "smb_app_state_sync", { state_sync: contacts.map((contact) => ({ type: "contact", action: "add", contact, metadata: { timestamp: seconds(new Date()) } })) })]);
    await sync();
    await sync();
    const chats = await chatsOf(w);
    expect(chats).toHaveLength(2);
    expect(chats.find((c) => c.phone === JOANA)).toMatchObject({ savedName: "Joana da Padaria", status: "aberta" });
    const raimundo = chats.find((c) => c.phone === "5588988776655")!;
    expect(raimundo.savedName).toBe("Seu Raimundo");
    expect(raimundo.status).toBeUndefined();
    expect((await channelNow(w)).contactSync).toBe("pronta");
    await receive(w, { id: "s2", from: "558888776655" });
    expect((await chatsOf(w)).find((c) => c.id === raimundo.id)).toMatchObject({ savedName: "Seu Raimundo", status: "aberta", unread: 1 });
  });
});

describe("as conversas antigas do celular", () => {
  const thread = (phone: string, rows: [id: string, from: "cliente" | "escritorio", minutesAgo: number, raw?: Record<string, unknown>][]) => ({
    id: phone,
    messages: rows.map(([id, from, n, raw]) => ({ id: wamid(id), from: from === "cliente" ? phone : OFFICE_PHONE, timestamp: seconds(ago(n)), history_context: { status: "READ" }, ...(raw ?? { type: "text", text: { body: id } }) })),
  });
  const history = (w: ChatWorld, progress: number, threads: unknown[]) => notify(w.wabaId, [change(w, "history", { history: [{ metadata: { phase: 0, chunk_order: 1, progress }, threads }] })]);

  it("entra em pedaços, sem repetir, e só o que ficou sem resposta ontem é para responder", async () => {
    const w = await chatWorld();
    await history(w, 40, [thread(JOANA, [["t3", "escritorio", 700], ["t4", "cliente", 600]]), thread("558877001122", [["u1", "cliente", 5000]])]);
    await history(w, 100, [thread(JOANA, [["t1", "cliente", 90_000], ["t2", "escritorio", 80_000]])]);
    await history(w, 40, [thread(JOANA, [["t3", "escritorio", 700], ["t4", "cliente", 600]])]);
    const joana = await chatWith(w, JOANA);
    expect(await texts(joana)).toEqual(["t1", "t2", "t3", "t4"]);
    expect(joana).toMatchObject({ status: "aberta", assigneeId: w.bruno.id, lastText: "t4" });
    expect(joana.waitingSince).toBeTruthy();
    expect([joana.oldHidden, joana.unread, joana.lastInboundAt, joana.live]).toEqual([undefined, undefined, undefined, undefined]);
    // Quem não é cliente fica só para o responsável.
    expect(await chatWith(w, "558877001122")).toMatchObject({ status: "encerrada", oldHidden: true });
    expect(await channelNow(w)).toMatchObject({ historySync: "pronta", historyProgress: 100 });
    expect(await usageOf(w)).toBeUndefined();
  });

  it("o arquivo vem num aviso à parte e completa a mensagem; de quem não é cliente, não é baixado", async () => {
    const w = await chatWorld();
    await history(w, 100, [thread(JOANA, [["v1", "cliente", 3000, { type: "media_placeholder" }]]), thread("558877001133", [["v2", "cliente", 3000, { type: "media_placeholder" }]])]);
    for (const [phone, id] of [[JOANA, "v1"], ["558877001133", "v2"]])
      await notify(w.wabaId, [change(w, "history", { messages: [{ id: wamid(id), from: phone, timestamp: seconds(ago(3000)), type: "image", image: { id: "m9", mime_type: "image/jpeg", caption: "nota" } }] })]);
    const [joana] = await messagesOf(await chatWith(w, JOANA));
    expect(joana).toMatchObject({ kind: "imagem", text: "nota", history: true, file: { state: "pronto" } });
    const [other] = await messagesOf(await chatWith(w, "558877001133"));
    expect(other.kind).toBe("imagem");
    expect(other.file).toBeUndefined();
  });

  it("o que o portal já tinha não entra de novo, e o histórico recusado fica dito", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w, { phone: "5588988110055" });
    await create<ChatMessage>(COLLECTIONS.partnerChatMessages, { officeId: w.id, channelId: w.channel.id, chatId: chat.id, at: ago(50).toISOString(), from: "escritorio", kind: "texto", text: "pelo portal", state: "lida", wamid: wamid("x1") } as never, `${w.id}_x1`);
    await history(w, 100, [thread("5588988110055", [["x1", "escritorio", 50], ["x2", "cliente", 60]])]);
    expect(await texts(chat)).toEqual(["x2", "pelo portal"]);
    await notify(w.wabaId, [change(w, "history", { errors: [{ code: 2593109 }] })]);
    expect((await channelNow(w)).historySync).toBe("recusada");
  });
});

describe("mensagens automáticas", () => {
  const closed = [null, null, null, null, null, null, null];

  it("fora do horário, o aviso sai uma vez e não conta como resposta", async () => {
    const w = await chatWorld();
    await settings(w, { closedOn: true, closedText: "Voltamos às 8h.", hours: closed });
    await receive(w, { id: "y1", at: ago(1) });
    await receive(w, { id: "y2" });
    expect(sentMessages()).toHaveLength(1);
    expect(sentMessages()[0]).toMatchObject({ to: JOANA, text: { body: "Voltamos às 8h." }, biz_opaque_callback_data: expect.any(String) });
    const chat = await only(w);
    expect(chat).toMatchObject({ unread: 2, lastFrom: "cliente", waitingSince: expect.any(String) });
    expect((await messagesOf(chat)).find((m) => m.auto)).toMatchObject({ auto: "fechado", state: "enviada", text: "Voltamos às 8h." });
  });

  it("o menu leva a conversa a quem cuida do setor escolhido", async () => {
    const w = await chatWorld();
    await update(COLLECTIONS.partnerOfficeClients, w.oficina, { owners: { pessoal: w.ana.id } } as never);
    await settings(w, { menuOn: true, menuText: "Com quem quer falar?", menuDepartments: ["fiscal", "pessoal"] });
    await receive(w, { id: "z1", at: ago(1) });
    expect(sentMessages()[0]).toMatchObject({ type: "interactive", interactive: { type: "list", body: { text: "Com quem quer falar?" }, action: { sections: [{ rows: [{ id: "setor:fiscal", title: "Fiscal" }, { id: "setor:pessoal" }] }] } } });
    // Donos diferentes em cada empresa: ninguém até a escolha.
    expect((await only(w)).assigneeId).toBeUndefined();
    await receive(w, { id: "z2", raw: { type: "interactive", interactive: { type: "list_reply", list_reply: { id: "setor:pessoal", title: "Pessoal" } } } });
    expect(await only(w)).toMatchObject({ department: "pessoal", assigneeId: w.ana.id });
    expect(sentMessages()).toHaveLength(1);
  });

  it("aviso preso no caminho não ganha resposta de robô, e a que não sai diz por quê", async () => {
    const w = await chatWorld();
    await settings(w, { closedOn: true, hours: closed });
    await receive(w, { id: "w1", at: ago(30) });
    expect(sentMessages()).toEqual([]);
    metaSays("/messages", refusal(131042));
    await receive(w, { id: "w2" });
    expect((await messagesOf(await only(w))).find((m) => m.auto)).toMatchObject({ state: "falhou", errorCode: 131042 });
  });
});

describe("arquivos recebidos", () => {
  const photo = (w: ChatWorld, id: string, media = "m1") => receive(w, { id, raw: { type: "image", image: { id: media, mime_type: "image/jpeg", caption: "nota" } } });
  const drive = (w: World) => getById<OfficeDrive>(COLLECTIONS.partnerDrives, w.id);

  it("ocupa o espaço do DriveInter, fora das pastas", async () => {
    const w = await chatWorld();
    await photo(w, "aa1");
    const [m] = await messagesOf(await only(w));
    expect(m).toMatchObject({ kind: "imagem", text: "nota", file: { state: "pronto", size: 2048, mime: "image/jpeg", name: expect.stringMatching(/^imagem-.*\.jpg$/) } });
    expect(m.file!.mediaId).toBeUndefined();
    expect(await fileOf(m.file!.id!)).toMatchObject({ status: "conversa", officeId: w.id, uploadedByName: "Joana" });
    expect(await drive(w)).toMatchObject({ usedBytes: 2048 });
    expect(meta.calls[0].token).toBe("chave-do-escritorio");
  });

  it("sem espaço, a mensagem entra e o arquivo espera; com espaço, chega", async () => {
    const w = await chatWorld();
    await create<OfficeDrive>(COLLECTIONS.partnerDrives, { officeId: w.id, usedBytes: 5 * 1024 ** 4, files: 0, folders: [] } as never, w.id);
    await photo(w, "bb1");
    const chat = await only(w);
    expect((await messagesOf(chat))[0].file).toMatchObject({ state: "chegando", tries: 1, mediaId: "m1", error: expect.stringContaining("espaço") });
    await update(COLLECTIONS.partnerDrives, w.id, { usedBytes: 0 } as never);
    expect(await sweepFiles(new Date(), Date.now() + 60_000)).toMatchObject({ pronto: 0, left: 0 });
    expect(await sweepFiles(minutes(5, new Date()), Date.now() + 60_000)).toMatchObject({ pronto: 1 });
    expect((await messagesOf(chat))[0].file).toMatchObject({ state: "pronto" });
  });

  it("depois de sete dias a Meta apaga: para de tentar e diz por quê", async () => {
    const w = await chatWorld();
    metaSays("m1", refusal(100, "Unsupported get request"));
    await photo(w, "cc1");
    const chat = await only(w);
    // Enquanto é a Meta que não entrega, não há o que o escritório fazer: a tela só diz que está chegando.
    expect((await messagesOf(chat))[0].file).toMatchObject({ state: "chegando", tries: 1 });
    expect((await messagesOf(chat))[0].file!.error).toBeUndefined();
    await sweepFiles(minutes(7 * 1440, new Date()), Date.now() + 60_000);
    const [m] = await messagesOf(chat);
    expect(m.file).toMatchObject({ state: "falhou", error: expect.stringContaining("só guarda arquivos por sete dias") });
    expect(m.file!.mediaId).toBeUndefined();
  });

  it("conversa excluída enquanto o arquivo vinha não deixa o arquivo para trás", async () => {
    const w = await chatWorld();
    metaSays("m1", "sem resposta", true);
    await photo(w, "dd1");
    const chat = await only(w);
    const [m] = await messagesOf(chat);
    metaSays("m1", () => {
      void col(COLLECTIONS.partnerChatMessages).doc(m.id).delete();
      return { json: { url: "https://lookaside.fbsbx.com/x", mime_type: "image/jpeg", file_size: 2048 } };
    });
    expect(await sweepFiles(minutes(5, new Date()), Date.now() + 60_000)).toMatchObject({ ignorado: 1 });
    const left = await list<DriveFile>(COLLECTIONS.partnerFiles, { where: [["officeId", "==", w.id]] });
    expect(left).toEqual([]);
    expect(await drive(w)).toMatchObject({ usedBytes: 0 });
  });
});

describe("avisos sobre a conta", () => {
  const account = (w: ChatWorld, value: Record<string, unknown>) => notify(w.wabaId, [{ field: "account_update", value }]);
  const notices = (w: World) => list<PartnerNotice>(COLLECTIONS.partnerNotices, { where: [["officeId", "==", w.id]] });

  it("o número caiu: diz por quê, avisa o responsável uma vez e volta quando a Meta diz", async () => {
    const w = await chatWorld();
    await account(w, { event: "PARTNER_REMOVED", waba_info: { waba_id: w.wabaId, partner_app_id: "outro" } });
    expect((await channelNow(w)).status).toBe("ativo");
    const removed = { event: "PARTNER_REMOVED", waba_info: { waba_id: w.wabaId, partner_app_id: "9001" }, disconnection_info: { reason: "PRIMARY_INACTIVITY" } };
    await account(w, removed);
    await account(w, removed);
    expect(await channelNow(w)).toMatchObject({ status: "caiu", statusReason: "O WhatsApp Business do celular ficou muitos dias sem ser aberto." });
    expect((await notices(w)).map((n) => [n.partnerUserId, n.kind])).toEqual([[w.ana.id, "whatsapp_caiu"]]);
    // O que chega enquanto a gente acha que caiu é sinal de que voltou. A Meta só é consultada de dez em dez minutos.
    await receive(w, { id: "ee1" });
    expect(await channelNow(w)).toMatchObject({ status: "caiu" });
    await update(COLLECTIONS.partnerChatChannels, w.channel.id, { statusAt: new Date(Date.now() - 11 * 60_000).toISOString() } as never);
    await receive(w, { id: "ee2" });
    expect(await channelNow(w)).toMatchObject({ status: "ativo", health: { sends: "sim" } });
    expect((await channelNow(w)).statusReason).toBeUndefined();
  });

  it("modelo aprovado, recusado e o que foi criado lá na Meta", async () => {
    const w = await chatWorld();
    const mine = await makeTemplate(w, { status: "analise" });
    const metaId = mine.id.split("__")[1];
    const templates = () => list<ChatTemplate>(COLLECTIONS.partnerChatTemplates, { where: [["officeId", "==", w.id]] });
    const tell = (value: Record<string, unknown>) => notify(w.wabaId, [{ field: "message_template_status_update", value }]);
    await tell({ event: "REJECTED", message_template_id: metaId, message_template_name: mine.name, reason: "INVALID_FORMAT" });
    expect((await templates())[0]).toMatchObject({ status: "recusado", reason: "INVALID_FORMAT", title: "Documento" });
    await tell({ event: "APPROVED", message_template_id: metaId, reason: "NONE" });
    expect((await templates())[0].status).toBe("aprovado");
    expect((await templates())[0].reason).toBeUndefined();
    metaSays("/message_templates", { json: { data: [{ id: "novo", name: "feliz_natal_20261201101010", language: "pt_BR", status: "APPROVED", category: "MARKETING", components: [{ type: "BODY", text: "Olá, {{1}}! Boas festas." }] }] } });
    await tell({ event: "APPROVED", message_template_id: "novo", reason: "NONE" });
    expect((await templates()).find((t) => t.id.endsWith("__novo"))).toMatchObject({ title: "Feliz natal", category: "divulgacao", fields: [{ key: "livre", label: "Campo 1" }] });
  });
});
