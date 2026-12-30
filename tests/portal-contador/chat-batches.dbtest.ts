/**
 * ConnectInter (seção 8.9) no banco: o envio em lote. A revisão, o pedido refeito no servidor, a rodada que manda, o limite
 * do dia, a parada, e o que fazer com o que não foi.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => Promise<unknown>) => void background.push(run()) }));
import { create, getById, list, update } from "@/server/db";
import { COLLECTIONS } from "@/domain/types";
import { usageId, type Chat } from "@/domain/partners/office-chat";
import type { ChatBatch, ChatBatchItem } from "@/domain/partners/office-chat-batch";
import { changeChat, deleteChat } from "@/server/partners/chat/organize";
import { cancelBatch, createBatch, resumeBatch, retryFailed, reviewBatch, runBatches, tellFailures, type BatchAsk, type BatchOrder, type BatchReview } from "@/server/partners/chat/batches";
import { driveFile, fileOf, ownFolders, removeWorlds, restoreOutside } from "./client-app-world";
import { ana, background, bruno, channelNow, chatWith, chatWorld, chatsOf, fakeMeta, linesOf, makeChat, makeTemplate, messagesOf, metaSays, noticesOf, receive, refusal, sentMessages, status, stored, usageOf, type ChatWorld } from "./chat-world";

beforeEach(fakeMeta);
afterEach(restoreOutside);
afterAll(removeWorlds);

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const JOANA_AS_DIALED = "5588999112233";
const chatNow = async (chat: Pick<Chat, "id">) => (await getById<Chat>(COLLECTIONS.partnerChats, chat.id))!;
const batchNow = async (id: string) => (await getById<ChatBatch>(COLLECTIONS.partnerChatBatches, id))!;
const itemsOf = async (id: string) => (await list<ChatBatchItem>(COLLECTIONS.partnerChatBatchItems, { where: [["batchId", "==", id]] })).sort((a, b) => a.order - b.order);
const states = async (id: string) => (await itemsOf(id)).map((i) => i.state);
const setBatch = (id: string, data: Partial<ChatBatch>) => update(COLLECTIONS.partnerChatBatches, id, data as never);

const review = (w: ChatWorld, ask: object = {}, who = bruno(w), now?: Date) => reviewBatch(w.id, { channelId: w.channel.id, kind: "documentos", from: { folder: "fiscal", competence: "2026-11" }, ...ask } as BatchAsk, who, now);
let clicks = 0;
/** O pedido que a tela faz depois da revisão, com o primeiro contato de cada linha. */
const orderOf = (w: ChatWorld, r: BatchReview, more: Partial<BatchOrder> = {}): BatchOrder => ({
  requestId: `clique${++clicks}`,
  channelId: w.channel.id,
  kind: "documentos",
  title: "Guias de novembro",
  templateId: r.model.id,
  lines: linesOf(more.kind ?? "documentos", r.rows),
  ...more,
});
const send = async (w: ChatWorld, more: Partial<BatchOrder> = {}, who = bruno(w)) => (await createBatch(w.id, orderOf(w, await review(w), more), who)).id;
const run = (batchId?: string, seconds = 20) => runBatches({ deadline: Date.now() + seconds * 1000, batchId });

/** Guias da Padaria para a Joana, que está conversando. */
async function talking(files = 1) {
  const w = await chatWorld();
  const chat = await makeChat(w, { phone: JOANA_AS_DIALED });
  const ids: string[] = [];
  for (let i = 1; i <= files; i++) ids.push(await stored(w, { name: `Guia ${i}.pdf` }));
  return { w, chat, files: ids };
}

describe("revisão", () => {
  it("as guias da pasta e do mês: quem recebe, quem fica de fora e por quê", async () => {
    const w = await chatWorld();
    await driveFile(w, { name: "DAS.pdf" });
    await driveFile(w, { name: "FGTS novembro.pdf" });
    await driveFile(w, { name: "DAS da oficina.pdf", clientId: w.oficina, app: { dueDate: "2030-12-20" } as never });
    await driveFile(w, { name: "DARF.pdf", clientId: w.clinica });
    await driveFile(w, { name: "Foto.jpg" });
    // Fora da conta: já foi, veio do cliente, é de outro mês, está na lixeira.
    await driveFile(w, { name: "Já foi.pdf", wa: { at: ago(60), byName: "Ana", messageId: "x" } });
    await driveFile(w, { name: "Nota.pdf", fromClient: true });
    await driveFile(w, { name: "Outubro.pdf", competence: "2026-10" });
    await driveFile(w, { name: "Lixo.pdf", status: "lixeira" });
    const r = await review(w);
    expect(r.rows.map((row) => [row.clientName, row.contacts.map((c) => [c.name, c.phone, c.open]), row.docs.map((d) => d.title)])).toEqual([
      ["Oficina Boa Vista", [["Joana Prado", JOANA_AS_DIALED, undefined]], ["DAS de novembro de 2026, vence em 20/12/2030"]],
      ["Padaria Central", [["Joana Prado", JOANA_AS_DIALED, undefined]], ["DAS de novembro de 2026", "guia do FGTS de novembro de 2026"]],
    ]);
    expect(r.skipped.map((s) => [s.label, s.client, s.reason])).toEqual([
      ["DARF.pdf", "Clínica Vida", "Sem telefone no cadastro do cliente."],
      ["Foto.jpg", "Padaria Central", "Em lote vão PDF, Word, Excel, PowerPoint e texto."],
    ]);
    expect(r).toMatchObject({ already: 1, limit: 250, usedToday: 0, freeUsed: 0, model: { problem: "O modelo “Documento” ainda não foi criado. Crie em Modelos." } });
    expect(r.model.id).toBeUndefined();
  });

  it("diz o que já se gastou, o limite do número e a manhã seguinte, fora do horário", async () => {
    const w = await chatWorld();
    const t = await makeTemplate(w);
    const saturday = new Date("2026-12-12T15:00:00Z");
    await update(COLLECTIONS.partnerChatChannels, w.channel.id, { health: { at: ago(1), sends: "sim", problems: [], dailyLimit: 2000 } } as never);
    await create(COLLECTIONS.partnerChatUsage, { officeId: w.id, channelId: w.channel.id, month: "2026-12", billed: { gratis: 940 } } as never, usageId(w.channel.id, saturday));
    await makeChat(w, { templateAt: "2026-12-12T10:00:00.000Z" });
    await makeChat(w, { templateAt: "2026-12-10T10:00:00.000Z" });
    expect(await review(w, {}, bruno(w), saturday)).toMatchObject({ model: { id: t.id }, limit: 2000, usedToday: 1, freeUsed: 940, morning: "2026-12-14T11:00:00.000Z" });
    expect((await review(w, {}, bruno(w), new Date("2026-12-14T15:00:00Z"))).morning).toBeUndefined();
  });

  it("pasta reservada não entra na revisão da equipe", async () => {
    const w = await chatWorld();
    await ownFolders(w);
    const id = await driveFile(w, { folder: "f_socios" });
    await expect(review(w, { from: { folder: "f_socios", competence: "2026-11" } })).rejects.toThrow("Escolha a pasta e o mês");
    expect((await review(w, { from: { fileIds: [id] } })).rows).toEqual([]);
    expect((await review(w, { from: { fileIds: [id] } }, ana(w))).rows).toHaveLength(1);
  });

  it("o aviso traz todos os clientes ativos, cada um com quem recebe por ele", async () => {
    const w = await chatWorld();
    const r = await review(w, { kind: "aviso" });
    expect(r.rows.map((row) => [row.clientName, row.contacts[0].phone, row.docs])).toEqual([["Oficina Boa Vista", JOANA_AS_DIALED, []], ["Padaria Central", JOANA_AS_DIALED, []]]);
    expect(r.skipped).toEqual([{ id: w.clinica, label: "Clínica Vida", reason: "Sem telefone no cadastro do cliente." }]);
    // As duas são da mesma pessoa: sai um aviso só.
    expect(linesOf("aviso", r.rows)).toEqual([{ clientIds: [w.oficina, w.padaria], contact: r.rows[0].contacts[0].key, docs: [] }]);
    await update(COLLECTIONS.partnerOfficeClients, w.oficina, { status: "inativo" } as never);
    expect((await review(w, { kind: "aviso" })).rows.map((row) => row.clientName)).toEqual(["Padaria Central"]);
  });
});

describe("pedir", () => {
  it("o mesmo clique faz um envio só, e dois colegas não mandam as mesmas guias", async () => {
    const { w } = await talking(2);
    const order = orderOf(w, await review(w));
    const [a, b] = await Promise.all([createBatch(w.id, order, bruno(w)), createBatch(w.id, order, bruno(w))]);
    expect(b).toEqual(a);
    expect(await itemsOf(a.id)).toHaveLength(2);
    await expect(createBatch(w.id, { ...order, requestId: "outro" }, ana(w))).rejects.toThrow("Algo mudou desde a revisão: 2 arquivos já estão em outro envio.");
    const again = await review(w, {}, ana(w));
    expect([again.rows, again.skipped.map((s) => s.reason)]).toEqual([[], ["Já está em outro envio.", "Já está em outro envio."]]);
    expect(await list(COLLECTIONS.partnerChatBatches, { where: [["officeId", "==", w.id]] })).toHaveLength(1);
  });

  it("dois colegas no mesmo instante: só um consegue", async () => {
    const { w } = await talking(1);
    const r = await review(w);
    const done = await Promise.allSettled([createBatch(w.id, orderOf(w, r), bruno(w)), createBatch(w.id, orderOf(w, r), ana(w))]);
    expect(done.map((d) => d.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("o que mudou desde a revisão é recusado, com o motivo", async () => {
    const { w, chat, files } = await talking(1);
    const order = () => review(w).then((r) => orderOf(w, r));
    const refused = (o: BatchOrder) => expect(createBatch(w.id, { ...o, requestId: `r${++clicks}` }, bruno(w))).rejects;
    const good = await order();
    await refused({ ...good, lines: [] }).toThrow("Ninguém vai receber este envio");
    await refused({ ...good, lines: [good.lines[0], good.lines[0]] }).toThrow("O mesmo arquivo aparece duas vezes");
    await refused({ ...good, lines: [{ ...good.lines[0], contact: "5511" }] }).toThrow("o contato de Padaria Central mudou");
    await refused({ ...good, lines: [{ ...good.lines[0], clientIds: [w.oficina] }] }).toThrow("mudou de cliente");
    await update(COLLECTIONS.partnerChats, chat.id, { noBatch: true } as never);
    await refused(good).toThrow("Joana não recebe envios em lote");
    await update(COLLECTIONS.partnerChats, chat.id, { noBatch: false, lastInboundAt: ago(2000) } as never);
    await refused(good).toThrow("o modelo ainda não foi aprovado");
    await makeTemplate(w);
    await update(COLLECTIONS.partnerFiles, files[0], { name: "Guia 1.xlsx" } as never);
    await refused({ ...(await order()) }).toThrow("só leva PDF");
    await update(COLLECTIONS.partnerFiles, files[0], { status: "lixeira" } as never);
    await refused(good).toThrow("O arquivo foi excluído");
    await update(COLLECTIONS.partnerOfficeClients, w.padaria, { status: "inativo" } as never);
    await refused(good).toThrow("um dos clientes foi excluído ou está inativo");
    // Nenhuma das recusas deixou nada para trás.
    expect(await list(COLLECTIONS.partnerChatBatches, { where: [["officeId", "==", w.id]] })).toEqual([]);
  });

  it("o já enviado só vai de novo se a pessoa mandar incluir", async () => {
    const { w, files } = await talking(1);
    await update(COLLECTIONS.partnerFiles, files[0], { wa: { at: ago(60), byName: "Ana", messageId: "x" } } as never);
    const from = { fileIds: files };
    const first = await review(w, { from });
    expect([first.rows, first.skipped]).toEqual([[], [expect.objectContaining({ id: files[0], canForce: true, reason: expect.stringContaining("Já foi pelo WhatsApp") })]]);
    const forced = await review(w, { from, forced: files });
    await expect(createBatch(w.id, orderOf(w, forced), bruno(w))).rejects.toThrow("Já foi pelo WhatsApp");
    const { id } = await createBatch(w.id, orderOf(w, forced, { forced: files }), bruno(w));
    expect(await run(id)).toMatchObject({ sent: 1 });
  });

  it("lembra o contato que a pessoa escolheu para o cliente", async () => {
    const { w } = await talking(1);
    const accounting = await makeChat(w, { linked: [w.padaria], profileName: "Beto" });
    const r = await review(w);
    expect(r.rows[0].contacts.map((c) => c.name)).toEqual(["Joana", "Beto"]);
    await createBatch(w.id, orderOf(w, r, { lines: [{ clientIds: [w.padaria], contact: r.rows[0].contacts[1].key, docs: r.rows[0].docs }] }), bruno(w));
    expect((await chatNow(accounting)).receives).toEqual([w.padaria]);
    await driveFile(w, { name: "Outra.pdf" });
    const next = await review(w);
    expect(next.rows[0].contacts.map((c) => c.name)).toEqual(["Beto", "Joana"]);
    // De volta ao telefone do cadastro: não precisa de marca nenhuma.
    await createBatch(w.id, orderOf(w, next, { lines: [{ clientIds: [w.padaria], contact: next.rows[0].contacts[1].key, docs: next.rows[0].docs }] }), bruno(w));
    expect((await chatNow(accounting)).receives).toBeUndefined();
  });
});

describe("mandar", () => {
  it("quem está conversando recebe mensagem comum; os outros, pelo modelo, um arquivo por mensagem e na ordem", async () => {
    const w = await chatWorld();
    const t = await makeTemplate(w);
    const [das, fgts, darf] = [await stored(w, { name: "DAS.pdf" }), await stored(w, { name: "FGTS.pdf" }), await stored(w, { name: "DARF.pdf", clientId: w.clinica })];
    const lia = await makeChat(w, { linked: [w.clinica], profileName: "Lia", assigneeId: w.ana.id });
    const id = await send(w);
    // Até a mensagem sair, a conversa com quem nunca escreveu não aparece para ninguém.
    const joana = await chatWith(w, JOANA_AS_DIALED);
    expect([joana.status, joana.name]).toEqual([undefined, "Joana Prado"]);
    expect(await run(id)).toEqual({ batches: 1, sent: 3, failed: 0 });

    const sent = sentMessages();
    expect(sent.find((m) => m.to === `+${lia.phone}`.replace("+", ""))).toMatchObject({ type: "document", document: { id: "subiu1", filename: "DARF.pdf", caption: expect.stringMatching(/^Olá! Segue um documento de Clínica Vida: DARF de novembro de 2026\./) } });
    const templates = sent.filter((m) => m.type === "template");
    expect(templates.map((m) => (m.template as { components: { parameters: { document?: { filename: string } }[] }[] }).components[0].parameters[0].document!.filename)).toEqual(["DAS.pdf", "FGTS.pdf"]);

    expect(await batchNow(id)).toMatchObject({ status: "pronto", total: 3, sent: 3, delivered: 0, failed: 0, templateId: t.id, createdByName: "Bruno", finishedAt: expect.any(String) });
    expect((await batchNow(id)).leaseUntil).toBeUndefined();
    expect(await itemsOf(id)).toMatchObject([
      { clientName: "Clínica Vida", contactName: "Lia", title: "DARF de novembro de 2026", state: "enviada", sentAt: expect.any(String), tries: 1 },
      { clientName: "Padaria Central", contactName: "Joana Prado", title: "DAS de novembro de 2026", state: "enviada" },
      { clientName: "Padaria Central", title: "guia do FGTS de novembro de 2026", state: "enviada" },
    ]);
    // Uma guia não responde a pergunta de ninguém, e cem guias não abrem cem conversas.
    expect(await chatNow(lia)).toMatchObject({ status: "aberta", waitingSince: lia.waitingSince, assigneeId: w.ana.id, lastText: expect.stringContaining("Documento: Olá! Segue um documento de Clínica Vida") });
    expect(await chatNow(joana)).toMatchObject({ status: "encerrada", templateAt: expect.any(String), live: true });
    expect((await chatNow(joana)).assigneeId).toBeUndefined();
    expect((await messagesOf(joana)).map((m) => [m.from, m.byName, m.file?.name, m.template?.title, m.batchId])).toEqual([
      ["escritorio", "Bruno", "DAS.pdf", "Documento", id],
      ["escritorio", "Bruno", "FGTS.pdf", "Documento", id],
    ]);
    for (const file of [das, fgts, darf]) expect(await fileOf(file)).toMatchObject({ wa: { byName: "Bruno" }, log: [{ text: expect.stringMatching(/^Mandou pelo WhatsApp para (Lia|Joana Prado)$/) }] });
    expect(await usageOf(w)).toMatchObject({ sent: 3 });
    // Nada a mais numa segunda rodada.
    expect(await run(id)).toEqual({ batches: 0, sent: 0, failed: 0 });
  });

  it("entregue e lida contam no envio, uma vez cada", async () => {
    const { w, chat } = await talking(2);
    const id = await send(w);
    await run(id);
    const [first, second] = await messagesOf(chat);
    await status(w, first.wamid!, "delivered");
    await status(w, first.wamid!, "delivered");
    await status(w, second.wamid!, "read");
    expect(await batchNow(id)).toMatchObject({ sent: 2, delivered: 2, read: 1 });
    expect(await states(id)).toEqual(["entregue", "lida"]);
    expect((await itemsOf(id))[1]).toMatchObject({ deliveredAt: expect.any(String), readAt: expect.any(String) });
  });

  it("a mesma pessoa em dois clientes recebe tudo numa conversa só", async () => {
    const w = await chatWorld();
    await makeTemplate(w);
    await stored(w, { name: "DAS.pdf" });
    await stored(w, { name: "DAS.pdf", clientId: w.oficina });
    const id = await send(w);
    await run(id);
    expect(await chatsOf(w)).toHaveLength(1);
    expect((await itemsOf(id)).map((i) => i.clientName)).toEqual(["Oficina Boa Vista", "Padaria Central"]);
  });

  it("o aviso leva o que a pessoa escreveu, com o nome das empresas", async () => {
    const w = await chatWorld();
    await makeChat(w, { phone: JOANA_AS_DIALED });
    const r = await review(w, { kind: "aviso" });
    const order = (typed?: BatchOrder["typed"]) => orderOf(w, r, { kind: "aviso", title: "", typed });
    await expect(createBatch(w.id, order(), bruno(w))).rejects.toThrow("Preencha: Aviso.");
    const { id } = await createBatch(w.id, order([null, "não haverá expediente na sexta."]), bruno(w));
    await run(id);
    expect(await batchNow(id)).toMatchObject({ kind: "aviso", title: "Aviso", total: 1, sent: 1 });
    expect(sentMessages()).toMatchObject([{ type: "text", text: { body: expect.stringContaining("para Oficina Boa Vista e Padaria Central: não haverá expediente na sexta.") } }]);
  });

  it("deixado para amanhã, só sai na hora, ou quando alguém manda agora", async () => {
    const { w } = await talking(1);
    const id = await send(w, { later: true });
    expect(await batchNow(id)).toMatchObject({ status: "agendado", nextAt: expect.stringMatching(/T11:00:00\.000Z$/) });
    await run();
    expect(await run(id)).toMatchObject({ batches: 0 });
    expect(await states(id)).toEqual(["fila"]);
    await resumeBatch(w.id, id);
    expect(await run(id)).toMatchObject({ sent: 1 });
    await expect(resumeBatch(w.id, id)).rejects.toThrow("não está parado");
  });

  it("duas rodadas ao mesmo tempo não mandam em dobro", async () => {
    const { w } = await talking(3);
    const id = await send(w);
    const reports = await Promise.all([run(id), run(id), run()]);
    expect(reports.reduce((sum, r) => sum + r.sent, 0)).toBe(3);
    expect(sentMessages()).toHaveLength(3);
  });

  it("o limite do dia segura o resto para o dia seguinte", async () => {
    const w = await chatWorld();
    await makeTemplate(w);
    await update(COLLECTIONS.partnerChatChannels, w.channel.id, { health: { at: ago(1), sends: "sim", problems: [], dailyLimit: 3 } } as never);
    // Um lugar fica guardado para quem responde na mão, e outro já foi, por outro envio.
    const reached = ago(600);
    await makeChat(w, { templateAt: reached, lastInboundAt: ago(3000) });
    await makeChat(w, { linked: [w.clinica], profileName: "Lia", lastInboundAt: ago(3000) });
    await stored(w, { name: "DARF.pdf", clientId: w.clinica });
    await stored(w, { name: "DAS.pdf" });
    await stored(w, { name: "FGTS.pdf" });
    const id = await send(w);
    const { sent } = await run(id);
    const batch = await batchNow(id);
    // Coube uma pessoa: a Lia, com uma mensagem, ou a Joana, com duas.
    expect([1, 2]).toContain(sent);
    expect(batch).toMatchObject({ status: "agendado", sent, failed: 0, reason: expect.stringContaining("O número já alcançou o limite de pessoas por dia da Meta. O resto sai em ") });
    expect(Date.parse(batch.nextAt)).toBeGreaterThanOrEqual(Date.parse(reached) + 86_400_000);
    expect(new Set((await itemsOf(id)).filter((i) => i.state === "fila").map((i) => i.contactName)).size).toBe(1);
    // No dia seguinte, vai o resto.
    await update(COLLECTIONS.partnerChatChannels, w.channel.id, { health: { at: ago(1), sends: "sim", problems: [], dailyLimit: null } } as never);
    await setBatch(id, { nextAt: ago(1) });
    await run();
    expect(await batchNow(id)).toMatchObject({ status: "pronto", sent: 3 });
    expect((await batchNow(id)).reason).toBeUndefined();
  });

  it("marcado para não receber, conversa excluída ou arquivo na lixeira depois do pedido: não vai, e diz por quê", async () => {
    const { w, chat } = await talking(1);
    const lia = await makeChat(w, { linked: [w.clinica], profileName: "Lia" });
    const beto = await makeChat(w, { linked: [w.oficina], receives: [w.oficina], profileName: "Beto" });
    await stored(w, { name: "DARF.pdf", clientId: w.clinica });
    const gone = await stored(w, { name: "DAS.pdf", clientId: w.oficina });
    const id = await send(w);
    await changeChat(w.id, chat.id, { kind: "lote", receives: false }, bruno(w));
    await deleteChat(w.id, lia.id, ana(w));
    await update(COLLECTIONS.partnerFiles, gone, { status: "lixeira" } as never);
    expect(await run(id)).toMatchObject({ sent: 0, failed: 3 });
    expect((await itemsOf(id)).map((i) => [i.clientName, i.state, i.error])).toEqual([
      ["Clínica Vida", "falhou", "A conversa com este contato foi excluída."],
      ["Oficina Boa Vista", "falhou", "O arquivo foi excluído do DriveInter."],
      ["Padaria Central", "falhou", "Marcado para não receber em lote."],
    ]);
    expect(await batchNow(id)).toMatchObject({ status: "pronto", failed: 3 });
    expect(sentMessages()).toEqual([]);
    expect(await messagesOf(beto)).toEqual([]);
  });
});

describe("quando a Meta não aceita", () => {
  it("problema da conta para tudo, avisa quem mandou e o responsável, e continua depois de resolvido", async () => {
    const { w, chat } = await talking(3);
    metaSays("/messages", refusal(131042));
    const id = await send(w);
    expect(await run(id)).toMatchObject({ sent: 0 });
    expect(await batchNow(id)).toMatchObject({ status: "parado", reason: expect.stringContaining("Falta acertar a forma de pagamento"), failed: 0 });
    // A recusada voltou para a fila e não deixou mensagem na conversa.
    expect([await states(id), await messagesOf(chat)]).toEqual([["fila", "fila", "fila"], []]);
    expect((await noticesOf(w, "envio_parado")).map((n) => [n.partnerUserId, n.title, n.href])).toEqual([
      [w.ana.id, "O envio “Guias de novembro” parou", `/portal-contador/conversas/envios/${id}`],
      [w.bruno.id, "O envio “Guias de novembro” parou", `/portal-contador/conversas/envios/${id}`],
    ]);
    await run();
    expect(await states(id)).toEqual(["fila", "fila", "fila"]);
    fakeMeta();
    await resumeBatch(w.id, id);
    expect(await run(id)).toMatchObject({ sent: 3 });
    expect(await batchNow(id)).toMatchObject({ status: "pronto", sent: 3 });
  });

  it("cinco seguidas que não vão param o envio", async () => {
    const { w } = await talking(7);
    metaSays("/messages", refusal(131026));
    const id = await send(w);
    await run(id);
    expect(await batchNow(id)).toMatchObject({ status: "parado", failed: 5, reason: "5 mensagens seguidas não foram. A última: Este número não recebe WhatsApp, ou bloqueou o escritório." });
    expect((await states(id)).filter((s) => s === "fila")).toHaveLength(2);
  });

  it("rápido demais: a mensagem volta para a fila e espera, sem virar falha", async () => {
    const { w, chat } = await talking(1);
    metaSays("/messages", refusal(130429), true);
    const id = await send(w);
    expect(await run(id, 5)).toMatchObject({ sent: 0, failed: 0 });
    const waiting = await batchNow(id);
    expect(waiting).toMatchObject({ status: "enviando", failed: 0 });
    expect([waiting.leaseUntil, Date.parse(waiting.nextAt) > Date.now(), await states(id), await messagesOf(chat)]).toEqual([undefined, true, ["fila"], []]);
    await setBatch(id, { nextAt: ago(1) });
    await run();
    expect(await itemsOf(id)).toMatchObject([{ state: "enviada", tries: 2 }]);
  });

  it("sem resposta fica sem confirmação e nunca se repete; o aviso que chega depois acerta", async () => {
    const { w, chat } = await talking(1);
    metaSays("/messages", "sem resposta");
    const id = await send(w);
    await run(id);
    expect(await batchNow(id)).toMatchObject({ status: "pronto", sent: 0, failed: 0 });
    expect(await states(id)).toEqual(["incerta"]);
    await expect(retryFailed(w.id, id)).rejects.toThrow("Nenhuma mensagem deste envio falhou");
    const [m] = await messagesOf(chat);
    await status(w, "wamid.tardio", "delivered", { biz_opaque_callback_data: m.id });
    expect([await batchNow(id), await states(id)]).toMatchObject([{ sent: 1, delivered: 1 }, ["entregue"]]);
  });

  it("a recusa da conta que chega depois também para o que falta", async () => {
    const { w, chat } = await talking(2);
    const id = await send(w);
    await run(id);
    await setBatch(id, { status: "enviando" });
    const [m] = await messagesOf(chat);
    await status(w, m.wamid!, "failed", { errors: [{ code: 131042, title: "pagamento" }] });
    expect(await batchNow(id)).toMatchObject({ status: "parado", sent: 1, failed: 1 });
    // O arquivo dela volta a ficar por mandar.
    expect((await fileOf(m.file!.id!)).wa).toBeUndefined();
  });

  it("mandar de novo leva só as que não foram, e troca a mensagem que falhou", async () => {
    const { w, chat } = await talking(2);
    metaSays("/messages", refusal(131026), true);
    const id = await send(w);
    await run(id);
    expect(await batchNow(id)).toMatchObject({ status: "pronto", sent: 1, failed: 1 });
    expect(await retryFailed(w.id, id)).toEqual({ count: 1 });
    expect(await batchNow(id)).toMatchObject({ status: "agendado", failed: 0 });
    await run(id);
    expect(await batchNow(id)).toMatchObject({ status: "pronto", sent: 2, failed: 0 });
    expect((await messagesOf(chat)).map((m) => m.state)).toEqual(["enviada", "enviada"]);
  });

  it("avisa das que não foram uma vez, dez minutos depois de terminar", async () => {
    const { w } = await talking(2);
    metaSays("/messages", refusal(131026));
    const id = await send(w);
    await run(id);
    const ended = Date.parse((await batchNow(id)).finishedAt!);
    await tellFailures(new Date(ended + 5 * 60_000));
    expect(await noticesOf(w, "envio_parado")).toEqual([]);
    await tellFailures(new Date(ended + 11 * 60_000));
    await tellFailures(new Date(ended + 16 * 60_000));
    expect((await noticesOf(w, "envio_parado")).map((n) => n.title)).toEqual(["2 mensagens do envio “Guias de novembro” não foram", "2 mensagens do envio “Guias de novembro” não foram"]);
  });

  it("número caído ou desligado para o envio com o motivo", async () => {
    const { w } = await talking(1);
    const id = await send(w);
    await update(COLLECTIONS.partnerChatChannels, w.channel.id, { status: "caiu" } as never);
    await run(id);
    expect(await batchNow(id)).toMatchObject({ status: "parado", reason: "O número do escritório não está ligado no ConnectInter." });
    await expect(resumeBatch(w.id, id)).rejects.toThrow("Este número não está ligado");
  });
});

describe("cancelar", () => {
  it("o que estava na fila não sai, e o que já foi fica", async () => {
    const { w } = await talking(3);
    const id = await send(w);
    // Alguém cancela enquanto a primeira está saindo.
    let canceling: Promise<void> | undefined;
    metaSays("/messages", () => {
      canceling ??= cancelBatch(w.id, id, w.ana);
      return { json: { messages: [{ id: `wamid.${id}.${++clicks}` }] } };
    });
    await run(id);
    await canceling;
    const batch = await batchNow(id);
    expect(batch).toMatchObject({ status: "cancelado", endedByName: "Ana", failed: 0 });
    expect(batch.leaseUntil).toBeUndefined();
    const left = await states(id);
    expect(left.filter((s) => s === "enviada")).toHaveLength(batch.sent);
    expect(left.filter((s) => s === "fila")).toEqual([]);
    expect(left).toContain("cancelada");
    await expect(cancelBatch(w.id, id, w.ana)).rejects.toThrow("Este envio já terminou");
    // As guias canceladas voltam a poder ser mandadas.
    expect((await review(w)).rows[0].docs).toHaveLength(left.filter((s) => s === "cancelada").length);
  });

  it("de outro escritório, o envio não existe", async () => {
    const [{ w }, other] = [await talking(1), await chatWorld()];
    const id = await send(w);
    for (const act of [() => cancelBatch(other.id, id, other.ana), () => resumeBatch(other.id, id), () => retryFailed(other.id, id)]) await expect(act()).rejects.toThrow("Envio não encontrado");
  });
});

describe("a resposta do cliente", () => {
  it("abre a conversa e chama quem cuida dele", async () => {
    const w = await chatWorld();
    await makeTemplate(w);
    await stored(w, { name: "DAS.pdf" });
    await run(await send(w));
    const joana = await chatWith(w, JOANA_AS_DIALED);
    expect(joana.status).toBe("encerrada");
    await receive(w, { id: `resp${++clicks}`, text: "Recebi, obrigada" });
    expect(await chatNow(joana)).toMatchObject({ status: "aberta", waitingSince: expect.any(String), unread: 1 });
    expect((await channelNow(w)).pulse).toBeTruthy();
  });
});
