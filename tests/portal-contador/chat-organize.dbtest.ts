/**
 * ConnectInter (seção 8.9) no banco: quem cuida da conversa, de que cliente ela é, quem a vê, o que vai para o DriveInter e
 * o TaskInter, e o que é apagado de verdade.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => Promise<unknown>) => void background.push(run()) }));
import { getById, list, update } from "@/server/db";
import { docdb } from "@/server/docdb";
import { COLLECTIONS } from "@/domain/types";
import { canSeeChat, type Chat, type ChatMessage } from "@/domain/partners/office-chat";
import type { DriveFile, OfficeDrive } from "@/domain/partners/office-drive";
import type { OfficeTask } from "@/domain/partners/office-tasks";
import { changeChat, deleteChat, keepFile, makePersonal, markRead, revealOriginal, taskFromChat, undoPersonal, type ChatChange } from "@/server/partners/chat/organize";
import { applyState } from "@/server/partners/chat/states";
import { messageRef, newMessage, stableId } from "@/server/partners/chat/store";
import { fileOf, removeWorlds, restoreOutside } from "./client-app-world";
import { JOANA, ana, auditsOf, background, bruno, channelNow, chatWith, chatWorld, chatsOf, echoed, fakeMeta, makeChat, messagesOf, meta, noticesOf, receive, settings, wamid, type ChatWorld } from "./chat-world";

beforeEach(fakeMeta);
afterEach(restoreOutside);
afterAll(removeWorlds);

const now = async (chat: Pick<Chat, "id">) => (await getById<Chat>(COLLECTIONS.partnerChats, chat.id))!;
const lines = async (chat: Pick<Chat, "id">) => (await messagesOf(chat)).filter((m) => m.from === "sistema").map((m) => m.text);
const notices = (w: ChatWorld) => noticesOf(w, "conversa_esperando");
const photo = (w: ChatWorld, id: string) => receive(w, { id, raw: { type: "image", image: { id: "m1", mime_type: "image/jpeg", caption: "nota" } } });

describe("quem cuida", () => {
  it("assumir, encerrar e reabrir deixam registro com o nome; repetir não muda nada", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w);
    const does = (kind: "assumir" | "encerrar" | "reabrir", who = bruno(w)) => changeChat(w.id, chat.id, { kind }, who);
    await does("assumir");
    expect(await now(chat)).toMatchObject({ assigneeId: w.bruno.id, status: "aberta", waitingSince: chat.waitingSince });
    await does("assumir");
    await does("encerrar");
    const closed = await now(chat);
    expect(closed).toMatchObject({ status: "encerrada", assigneeId: w.bruno.id });
    expect([closed.waitingSince, closed.unread]).toEqual([undefined, undefined]);
    await does("encerrar", ana(w));
    await does("reabrir", ana(w));
    expect((await now(chat)).status).toBe("aberta");
    expect(await lines(chat)).toEqual(["Bruno assumiu a conversa", "Bruno encerrou a conversa", "Ana reabriu a conversa"]);
    expect((await channelNow(w)).pulse).toBeTruthy();
  });

  it("passar para uma pessoa avisa quem recebeu, e só ela", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w, { profileName: "Carlos" });
    await changeChat(w.id, chat.id, { kind: "passar", personId: w.bruno.id }, ana(w));
    expect(await now(chat)).toMatchObject({ assigneeId: w.bruno.id });
    expect(await lines(chat)).toEqual(["Ana passou a conversa para Bruno"]);
    expect(await notices(w)).toMatchObject([{ partnerUserId: w.bruno.id, title: "Ana passou uma conversa para você", body: "Carlos", href: `/portal-contador/conversas?conversa=${chat.id}` }]);
    // Quem passa para si mesmo não se avisa.
    await changeChat(w.id, chat.id, { kind: "passar", personId: w.bruno.id }, bruno(w));
    expect(await notices(w)).toHaveLength(1);
  });

  it("passar para um departamento chama quem cuida dele naquele cliente", async () => {
    const w = await chatWorld();
    const [known, stranger] = [await makeChat(w, { linked: [w.padaria] }), await makeChat(w)];
    await changeChat(w.id, known.id, { kind: "passar", department: "fiscal" }, ana(w));
    expect(await now(known)).toMatchObject({ department: "fiscal", assigneeId: w.bruno.id });
    await changeChat(w.id, stranger.id, { kind: "passar", department: "pessoal" }, ana(w));
    const free = await now(stranger);
    expect([free.department, free.assigneeId]).toEqual(["pessoal", undefined]);
    expect([...(await lines(known)), ...(await lines(stranger))]).toEqual(["Ana passou a conversa para Fiscal, com Bruno", "Ana passou a conversa para Departamento pessoal"]);
    await changeChat(w.id, known.id, { kind: "passar" }, ana(w));
    expect((await now(known)).assigneeId).toBeUndefined();
    expect((await lines(known)).at(-1)).toBe("Ana deixou a conversa sem dono");
  });

  it("quem só consulta, ou já saiu, não recebe conversa", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w);
    const to = (personId: string) => changeChat(w.id, chat.id, { kind: "passar", personId }, ana(w));
    await expect(to(w.carla.id)).rejects.toThrow("não atende mais");
    await update(COLLECTIONS.partnerMemberships, `${w.id}__${w.bruno.id}`, { status: "encerrado" } as never);
    await expect(to(w.bruno.id)).rejects.toThrow("não atende mais");
  });
});

describe("de que cliente", () => {
  it("ligar e desligar vale mais que o telefone do cadastro", async () => {
    const w = await chatWorld();
    await receive(w, { id: "a1" });
    const chat = await chatWith(w, JOANA);
    const link = (clientId: string, on: boolean) => changeChat(w.id, chat.id, { kind: "cliente", clientId, on }, bruno(w));
    await link(w.oficina, false);
    await link(w.clinica, true);
    expect(await now(chat)).toMatchObject({ linked: [w.clinica], unlinked: [w.oficina] });
    await link(w.oficina, true);
    expect((await now(chat)).unlinked).toBeUndefined();
    expect(await lines(chat)).toEqual(["Bruno desligou a conversa de Oficina Boa Vista", "Bruno ligou a conversa a Clínica Vida", "Bruno ligou a conversa a Oficina Boa Vista"]);
    const other = await chatWorld();
    await expect(link(other.clinica, true)).rejects.toThrow("Cliente não encontrado");
  });

  it("o contato que recebia os documentos do cliente deixa de receber ao ser desligado dele", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w, { linked: [w.clinica], receives: [w.clinica, w.padaria] });
    await changeChat(w.id, chat.id, { kind: "cliente", clientId: w.clinica, on: false }, bruno(w));
    expect((await now(chat)).receives).toEqual([w.padaria]);
  });

  it("nome e envio em lote", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w);
    const change = (c: ChatChange) => changeChat(w.id, chat.id, c, bruno(w));
    await change({ kind: "nome", name: "  Joana   Prado " });
    await change({ kind: "lote", receives: false });
    expect(await now(chat)).toMatchObject({ name: "Joana Prado", noBatch: true });
    await expect(change({ kind: "nome", name: "a".repeat(81) })).rejects.toThrow("até 80 letras");
    await change({ kind: "nome", name: "" });
    await change({ kind: "lote", receives: true });
    const back = await now(chat);
    expect([back.name, back.noBatch]).toEqual([undefined, undefined]);
    // O nome não é assunto da conversa: não deixa linha.
    expect(await lines(chat)).toEqual(["Bruno tirou este contato dos envios em lote", "Bruno voltou a incluir este contato nos envios em lote"]);
  });
});

describe("abrir a conversa", () => {
  it("some a contagem, e o cliente só vê que foi lida se o escritório quis", async () => {
    const w = await chatWorld();
    const [quiet, open] = [await makeChat(w, { unread: 3 }), await makeChat(w)];
    await markRead(w.id, quiet.id, bruno(w));
    expect(await now(quiet)).toMatchObject({ waitingSince: quiet.waitingSince });
    expect((await now(quiet)).unread).toBeUndefined();
    expect(meta.calls).toEqual([]);
    await settings(w, { showRead: true });
    await markRead(w.id, open.id, bruno(w));
    await markRead(w.id, open.id, bruno(w));
    expect(meta.calls.map((c) => c.body)).toEqual([{ messaging_product: "whatsapp", status: "read", message_id: open.lastInboundWamid }]);
  });
});

describe("DriveInter e TaskInter", () => {
  it("o arquivo recebido vai para a pasta do cliente e continua abrindo pela conversa", async () => {
    const w = await chatWorld();
    await photo(w, "b1");
    const chat = await chatWith(w, JOANA);
    const [m] = await messagesOf(chat);
    const place = { clientId: w.padaria, folder: "fiscal", competence: "2026-12", name: "Nota de compra" };
    const kept = await keepFile(w.id, m.id, place, bruno(w));
    expect(kept).toMatchObject({ id: m.file!.id, status: "ativo", name: "Nota de compra.jpg", clientId: w.padaria, folder: "fiscal", competence: "2026-12", fromClient: true });
    expect(await getById<OfficeDrive>(COLLECTIONS.partnerDrives, w.id)).toMatchObject({ usedBytes: 2048 });
    await expect(keepFile(w.id, m.id, place, bruno(w))).rejects.toThrow("já está no DriveInter");
    // A mensagem segue apontando para o mesmo arquivo.
    expect((await messagesOf(chat))[0].file).toMatchObject({ id: kept.id, state: "pronto" });
  });

  it("de conversa reservada, de mensagem apagada ou antiga escondida, a equipe não guarda nada", async () => {
    const w = await chatWorld();
    await photo(w, "c1");
    const chat = await chatWith(w, JOANA);
    const [m] = await messagesOf(chat);
    const place = { clientId: null, folder: "geral", competence: null, name: "" };
    const tries = (who = bruno(w)) => keepFile(w.id, m.id, place, who);
    await update(COLLECTIONS.partnerChats, chat.id, { reserved: true } as never);
    await expect(tries()).rejects.toThrow("Mensagem não encontrada");
    await update(COLLECTIONS.partnerChats, chat.id, { reserved: false, oldHidden: true } as never);
    await update(COLLECTIONS.partnerChatMessages, m.id, { history: true } as never);
    await expect(tries()).rejects.toThrow("Mensagem não encontrada");
    await update(COLLECTIONS.partnerChatMessages, m.id, { deletedAt: new Date().toISOString() } as never);
    await expect(tries(ana(w))).rejects.toThrow("Mensagem não encontrada");
    expect((await fileOf(m.file!.id!)).status).toBe("conversa");
  });

  it("a mensagem vira uma tarefa, uma vez só", async () => {
    const w = await chatWorld();
    await receive(w, { id: "d1", text: "Preciso da certidão" });
    const chat = await chatWith(w, JOANA);
    const [m] = await messagesOf(chat);
    const input = { chatId: chat.id, messageId: m.id, title: "Emitir certidão", department: "fiscal" as const, dueDate: "2026-12-30", clientId: w.padaria };
    const done = await Promise.allSettled([taskFromChat(w.id, input, bruno(w)), taskFromChat(w.id, input, ana(w))]);
    expect(done.map((d) => d.status).sort()).toEqual(["fulfilled", "rejected"]);
    const tasks = await list<OfficeTask>(COLLECTIONS.partnerTasks, { where: [["officeId", "==", w.id]] });
    expect(tasks).toMatchObject([{ title: "Emitir certidão", clientId: w.padaria, assigneeId: w.bruno.id, status: "a_fazer" }]);
    expect((await messagesOf(chat))[0].taskId).toBe(tasks[0].id);
    expect(await lines(chat)).toEqual([expect.stringContaining("criou a tarefa “Emitir certidão”")]);
    // Excluída a tarefa, a mensagem pode virar outra.
    await docdb.collection(COLLECTIONS.partnerTasks).doc(tasks[0].id).delete();
    await taskFromChat(w.id, input, bruno(w));
    // Sem mensagem, a tarefa é da conversa.
    await taskFromChat(w.id, { ...input, messageId: undefined, title: "Ligar para a Joana" }, bruno(w));
    expect(await list(COLLECTIONS.partnerTasks, { where: [["officeId", "==", w.id]] })).toHaveLength(2);
  });
});

describe("só o responsável", () => {
  it("a equipe não reserva, não libera, não marca, não exclui e não vê o que foi apagado", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w, { oldHidden: true });
    const team = bruno(w);
    for (const run of [
      () => changeChat(w.id, chat.id, { kind: "reservar", on: true }, team),
      () => changeChat(w.id, chat.id, { kind: "liberar-antigas" }, team),
      () => makePersonal(w.id, chat.id, team),
      () => undoPersonal(w.id, chat.id, team),
      () => deleteChat(w.id, chat.id, team),
      () => revealOriginal(w.id, "x", team),
    ])
      await expect(run()).rejects.toThrow("Só o responsável");
    expect(await now(chat)).toEqual(chat);
  });

  it("reservar tira da equipe e passa para quem reservou; não se passa conversa reservada", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w, { assigneeId: w.bruno.id });
    await changeChat(w.id, chat.id, { kind: "reservar", on: true }, ana(w));
    expect(await now(chat)).toMatchObject({ reserved: true, assigneeId: w.ana.id });
    await expect(changeChat(w.id, chat.id, { kind: "assumir" }, bruno(w))).rejects.toThrow("Conversa não encontrada");
    await expect(changeChat(w.id, chat.id, { kind: "passar", personId: w.bruno.id }, ana(w))).rejects.toThrow("reservada ao responsável");
    await changeChat(w.id, chat.id, { kind: "reservar", on: false }, ana(w));
    await changeChat(w.id, chat.id, { kind: "assumir" }, bruno(w));
    expect(await lines(chat)).toEqual(["Ana reservou a conversa ao responsável", "Ana abriu a conversa para a equipe", "Bruno assumiu a conversa"]);
  });

  it("libera as mensagens antigas uma vez", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w, { oldHidden: true });
    await changeChat(w.id, chat.id, { kind: "liberar-antigas" }, ana(w));
    await changeChat(w.id, chat.id, { kind: "liberar-antigas" }, ana(w));
    expect((await now(chat)).oldHidden).toBe(false);
    expect(await lines(chat)).toEqual(["Ana mostrou as mensagens antigas para a equipe"]);
  });

  it("ver uma mensagem apagada deixa registro", async () => {
    const w = await chatWorld();
    await receive(w, { id: "e1", text: "valor errado" });
    await receive(w, { id: "e2", raw: { type: "revoke", revoke: { original_message_id: wamid("e1") } } });
    const chat = await chatWith(w, JOANA);
    const [m] = await messagesOf(chat);
    expect(m).toMatchObject({ text: "", deletedAt: expect.any(String), original: "valor errado" });
    expect(await revealOriginal(w.id, m.id, ana(w))).toBe("valor errado");
    expect(await lines(chat)).toEqual(["Ana abriu uma mensagem apagada"]);
    expect((await messagesOf(chat))[0].shownTo).toEqual([w.ana.id]);
    const other = await chatWorld();
    await expect(revealOriginal(other.id, m.id, ana(other))).rejects.toThrow("Mensagem não encontrada");
  });

  it("particular apaga o que havia, e nada mais é guardado até tirar a marca", async () => {
    const w = await chatWorld();
    await photo(w, "f1");
    await receive(w, { id: "f2", text: "é a sua mãe" });
    const chat = await chatWith(w, JOANA);
    const [m] = await messagesOf(chat);
    await changeChat(w.id, chat.id, { kind: "passar", personId: w.bruno.id }, ana(w));
    expect(await notices(w)).toHaveLength(1);
    await makePersonal(w.id, chat.id, ana(w));
    const personal = await now(chat);
    expect(personal).toMatchObject({ personal: true, phone: JOANA });
    expect([personal.status, personal.lastText, personal.assigneeId, personal.unread]).toEqual([undefined, undefined, undefined, undefined]);
    expect([await messagesOf(chat), await notices(w), await getById<DriveFile>(COLLECTIONS.partnerFiles, m.file!.id!)]).toEqual([[], [], null]);
    expect(await getById<OfficeDrive>(COLLECTIONS.partnerDrives, w.id)).toMatchObject({ usedBytes: 0 });
    await receive(w, { id: "f3", text: "outra" });
    await echoed(w, { id: "f4", text: "resposta" });
    expect(await messagesOf(chat)).toEqual([]);
    await undoPersonal(w.id, chat.id, ana(w));
    await receive(w, { id: "f5", text: "agora é trabalho" });
    expect((await messagesOf(chat)).map((x) => x.text)).toEqual(["agora é trabalho"]);
  });

  it("tirar a marca de particular não abre à equipe a conversa que era reservada", async () => {
    const w = await chatWorld();
    await receive(w, { id: "h1", text: "Oi" });
    const chat = await chatWith(w, JOANA);
    await changeChat(w.id, chat.id, { kind: "reservar", on: true }, ana(w));
    await makePersonal(w.id, chat.id, ana(w));
    await undoPersonal(w.id, chat.id, ana(w));
    await receive(w, { id: "h2", text: "Sobre a minha separação" });
    const back = await now(chat);
    expect([back.reserved, canSeeChat(back, false), canSeeChat(back, true)]).toEqual([true, false, true]);
  });

  it("com uma mensagem saindo, não se apaga nada: ela voltaria depois", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w);
    const { id, ...data } = newMessage(chat, stableId(chat.id, "saindo"), { at: new Date().toISOString(), from: "escritorio", kind: "texto", text: "Oi", state: "enviando", byId: w.bruno.id, byName: "Bruno" }, new Date().toISOString());
    await messageRef(id).set(data);
    await expect(makePersonal(w.id, chat.id, ana(w))).rejects.toThrow("Uma mensagem está saindo para este contato agora");
    await expect(deleteChat(w.id, chat.id, ana(w))).rejects.toThrow("Uma mensagem está saindo para este contato agora");
    expect(await messagesOf(chat)).toHaveLength(1);
    await applyState(id, { state: "enviada", at: new Date().toISOString() });
    expect(await deleteChat(w.id, chat.id, ana(w))).toEqual({ messages: 1 });
  });

  it("excluir apaga tudo, menos o que foi guardado no DriveInter; quem escrever de novo começa do zero", async () => {
    const w = await chatWorld();
    await photo(w, "g1");
    await photo(w, "g2");
    const chat = await chatWith(w, JOANA);
    const [kept, loose] = await messagesOf(chat);
    await keepFile(w.id, kept.id, { clientId: w.padaria, folder: "fiscal", competence: "2026-12", name: "nota" }, ana(w));
    expect(await deleteChat(w.id, chat.id, ana(w))).toEqual({ messages: 2 });
    expect([await chatsOf(w), await messagesOf(chat)]).toEqual([[], []]);
    expect(await fileOf(kept.file!.id!)).toMatchObject({ status: "ativo" });
    expect(await getById(COLLECTIONS.partnerFiles, loose.file!.id!)).toBeNull();
    const audits = await auditsOf(w);
    expect(audits).toMatchObject([{ actorName: "Ana", payload: { action: "excluir", messages: 2 } }]);
    expect(JSON.stringify(audits)).not.toMatch(/Joana|99112233/);
    await receive(w, { id: "g3", text: "voltei" });
    const [fresh] = await chatsOf(w);
    expect((await messagesOf(fresh) as ChatMessage[]).map((x) => x.text)).toEqual(["voltei"]);
  });
});
