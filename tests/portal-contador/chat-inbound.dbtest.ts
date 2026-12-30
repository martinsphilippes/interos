/**
 * ConnectInter no banco (seção 8.9): o que chega do WhatsApp, pela rota de verdade. Aviso repetido, fora de ordem ou ao
 * mesmo tempo dá no mesmo; o contato é um só pelo telefone e pelo código; o que não é para guardar não é guardado.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => Promise<unknown>) => void background.push(run()) }));

import { NextRequest } from "next/server";
import { GET } from "@/app/api/webhooks/connectinter/route";
import { col, create, getById, list, update } from "@/server/db";
import { docdb } from "@/server/docdb";
import { COLLECTIONS } from "@/domain/types";
import { clientsOf, inView, type Chat, type ChatMessage } from "@/domain/partners/office-chat";
import type { ChatBatch, ChatBatchItem } from "@/domain/partners/office-chat-batch";
import type { ChatTemplate } from "@/domain/partners/office-chat-templates";
import type { DriveFile, OfficeDrive } from "@/domain/partners/office-drive";
import type { PartnerNotice } from "@/domain/partners/types";
import { reviewBatch } from "@/server/partners/chat/batches";
import { storeNotice, sweepNotices, type InboxNotice } from "@/server/partners/chat/inbox";
import { sweepFiles } from "@/server/partners/chat/media";
import { changeChat } from "@/server/partners/chat/organize";
import { sendMessage } from "@/server/partners/chat/send";
import { applyState } from "@/server/partners/chat/states";
import { officeBook } from "@/server/partners/chat/store";
import { driveFile, fileOf, minutes, removeWorlds, restoreOutside, type World } from "./client-app-world";
import { JOANA, OFFICE_PHONE, ana, background, bruno, change, channelNow, chatWith, chatWorld, chatsOf, echoed, fakeMeta, inbound, linkNumber, makeChat, makeTemplate, messagesOf, meta, metaSays, notify, receive, refusal, seconds, sentMessages, settings, status, usageOf, wamid, type ChatWorld } from "./chat-world";

beforeEach(fakeMeta);
afterEach(restoreOutside);
afterAll(removeWorlds);

const ago = (n: number) => minutes(-n, new Date());
/** As rodadas da rotina daqui a tantos minutos. */
const sweepIn = async (...after: number[]) => {
  for (const n of after) await sweepNotices(minutes(n, new Date()), Date.now() + 60_000);
};
/** Aparece em Para responder. */
const toAnswer = (c: Chat) => inView(c, "responder", "");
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

  it("o aviso que derruba a função no meio também é largado depois de dez vezes", async () => {
    const w = await chatWorld();
    const raw = JSON.stringify({ entryId: w.wabaId, ...inbound(w, { id: "c3" }) });
    await create<InboxNotice>(COLLECTIONS.partnerChatInbox, { raw, receivedAt: ago(90).toISOString(), leaseUntil: ago(1).toISOString(), tries: 10 } as never, "c3");
    expect(await sweepNotices(new Date(), Date.now() + 60_000)).toEqual({ done: 0, waiting: 0, dropped: 0 });
    expect(await inbox()).toMatchObject([{ tries: 10, failedAt: expect.any(String) }]);
    await sweepNotices(minutes(7 * 1440 + 1, new Date()), Date.now() + 60_000);
    expect(await inbox()).toEqual([]);
  });

  it("o número mudou de escritório com o aviso ainda na fila: a mensagem não vai para o outro", async () => {
    const [w, other] = [await chatWorld(), await chatWorld()];
    const later = minutes(-10, new Date());
    await storeNotice({ entry: [{ id: w.wabaId, changes: [inbound(w, { id: "c4", text: "segredo" })] }] }, later);
    await update(COLLECTIONS.partnerChatChannels, w.channel.id, { status: "desligado" } as never);
    await linkNumber(other, { numberId: w.numberId, wabaId: w.wabaId });
    await sweepIn(0);
    expect([await chatsOf(w), await chatsOf(other), await inbox()]).toEqual([[], [], []]);
    // Chegou sem o número estar em escritório nenhum: também não é de quem o ligou depois.
    await storeNotice({ entry: [{ id: "1", changes: [{ field: "messages", value: { ...inbound(w, { id: "c5" }).value, metadata: { phone_number_id: "7" } } }] }] }, later);
    await linkNumber(other, { numberId: "7", wabaId: "1" });
    await sweepIn(0);
    expect([await chatsOf(other), await inbox()]).toEqual([[], []]);
  });
});

describe("mensagem do cliente", () => {
  it("abre a conversa com quem cuida do cliente, e o repetido não duplica", async () => {
    const w = await chatWorld();
    // O WhatsApp entrega o celular sem o nono dígito, e o cadastro tem com. O aviso repetido é igual, até na hora.
    const said = { id: "d1", text: "Cadê minha guia?", at: ago(1) };
    await receive(w, said);
    await receive(w, said);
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

  it("o fixo de um e o celular parecido de outro são duas pessoas", async () => {
    const w = await chatWorld();
    await receive(w, { id: "g3", from: "551134567890", name: "Padaria", text: "Preciso do holerite do João" });
    await receive(w, { id: "g4", from: "5511934567890", name: "Outra pessoa", text: "Vocês abrem empresa?" });
    expect((await chatsOf(w)).map((c) => [c.phone, c.profileName, c.unread])).toEqual([["551134567890", "Padaria", 1], ["5511934567890", "Outra pessoa", 1]]);
  });

  it("a que veio indisponível ganha o conteúdo quando ele chega, sem contar duas vezes", async () => {
    const w = await chatWorld();
    const from = "558897001133";
    await receive(w, { id: "g5", from, at: ago(3), raw: { type: "unsupported", errors: [{ code: 131060, title: "This message is currently unavailable." }] } });
    await receive(w, { id: "g5", from, at: ago(3), text: "Quero abrir uma empresa" });
    const chat = await only(w);
    expect(await texts(chat)).toEqual(["Quero abrir uma empresa"]);
    expect(chat).toMatchObject({ lastText: "Quero abrir uma empresa", unread: 1 });
    expect(await usageOf(w)).toMatchObject({ received: 1 });
  });

  it("texto muito grande entra inteiro", async () => {
    const w = await chatWorld();
    const text = Array.from({ length: 10_000 }, (_, i) => `p${(i * 7919) % 99991}`).join(" ").slice(0, 65_000);
    await receive(w, { id: "g6", text });
    expect((await texts(await only(w)))[0]).toHaveLength(65_000);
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

  it("o que chega atrasado não desfaz a resposta que veio depois", async () => {
    const w = await chatWorld();
    await receive(w, { id: "j3", at: ago(5) });
    await echoed(w, { id: "j4", text: "Pode sim", at: ago(1) });
    await echoed(w, { id: "j5", text: "Bom dia", at: ago(6) });
    const chat = await only(w);
    expect([toAnswer(chat), chat.lastText]).toEqual([false, "Pode sim"]);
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

  it("a reação antiga que chega de novo não volta por cima da nova", async () => {
    const w = await chatWorld();
    await receive(w, { id: "m1", at: ago(5) });
    const react = (id: string, emoji: string | undefined, at: Date) => receive(w, { id, at, raw: { type: "reaction", reaction: { message_id: wamid("m1"), emoji } } });
    const now = async () => (await messagesOf(await only(w)))[0].reactions?.cliente;
    await react("m2", "👍", ago(2));
    await react("m3", "🙏", ago(3));
    expect(await now()).toBe("👍");
    await react("m4", undefined, ago(1));
    await react("m2", "👍", ago(2));
    expect(await now()).toBeUndefined();
  });

  it("apagada antes de a mensagem sair da fila: ela já entra apagada", async () => {
    const w = await chatWorld();
    await storeNotice({ entry: [{ id: w.wabaId, changes: [inbound(w, { id: "m5", text: "a senha do banco é 1234" })] }] });
    await about(w, "m6", { type: "revoke", revoke: { original_message_id: wamid("m5") } });
    // A função que tratava a mensagem morreu: ela fica com a rotina, e o pedido de apagar espera por ela.
    await sweepIn(2, 6, 12);
    const chat = await only(w);
    expect((await messagesOf(chat))[0]).toMatchObject({ text: "", deletedBy: "cliente" });
    expect(chat.lastText).toBe("Mensagem apagada");
    expect(await inbox()).toEqual([]);
  });

  it("chegou antes da mensagem: espera um quarto de hora e depois desiste", async () => {
    const w = await chatWorld();
    await about(w, "n1", { type: "reaction", reaction: { message_id: wamid("n2"), emoji: "🙏" } });
    expect((await inbox()).map((n) => n.tries)).toEqual([1]);
    await receive(w, { id: "n2" });
    expect(await sweepNotices(minutes(2, new Date()), Date.now() + 60_000)).toMatchObject({ done: 1 });
    expect((await messagesOf(await only(w)))[0].reactions).toEqual({ cliente: "🙏" });
    await about(w, "n3", { type: "reaction", reaction: { message_id: wamid("nunca"), emoji: "🙏" } });
    await sweepIn(2, 5, 10);
    expect((await inbox()).map((n) => n.tries)).toEqual([4]);
    expect(await sweepNotices(minutes(20, new Date()), Date.now() + 60_000)).toMatchObject({ done: 1 });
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

  it("a confirmação que chega depois de encerrar não reabre a conversa", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w, { phone: JOANA, assigneeId: w.bruno.id });
    metaSays("/messages", "sem resposta", true);
    const sent = await sendMessage(w.id, { chatId: chat.id, requestId: "clique-o2", text: "Segue a guia" }, bruno(w), ago(1));
    expect(sent.state).toBe("incerta");
    await receive(w, { id: "o3", text: "Recebi, obrigada" });
    await changeChat(w.id, chat.id, { kind: "encerrar" }, bruno(w));
    await status(w, wamid("o2"), "delivered", { biz_opaque_callback_data: sent.id });
    expect(await now(sent.id)).toMatchObject({ state: "entregue" });
    expect((await only(w)).status).toBe("encerrada");
  });

  it("o código posto por outro sistema não segura as situações do mesmo aviso", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w, { phone: JOANA });
    const sent = await sendMessage(w.id, { chatId: chat.id, requestId: "clique-o4", text: "Oi" }, bruno(w));
    const said = (id: string, ref: string) => ({ id, status: "delivered", timestamp: seconds(new Date()), recipient_id: JOANA, biz_opaque_callback_data: ref });
    await notify(w.wabaId, [change(w, "messages", { statuses: [said(wamid("o5"), "crm/campanha/77"), said(sent.wamid!, sent.id)] })]);
    expect((await now(sent.id)).state).toBe("entregue");
    expect(await inbox()).toEqual([]);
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
    expect(await texts(chat)).toEqual(["Bom dia", "Trocou de número: agora é (88) 97766-5544. O cadastro do cliente ainda tem o antigo."]);
    await receive(w, { id: "r3", from: "558877665544", text: "Oi do novo" });
    expect(await only(w)).toMatchObject({ unread: 2 });
  });

  const system = (w: ChatWorld, id: string, data: Record<string, unknown>, from?: string) => notify(w.wabaId, [change(w, "messages", { messages: [{ ...(from ? { from } : {}), id: wamid(id), timestamp: seconds(new Date()), type: "system", system: data }] })]);
  const moved = (w: ChatWorld, id: string) => system(w, id, { type: "user_changed_number", wa_id: "558897776655" }, JOANA);
  const guides = (w: ChatWorld) => reviewBatch(w.id, { channelId: w.channel.id, kind: "documentos", from: { folder: "fiscal", competence: "2026-11" } }, bruno(w));

  it("quem trocou de número continua com os clientes, e a guia seguinte vai para o novo", async () => {
    const w = await chatWorld();
    await receive(w, { id: "r4", at: ago(5) });
    const clients = async () => clientsOf(await only(w), (await officeBook(w.id)).book).sort();
    expect(await clients()).toEqual([w.oficina, w.padaria].sort());
    await moved(w, "r5");
    expect(await clients()).toEqual([w.oficina, w.padaria].sort());
    await driveFile(w, { name: "DAS.pdf" });
    const [row] = (await guides(w)).rows;
    expect([row.clientName, row.contacts[0].phone]).toEqual(["Padaria Central", "558897776655"]);
  });

  it("o contato que alguém já escolheu para receber continua sendo o escolhido", async () => {
    const w = await chatWorld();
    await receive(w, { id: "r6", at: ago(5) });
    await makeChat(w, { phone: "5588988110066", profileName: "Sócio", linked: [w.padaria], receives: [w.padaria] });
    await moved(w, "r7");
    expect((await chatWith(w, "558897776655")).receives).toEqual([w.oficina]);
    await driveFile(w, { name: "DAS.pdf" });
    expect((await guides(w)).rows[0].contacts[0].phone).toBe("5588988110066");
  });

  it("a Meta só disse que o código mudou: a resposta vai pelo código, e não para o telefone antigo", async () => {
    const w = await chatWorld();
    await receive(w, { id: "r8", userId: "BR.111", at: ago(5) });
    await system(w, "r9", { type: "user_changed_user_id", previous_user_id: "BR.111", user_id: "BR.222" });
    await receive(w, { id: "r10", from: "", userId: "BR.222", text: "Mudei de número" });
    const chat = await only(w);
    expect([chat.phone, chat.userId]).toEqual([undefined, "BR.222"]);
    expect(await texts(chat)).toContain("Trocou de número, e o WhatsApp não informou o novo. O cadastro do cliente ainda tem o antigo.");
    await sendMessage(w.id, { chatId: chat.id, requestId: "clique-r11", text: "Certo" }, ana(w));
    expect(sentMessages().at(-1)).toMatchObject({ recipient: "BR.222" });
    expect(sentMessages().at(-1)).not.toHaveProperty("to");
  });

  it("conhecida só pelo código, e agora com telefone: é a mesma conversa", async () => {
    const w = await chatWorld();
    await receive(w, { id: "r12", from: "", userId: "BR.333", text: "Oi", at: ago(5) });
    await system(w, "r13", { type: "user_changed_number", wa_id: "558897776655", user_id: "BR.444", previous_user_id: "BR.333" }, "558896665544");
    await receive(w, { id: "r14", from: "558897776655", userId: "BR.444", text: "Mudei" });
    expect(await only(w)).toMatchObject({ phone: "558897776655", userId: "BR.444", unread: 2 });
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

  it("a foto que chega depois da linha dela muda também a lista", async () => {
    const w = await chatWorld();
    await history(w, 100, [thread(JOANA, [["v3", "cliente", 300, { type: "media_placeholder" }]])]);
    expect((await only(w)).lastText).toBe("Foto, áudio ou arquivo que ficou só no celular.");
    await notify(w.wabaId, [change(w, "history", { messages: [{ id: wamid("v3"), from: JOANA, timestamp: seconds(ago(300)), type: "image", image: { id: "m801", mime_type: "image/jpeg", caption: "Comprovante" } }] })]);
    expect((await only(w)).lastText).toBe("Foto: Comprovante");
  });

  it("os pedaços vêm fora de ordem, e quem já foi respondido não aparece esperando", async () => {
    const w = await chatWorld();
    await history(w, 50, [thread(JOANA, [["w5", "cliente", 600]])]);
    expect(toAnswer(await only(w))).toBe(true);
    await history(w, 100, [thread(JOANA, [["w6", "escritorio", 480]])]);
    expect(toAnswer(await only(w))).toBe(false);
  });

  it("várias no mesmo segundo ficam na ordem em que vieram, da mais nova para a mais antiga ou ao contrário", async () => {
    const w = await chatWorld();
    const names = ["um", "dois", "três", "quatro", "cinco", "seis"];
    const rows = (prefix: string, order: string[]) => order.map((n): [string, "cliente", number, Record<string, unknown>] => [`${prefix}${n}`, "cliente", 300, { type: "text", text: { body: n } }]);
    await history(w, 50, [thread(JOANA, rows("a", names))]);
    expect(await texts(await only(w))).toEqual(names);
    const [older, newer]: [string, "cliente", number][] = [["z9", "cliente", 900], ["z8", "cliente", 200]];
    await history(w, 100, [thread("558877001199", [newer, ...rows("b", [...names].reverse()), older])]);
    expect(await texts(await chatWith(w, "558877001199"))).toEqual(["z9", ...names, "z8"]);
  });

  it("uma conversa que não entra não segura as outras", async () => {
    const w = await chatWorld();
    const busy = vi.spyOn(docdb, "runTransaction").mockRejectedValueOnce(new Error("o banco recusou"));
    await history(w, 100, [thread("558877002211", [["z1", "cliente", 300]]), thread(JOANA, [["z2", "cliente", 300]])]);
    busy.mockRestore();
    expect((await chatsOf(w)).map((c) => c.phone)).toEqual([JOANA]);
    expect((await channelNow(w)).historySync).toBe("pronta");
    expect(await inbox()).toMatchObject([{ error: expect.stringContaining("o banco recusou") }]);
    await sweepIn(2);
    expect(await chatsOf(w)).toHaveLength(2);
    expect(await inbox()).toEqual([]);
  });

  describe("o número caiu e voltou", () => {
    /** Ligado há dias: o que é de hoje chegou enquanto ele estava fora. */
    const linkedLongAgo = async () => {
      const w = await chatWorld();
      await update(COLLECTIONS.partnerChatChannels, w.channel.id, { since: ago(20_000).toISOString() } as never);
      return w;
    };

    it("quem escreveu nesse tempo entra em Para responder, e a equipe vê", async () => {
      const w = await linkedLongAgo();
      const old = { status: "encerrada", waitingSince: undefined, unread: 0, lastInboundAt: ago(9000).toISOString(), lastReplyAt: ago(8900).toISOString(), lastAt: ago(8900).toISOString(), lastFrom: "escritorio" } as const;
      const chat = await makeChat(w, { phone: "558897004455", ...old });
      await history(w, 100, [thread("558897004455", [["y5", "cliente", 3000]]), thread("558897004466", [["y6", "cliente", 120]])]);
      const [known, fresh] = [await chatWith(w, "558897004455"), await chatWith(w, "558897004466")];
      expect([toAnswer(known), known.lastText, toAnswer(fresh), fresh.oldHidden]).toEqual([true, "y5", true, undefined]);
      expect((await messagesOf(chat))[0].history).toBeUndefined();
    });

    it("quem esperava e foi respondido pelo celular sai de lá", async () => {
      const w = await linkedLongAgo();
      await makeChat(w, { phone: JOANA, waitingSince: ago(600).toISOString(), lastInboundAt: ago(600).toISOString(), lastAt: ago(600).toISOString() });
      await history(w, 100, [thread(JOANA, [["y7", "escritorio", 120]])]);
      const chat = await only(w);
      expect([toAnswer(chat), chat.unread, chat.lastText]).toEqual([false, undefined, "y7"]);
    });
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

  it("sai mesmo quando outra parte do aviso não se resolve", async () => {
    const w = await chatWorld();
    await settings(w, { menuOn: true });
    const said = inbound(w, { id: "z3" });
    Object.assign(said.value, { statuses: [{ id: wamid("z4"), status: "delivered", timestamp: seconds(new Date()), recipient_id: JOANA, biz_opaque_callback_data: "a/b" }] });
    await notify(w.wabaId, [said]);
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

  it("o que não cabe não é baixado à toa a cada volta", async () => {
    const w = await chatWorld();
    await create<OfficeDrive>(COLLECTIONS.partnerDrives, { officeId: w.id, usedBytes: 5 * 1024 ** 4, files: 0, folders: [] } as never, w.id);
    let downloads = 0;
    const real = fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url.startsWith("https://lookaside")) downloads++;
      return real(url, init);
    });
    await photo(w, "bb2");
    for (const hours of [1, 2, 3]) await sweepFiles(minutes(hours * 61, new Date()), Date.now() + 60_000);
    expect(downloads).toBe(0);
    expect((await messagesOf(await only(w)))[0].file).toMatchObject({ state: "chegando", tries: 4 });
    await update(COLLECTIONS.partnerDrives, w.id, { usedBytes: 0 } as never);
    await sweepFiles(minutes(10 * 61, new Date()), Date.now() + 60_000);
    expect([downloads, (await messagesOf(await only(w)))[0].file!.state]).toEqual([1, "pronto"]);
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
