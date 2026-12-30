/**
 * ConnectInter (seção 8.9) no banco: responder ao cliente. Texto, arquivo do computador e do DriveInter, áudio, modelo,
 * citação e recado; o clique repetido, a recusa da Meta e a resposta que não veio.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => Promise<unknown>) => void background.push(run()) }));
import { create, getById, update } from "@/server/db";
import { COLLECTIONS } from "@/domain/types";
import type { Chat, ChatMessage } from "@/domain/partners/office-chat";
import type { OfficeDrive } from "@/domain/partners/office-drive";
import { putPart, startChatUpload } from "@/server/partners/drive";
import { openChat, sendMessage, writeNote, type SendInput } from "@/server/partners/chat/send";
import { fileOf, removeWorlds, restoreOutside } from "./client-app-world";
import { JOANA, ana, background, bruno, channelNow, chatWorld, chatsOf, fakeMeta, hashOf, makeChat, makeTemplate, messagesOf, meta, metaSays, receive, refusal, sentMessages, settings, status, stored, usageOf, type ChatWorld } from "./chat-world";

beforeEach(fakeMeta);
afterEach(restoreOutside);
afterAll(removeWorlds);

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const chatNow = async (chat: Chat) => (await getById<Chat>(COLLECTIONS.partnerChats, chat.id))!;
let clicks = 0;
const say = (w: ChatWorld, chat: Chat, input: Partial<SendInput>, who = bruno(w)) => sendMessage(w.id, { chatId: chat.id, requestId: `clique${++clicks}`, ...input }, who);

/** Anexo que acabou de subir do computador. */
async function upload(w: ChatWorld, name = "guia.pdf", who = w.bruno) {
  const bytes = new Uint8Array(3000).map((_, i) => (i * 7) % 253);
  const { id, chunkCount } = await startChatUpload(w.id, { name, size: bytes.byteLength, sha256: hashOf(bytes) }, who);
  expect(chunkCount).toBe(1);
  await putPart(w.id, id, 0, bytes, who);
  return id;
}

describe("texto", () => {
  it("responde, assina, passa a cuidar e tira de quem espera", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w);
    const before = (await channelNow(w)).pulse;
    const m = await say(w, chat, { text: "  Vence dia 20.  " });
    expect(m).toMatchObject({ from: "escritorio", kind: "texto", text: "Vence dia 20.", state: "enviada", byId: w.bruno.id, byName: "Bruno", wamid: expect.stringContaining("wamid.saiu") });
    // A assinatura é do que o cliente lê; a tela já diz quem escreveu.
    expect(sentMessages()).toEqual([expect.objectContaining({ to: chat.phone, type: "text", text: { body: "*Bruno:*\nVence dia 20." }, biz_opaque_callback_data: m.id })]);
    expect(await chatNow(chat)).toMatchObject({ status: "aberta", assigneeId: w.bruno.id, unread: 0, lastText: "Vence dia 20.", lastFrom: "escritorio", lastReplyAt: m.at });
    expect((await chatNow(chat)).waitingSince).toBeUndefined();
    expect(await usageOf(w)).toMatchObject({ sent: 1, waits: expect.any(Object) });
    expect((await channelNow(w)).pulse).not.toBe(before);
  });

  it("responder a conversa de outra pessoa não a toma dela", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w, { assigneeId: w.ana.id });
    await say(w, chat, { text: "Oi" });
    expect((await chatNow(chat)).assigneeId).toBe(w.ana.id);
  });

  it("o escritório escolhe não assinar", async () => {
    const w = await chatWorld();
    await settings(w, { sign: false });
    await say(w, await makeChat(w), { text: "Oi" });
    expect(sentMessages()[0].text).toEqual({ body: "Oi" });
  });

  it("o mesmo clique várias vezes manda uma mensagem só", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w);
    const sent = await Promise.all([1, 2, 3].map(() => say(w, chat, { text: "Uma vez", requestId: "igual" })));
    expect(new Set(sent.map((m) => m.id)).size).toBe(1);
    await say(w, chat, { text: "Uma vez", requestId: "igual" });
    expect(sentMessages()).toHaveLength(1);
    expect(await messagesOf(chat)).toHaveLength(1);
  });

  it("vazio, longo demais e número desligado não saem", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w);
    await expect(say(w, chat, { text: "  " })).rejects.toThrow("Escreva a mensagem.");
    await expect(say(w, chat, { text: "a".repeat(4096) })).rejects.toThrow("Divida em duas.");
    await update(COLLECTIONS.partnerChatChannels, w.channel.id, { status: "caiu" } as never);
    await expect(say(w, chat, { text: "Oi" })).rejects.toThrow("não está ligado");
    expect(sentMessages()).toEqual([]);
    expect(await messagesOf(chat)).toEqual([]);
  });

  it("a conversa reservada e a de outro escritório não existem para quem não pode", async () => {
    const [w, other] = [await chatWorld(), await chatWorld()];
    const chat = await makeChat(w, { reserved: true });
    await expect(say(w, chat, { text: "Oi" })).rejects.toThrow("Conversa não encontrada");
    await expect(sendMessage(other.id, { chatId: chat.id, requestId: "x", text: "Oi" }, ana(other))).rejects.toThrow("Conversa não encontrada");
    expect(await say(w, chat, { text: "Oi" }, ana(w))).toMatchObject({ state: "enviada" });
  });

  it("responde a quem só tem o código, e cita a mensagem certa", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w, { phone: undefined, userId: "BR.77" });
    await create<ChatMessage>(COLLECTIONS.partnerChatMessages, { officeId: w.id, channelId: w.channel.id, chatId: chat.id, at: ago(10), from: "cliente", kind: "texto", text: "Qual o valor?", wamid: "wamid.citada" } as never, `${chat.id}_q`);
    await say(w, chat, { text: "R$ 150", quoteId: `${chat.id}_q` });
    expect(sentMessages()[0]).toMatchObject({ recipient: "BR.77", context: { message_id: "wamid.citada" } });
    const stranger = await makeChat(w);
    await expect(say(w, stranger, { text: "Oi", quoteId: `${chat.id}_q` })).rejects.toThrow("Mande sem a citação");
  });
});

describe("quando não vai", () => {
  it("a recusa mostra o motivo, o cliente continua esperando e mandar de novo troca a mensagem", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w);
    metaSays("/messages", refusal(131026), true);
    const failed = await say(w, chat, { text: "Oi" });
    expect(failed).toMatchObject({ state: "falhou", errorCode: 131026, error: expect.any(String) });
    expect((await chatNow(chat)).waitingSince).toBe(chat.waitingSince);
    expect(await usageOf(w)).toBeUndefined();
    const again = await say(w, chat, { again: failed.id });
    expect(again).toMatchObject({ state: "enviada", text: "Oi" });
    expect((await messagesOf(chat)).map((m) => m.id)).toEqual([again.id]);
    await expect(say(w, chat, { again: again.id })).rejects.toThrow("não pode ser mandada de novo");
  });

  it("a recusa do que ninguém esperava não põe o cliente em Para responder", async () => {
    const w = await chatWorld();
    const day = 24 * 60;
    const chat = await makeChat(w, { waitingSince: undefined, unread: 0, lastInboundAt: ago(3 * day), lastReplyAt: ago(3 * day - 10), lastAt: ago(3 * day - 10), lastFrom: "escritorio", assigneeId: w.bruno.id });
    const model = await makeTemplate(w, { header: undefined, body: "Olá, {{1}}. Podemos continuar?", fields: [{ key: "cliente", label: "Cliente" }] });
    const sent = await say(w, chat, { templateId: model.id, values: ["Joana"] });
    await status(w, sent.wamid!, "failed", { errors: [{ code: 131042, title: "x" }], biz_opaque_callback_data: sent.id });
    expect((await messagesOf(chat))[0].state).toBe("falhou");
    expect((await chatNow(chat)).waitingSince).toBeUndefined();
  });

  it("a que volta recusada e vai de novo conta uma resposta só", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w);
    const one = await say(w, chat, { text: "Oi" });
    await status(w, one.wamid!, "failed", { errors: [{ code: 131026, title: "x" }], biz_opaque_callback_data: one.id });
    expect((await chatNow(chat)).waitingSince).toBe(chat.waitingSince);
    await say(w, chat, { again: one.id });
    const { sent, waits = {} } = await usageOf(w);
    expect([sent, Object.values(waits).reduce((a, b) => a + b, 0)]).toEqual([1, 1]);
  });

  it("a que demora a sair não devolve à fila quem foi respondido no meio", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w, { assigneeId: w.bruno.id });
    let answer: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => (answer = resolve));
    const real = fetch;
    let first = true;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (first && url.endsWith("/messages")) {
        first = false;
        await slow;
      }
      return real(url, init);
    });
    const one = sendMessage(w.id, { chatId: chat.id, requestId: "demorada", text: "Segue a guia" }, bruno(w), new Date(Date.now() - 60_000));
    await vi.waitFor(() => expect(first).toBe(false));
    await receive(w, { id: "meio", from: chat.phone, text: "Consegue me mandar?", at: new Date(Date.now() - 40_000) });
    await say(w, chat, { text: "Já está indo" });
    expect((await chatNow(chat)).waitingSince).toBeUndefined();
    answer();
    expect((await one).state).toBe("enviada");
    expect((await chatNow(chat)).waitingSince).toBeUndefined();
  });

  it("sem resposta da Meta fica sem confirmação, e o aviso que chega depois resolve", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w);
    metaSays("/messages", "sem resposta", true);
    const lost = await say(w, chat, { text: "Oi" });
    expect(lost).toMatchObject({ state: "incerta" });
    expect(lost.wamid).toBeUndefined();
    expect((await chatNow(chat)).waitingSince).toBe(chat.waitingSince);
    await status(w, "wamid.que.ninguem.viu", "delivered", { biz_opaque_callback_data: lost.id });
    expect((await messagesOf(chat))[0]).toMatchObject({ state: "entregue", wamid: "wamid.que.ninguem.viu" });
    expect((await chatNow(chat)).waitingSince).toBeUndefined();
  });

  it("mandar de novo a sem confirmação deixa as duas: a primeira pode ter chegado", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w);
    metaSays("/messages", "sem resposta", true);
    const lost = await say(w, chat, { text: "Oi" });
    await say(w, chat, { again: lost.id });
    expect((await messagesOf(chat)).map((m) => m.state).sort()).toEqual(["enviada", "incerta"]);
  });
});

describe("depois de 24 horas", () => {
  const late = (w: ChatWorld) => makeChat(w, { lastInboundAt: ago(25 * 60), waitingSince: ago(25 * 60) });

  it("só com modelo, e o texto guardado é o que o cliente lê", async () => {
    const w = await chatWorld();
    const chat = await late(w);
    await expect(say(w, chat, { text: "Oi" })).rejects.toThrow("Passaram 24 horas");
    const model = await makeTemplate(w, { header: undefined, title: "Aviso", body: "Olá, {{1}}! {{2}}", fields: [{ key: "contato", label: "Contato" }, { key: "livre", label: "Aviso" }] });
    await expect(say(w, chat, { templateId: model.id, values: ["Joana", "  "] })).rejects.toThrow("Preencha: Aviso.");
    const m = await say(w, chat, { templateId: model.id, values: ["Joana", "O prazo  mudou."] });
    expect(m).toMatchObject({ kind: "texto", text: "Olá, Joana! O prazo mudou.", state: "enviada", template: { id: model.id, title: "Aviso", values: ["Joana", "O prazo mudou."] } });
    expect(sentMessages()[0]).toMatchObject({ type: "template", template: { name: model.name, language: { code: "pt_BR" }, components: [{ type: "body", parameters: [{ type: "text", text: "Joana" }, { type: "text", text: "O prazo mudou." }] }] } });
    expect((await chatNow(chat)).templateAt).toBe(m.at);
  });

  it("o modelo com documento leva só PDF, e o DriveInter guarda para quem foi", async () => {
    const w = await chatWorld();
    const chat = await late(w);
    const model = await makeTemplate(w);
    const [pdf, sheet] = [await stored(w, { name: "DAS.pdf" }), await stored(w, { name: "Notas.xlsx" })];
    await expect(say(w, chat, { templateId: model.id, values: ["Padaria", "DAS"] })).rejects.toThrow("precisa de um PDF");
    await expect(say(w, chat, { templateId: model.id, values: ["Padaria", "Notas"], driveFileId: sheet })).rejects.toThrow("só leva PDF");
    const m = await say(w, chat, { templateId: model.id, values: ["Padaria", "DAS"], driveFileId: pdf });
    expect(m).toMatchObject({ kind: "documento", state: "enviada", file: { id: pdf, name: "DAS.pdf", state: "pronto" } });
    expect(sentMessages()[0].template).toMatchObject({ components: [{ type: "header", parameters: [{ type: "document", document: { id: "subiu1", filename: "DAS.pdf" } }] }, { type: "body" }] });
    expect(await fileOf(pdf)).toMatchObject({ wa: { at: m.at, byName: "Bruno", messageId: m.id }, log: [expect.objectContaining({ text: "Mandou pelo WhatsApp para Joana" })] });
  });

  it("modelo de outra conta, em análise ou sem lugar para arquivo não serve", async () => {
    const [w, other] = [await chatWorld(), await chatWorld()];
    const chat = await late(w);
    const values = ["Padaria", "DAS"];
    await expect(say(w, chat, { templateId: (await makeTemplate(other)).id, values })).rejects.toThrow("Modelo não encontrado");
    await expect(say(w, chat, { templateId: (await makeTemplate(w, { status: "analise" })).id, values })).rejects.toThrow("ainda não aprovou");
    await expect(say(w, chat, { templateId: (await makeTemplate(w, { header: undefined })).id, values, driveFileId: await stored(w) })).rejects.toThrow("não leva arquivo");
    expect(sentMessages()).toEqual([]);
  });
});

describe("arquivo", () => {
  it("do computador entra na conversa com a mensagem, e mandar de novo aproveita o que já subiu", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w);
    const id = await upload(w);
    metaSays("/messages", refusal(131026), true);
    const failed = await say(w, chat, { uploadId: id, text: "Segue a guia" });
    expect(failed).toMatchObject({ kind: "documento", text: "Segue a guia", state: "falhou", file: { id, name: "guia.pdf", mime: "application/pdf", size: 3000 } });
    expect(await fileOf(id)).toMatchObject({ status: "conversa", clientId: null });
    expect(sentMessages()[0]).toMatchObject({ type: "document", document: { id: "subiu1", filename: "guia.pdf", caption: "*Bruno:*\nSegue a guia" } });
    const again = await say(w, chat, { again: failed.id });
    expect(again).toMatchObject({ state: "enviada", file: { id } });
    expect((await fileOf(id)).status).toBe("conversa");
    // O anexo de uma pessoa não serve para outra.
    await expect(say(w, chat, { uploadId: await upload(w, "outra.pdf", w.ana) })).rejects.toThrow();
  });

  it("áudio vai sozinho", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w);
    const id = await upload(w, "recado.ogg");
    await expect(say(w, chat, { uploadId: id, text: "ouça" })).rejects.toThrow("não leva texto junto com áudio");
    expect(await say(w, chat, { uploadId: id })).toMatchObject({ kind: "audio", text: "", state: "enviada" });
    expect(sentMessages()[0]).toMatchObject({ type: "audio", audio: { id: "subiu1" } });
  });

  it("da pasta reservada, só quem a vê; o excluído, ninguém", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w);
    await create<OfficeDrive>(COLLECTIONS.partnerDrives, { officeId: w.id, folders: [{ id: "socios", name: "Sócios", restricted: true }], usedBytes: 0, fileCount: 0 } as never, w.id);
    const id = await stored(w, { folder: "socios" });
    await expect(say(w, chat, { driveFileId: id })).rejects.toThrow("Arquivo não encontrado");
    expect(await say(w, chat, { driveFileId: id }, ana(w))).toMatchObject({ kind: "documento", state: "enviada" });
    await expect(say(w, chat, { driveFileId: await stored(w, { status: "lixeira" }) }, ana(w))).rejects.toThrow("Arquivo não encontrado");
  });

  it("o arquivo que volta recusado depois perde a marca de enviado", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w);
    const id = await stored(w);
    const m = await say(w, chat, { driveFileId: id });
    expect((await fileOf(id)).wa).toBeTruthy();
    await status(w, m.wamid!, "failed", { errors: [{ code: 131026, title: "x" }] });
    expect((await messagesOf(chat))[0]).toMatchObject({ state: "falhou" });
    expect((await fileOf(id)).wa).toBeUndefined();
    expect(await chatNow(chat)).toMatchObject({ status: "aberta", waitingSince: expect.any(String) });
    expect(await usageOf(w)).toMatchObject({ sent: 0 });
  });
});

describe("recado interno e conversa nova", () => {
  it("o recado fica na conversa, sem ir ao cliente nem mudar a vez dele", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w);
    const input = { chatId: chat.id, requestId: "r1", text: "Cliente difícil, falar com a Ana" };
    const [a, b] = await Promise.all([writeNote(w.id, input, bruno(w)), writeNote(w.id, input, bruno(w))]);
    expect(a.id).toBe(b.id);
    expect(await messagesOf(chat)).toMatchObject([{ from: "recado", text: input.text, byName: "Bruno" }]);
    expect(meta.calls).toEqual([]);
    expect(await chatNow(chat)).toMatchObject({ waitingSince: chat.waitingSince, lastText: "Oi", unread: 1 });
    await expect(writeNote(w.id, { ...input, requestId: "r2", text: "a".repeat(2001) }, bruno(w))).rejects.toThrow("Divida em duas.");
  });

  it("abrir conversa com um telefone acha a que já existe, com ou sem o nono dígito", async () => {
    const w = await chatWorld();
    const [a, b] = await Promise.all(["5588999112233", JOANA].map((phone) => openChat(w.id, w.channel.id, { phone, name: "Joana Prado", clientId: w.clinica }, bruno(w))));
    expect(a).toBe(b);
    const [chat, ...others] = await chatsOf(w);
    expect(others).toEqual([]);
    expect(chat).toMatchObject({ status: "encerrada", name: "Joana Prado", linked: [w.clinica] });
    await expect(say(w, chat, { text: "Oi" })).rejects.toThrow("Passaram 24 horas");
  });

  it("particular ou reservada não se abre por aqui", async () => {
    const w = await chatWorld();
    const personal = await makeChat(w, { personal: true, status: undefined });
    const reserved = await makeChat(w, { reserved: true });
    const open = (chat: Chat, who: ReturnType<typeof ana>) => openChat(w.id, w.channel.id, { phone: chat.phone }, who);
    await expect(open(personal, ana(w))).rejects.toThrow("Tire a marca em Ajustes");
    for (const chat of [personal, reserved]) await expect(open(chat, bruno(w))).rejects.toThrow("é reservada");
    expect(await open(reserved, ana(w))).toBe(reserved.id);
  });
});
