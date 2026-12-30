/**
 * ConnectInter (seção 8.9) no banco: o envio em lote. A revisão, o pedido refeito no servidor, a rodada que manda, o limite
 * do dia, a parada, e o que fazer com o que não foi.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => Promise<unknown>) => void background.push(run()) }));
import { create, getById, list, update } from "@/server/db";
import { COLLECTIONS } from "@/domain/types";
import { usageId, type Chat } from "@/domain/partners/office-chat";
import { NOT_FOLLOWED, type ChatBatch, type ChatBatchItem } from "@/domain/partners/office-chat-batch";
import { docdb } from "@/server/docdb";
import { changeChat, deleteChat } from "@/server/partners/chat/organize";
import { sendMessage } from "@/server/partners/chat/send";
import { changeFiles } from "@/server/partners/drive";
import { cancelBatch, createBatch, resumeBatch, retryBatch, reviewBatch, runBatches, tellFailures, type BatchAsk, type BatchOrder, type BatchReview } from "@/server/partners/chat/batches";
import { FULL, TEAM, driveFile, fileOf, ownFolders, removeWorlds, restoreOutside } from "./client-app-world";
import { ana, background, bruno, channelNow, chatWith, chatWorld, chatsOf, fakeMeta, linesOf, makeChat, makeTemplate, messagesOf, metaSays, noticesOf, onTuesday, receive, refusal, sentMessages, status, stored, usageOf, type ChatWorld } from "./chat-world";

beforeEach(fakeMeta);
afterEach(() => {
  vi.useRealTimers();
  return restoreOutside();
});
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
/** Marcado para depois, e chegou a hora. */
const runLater = (id: string) => setBatch(id, { nextAt: ago(1) }).then(() => run(id));
const dialed = () => sentMessages().map((m) => m.to);
/** Na sexta às 15h (São Paulo) o cliente escreveu; às 20h30 o escritório manda para segunda às 8h. */
const FRIDAY = { wrote: "2026-12-11T18:00:00.000Z", asks: new Date("2026-12-11T23:30:00.000Z") };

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
    expect(r.rows.map((row) => [row.clientName, row.contacts.map((c) => [c.name, c.phone, c.openUntil]), row.docs.map((d) => d.title)])).toEqual([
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

  it("diz o que já se gastou e o limite do número", async () => {
    const w = await chatWorld();
    const t = await makeTemplate(w);
    const saturday = new Date("2026-12-12T15:00:00Z");
    await update(COLLECTIONS.partnerChatChannels, w.channel.id, { health: { at: ago(1), sends: "sim", problems: [], dailyLimit: 2000 } } as never);
    await create(COLLECTIONS.partnerChatUsage, { officeId: w.id, channelId: w.channel.id, month: "2026-12", billed: { gratis: 940 } } as never, usageId(w.channel.id, saturday));
    await makeChat(w, { templateAt: "2026-12-12T10:00:00.000Z" });
    await makeChat(w, { templateAt: "2026-12-10T10:00:00.000Z" });
    expect(await review(w, {}, bruno(w), saturday)).toMatchObject({ model: { id: t.id }, limit: 2000, usedToday: 1, freeUsed: 940 });
  });

  it("o que está em pasta reservada não vai em lote, nem pelo responsável: a equipe inteira acompanha o envio", async () => {
    const w = await chatWorld();
    await ownFolders(w);
    const id = await driveFile(w, { folder: "f_socios", name: "Retirada.pdf" });
    await expect(review(w, { from: { folder: "f_socios", competence: "2026-11" } })).rejects.toThrow("Escolha a pasta e o mês");
    // Para a equipe, ele nem existe.
    expect(await review(w, { from: { fileIds: [id] } })).toMatchObject({ rows: [], skipped: [] });
    expect(await review(w, { from: { fileIds: [id] }, forced: [id] }, ana(w))).toMatchObject({ rows: [], skipped: [{ id, client: "Padaria Central", reason: "Está numa pasta reservada. Mande pela conversa." }] });
  });

  it("quem o responsável escolheu, quem foi desligado do cliente e quem não acompanha a pasta: não vai para outro sem avisar", async () => {
    const w = await chatWorld();
    await makeTemplate(w);
    await stored(w, { name: "DAS 11-2026.pdf" });
    const partner = await makeChat(w, { profileName: "Sócio", linked: [w.padaria], receives: [w.padaria], reserved: true });
    expect((await review(w, {}, ana(w))).rows[0].contacts[0].name).toBe("Sócio");
    const team = await review(w);
    expect([team.rows, team.skipped.map((s) => s.reason), JSON.stringify(team).includes("Sócio")]).toEqual([[], ["Quem recebe por este cliente está numa conversa reservada. Só o responsável manda."], false]);
    // Mesmo pedindo o telefone do cadastro direto, sem passar pela revisão.
    const mine = await review(w, {}, ana(w));
    const main = { ...linesOf("documentos", mine.rows)[0], contact: mine.rows[0].contacts[1].key };
    await expect(createBatch(w.id, orderOf(w, mine, { lines: [main] }), bruno(w))).rejects.toThrow("Quem recebe por este cliente está numa conversa reservada");
    expect((await chatNow(partner)).receives).toEqual([w.padaria]);

    await deleteChat(w.id, partner.id, ana(w));
    const joana = await makeChat(w, { phone: JOANA_AS_DIALED });
    await changeChat(w.id, joana.id, { kind: "cliente", clientId: w.padaria, on: false }, bruno(w));
    expect((await review(w)).skipped.map((s) => s.reason)).toEqual(["O telefone do cadastro foi desligado deste cliente na conversa."]);

    await create(COLLECTIONS.partnerAppPeople, { officeId: w.id, name: "Recepção", email: "recepcao@clinica.example", phone: "(88) 97777-0000", clientIds: [w.clinica], folders: ["fiscal"], status: "ativo" } as never);
    const payroll = await stored(w, { name: "Folha.pdf", clientId: w.clinica, folder: "pessoal" });
    const from = { folder: "pessoal", competence: "2026-11" };
    expect(await review(w, { from })).toMatchObject({ rows: [], skipped: [{ id: payroll, reason: NOT_FOLLOWED, canForce: true }] });
    expect((await review(w, { from, forced: [payroll] })).rows[0].contacts[0].name).toBe("Recepção");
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
    await refused(good).toThrow("Padaria Central: Marcado para não receber em lote.");
    await update(COLLECTIONS.partnerChats, chat.id, { noBatch: false, lastInboundAt: ago(2000) } as never);
    await refused(good).toThrow("o modelo ainda não foi aprovado");
    await makeTemplate(w);
    await update(COLLECTIONS.partnerFiles, files[0], { name: "Guia 1.xlsx" } as never);
    await refused({ ...(await order()) }).toThrow("só leva PDF");
    await ownFolders(w);
    await update(COLLECTIONS.partnerFiles, files[0], { name: "Guia 1.pdf", folder: "f_socios" } as never);
    await expect(createBatch(w.id, { ...good, requestId: `r${++clicks}` }, ana(w))).rejects.toThrow("Está numa pasta reservada");
    await refused(good).toThrow("um dos arquivos foi excluído ou mudou de cliente");
    await update(COLLECTIONS.partnerFiles, files[0], { status: "lixeira", folder: "fiscal" } as never);
    await refused(good).toThrow("O arquivo foi excluído");
    await update(COLLECTIONS.partnerOfficeClients, w.padaria, { status: "inativo" } as never);
    await refused(good).toThrow("um dos clientes foi excluído ou está inativo");
    // Nenhuma das recusas deixou nada para trás.
    expect(await list(COLLECTIONS.partnerChatBatches, { where: [["officeId", "==", w.id]] })).toEqual([]);
  });

  it("o clique repetido com outro conteúdo não faz outro envio, e diz que vale o primeiro", async () => {
    const { w } = await talking(2);
    const order = orderOf(w, await review(w));
    const { id } = await createBatch(w.id, order, bruno(w));
    const [line] = order.lines;
    const less = { ...order, lines: [{ ...line, docs: line.docs!.slice(1) }] };
    expect([await createBatch(w.id, less, bruno(w)), await createBatch(w.id, order, bruno(w))]).toEqual([{ id, changed: true }, { id }]);
    expect(await itemsOf(id)).toHaveLength(2);
  });

  it("marcado para depois, vale a hora em que sai: sem modelo aprovado ou com planilha, é recusado na hora", async () => {
    const { w, chat, files } = await talking(1);
    await update(COLLECTIONS.partnerChats, chat.id, { lastInboundAt: FRIDAY.wrote } as never);
    const order = async () => orderOf(w, await review(w, {}, bruno(w), FRIDAY.asks), { later: true });
    await expect(createBatch(w.id, await order(), bruno(w), FRIDAY.asks)).rejects.toThrow("Joana: Na hora de sair já terão passado 24 horas da última mensagem do cliente, e o modelo ainda não foi aprovado.");
    // Agora, dentro das 24 horas, ainda daria.
    await cancelBatch(w.id, (await createBatch(w.id, { ...(await order()), later: false }, bruno(w), FRIDAY.asks)).id, w.bruno);
    await makeTemplate(w);
    await update(COLLECTIONS.partnerFiles, files[0], { name: "Faturamento.xlsx" } as never);
    await expect(createBatch(w.id, await order(), bruno(w), FRIDAY.asks)).rejects.toThrow("aí o WhatsApp só leva PDF");
    await update(COLLECTIONS.partnerFiles, files[0], { name: "Guia 1.pdf" } as never);
    const { id } = await createBatch(w.id, await order(), bruno(w), FRIDAY.asks);
    expect(await batchNow(id)).toMatchObject({ status: "agendado", nextAt: "2026-12-14T11:00:00.000Z", category: "utilidade" });
  });

  it("título cortado no meio de um emoji não derruba o envio", async () => {
    const { w } = await talking(1);
    const r = await review(w);
    const [line] = linesOf("documentos", r.rows);
    const title = `${"a".repeat(79)}🎉`;
    const { id } = await createBatch(w.id, orderOf(w, r, { title, lines: [{ ...line, docs: [{ ...line.docs![0], title: `${"b".repeat(119)}🎉` }] }] }), bruno(w));
    expect([(await batchNow(id)).title, (await itemsOf(id))[0].title]).toEqual(["a".repeat(79), "b".repeat(119)]);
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
    onTuesday();
    const { w } = await talking(1);
    const id = await send(w, { later: true });
    expect(await batchNow(id)).toMatchObject({ status: "agendado", nextAt: "2026-12-16T11:00:00.000Z" });
    await run();
    expect(await run(id)).toMatchObject({ batches: 0 });
    expect(await states(id)).toEqual(["fila"]);
    await resumeBatch(w.id, id);
    expect(await run(id)).toMatchObject({ sent: 1 });
    await expect(resumeBatch(w.id, id)).rejects.toThrow("não está parado");
  });

  it("duas rodadas ao mesmo tempo não mandam em dobro", async () => {
    // A rodada geral pega a fila de todos: o que outros testes deixaram sai antes, para não entrar na conta.
    await run();
    fakeMeta();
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

  it("no dia seguinte, quem ficou sai conforme o limite abre, e não só um dia depois", async () => {
    const w = await chatWorld();
    await makeTemplate(w);
    await update(COLLECTIONS.partnerChatChannels, w.channel.id, { health: { at: "2026-12-22T12:00:00.000Z", sends: "sim", problems: [], dailyLimit: 10 } } as never);
    // Terça, 22/12: nove pessoas entre 9h04 e 9h08, uma a cada 30 segundos. Com a folga da casa, é o limite do dia.
    const start = Date.parse("2026-12-22T12:04:10Z");
    for (let i = 0; i < 9; i++) await makeChat(w, { templateAt: new Date(start + i * 30_000).toISOString(), lastInboundAt: "2026-12-01T12:00:00.000Z" });
    for (const [i, id] of [w.padaria, w.oficina, w.clinica].entries()) {
      await update(COLLECTIONS.partnerOfficeClients, id, { phone: `(88) 98888-000${i}` } as never);
      await stored(w, { name: `DAS ${i}.pdf`, clientId: id });
    }
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T12:09:00Z") });
    const id = await send(w);
    await run(id);
    expect(await batchNow(id)).toMatchObject({ status: "agendado", sent: 0, nextAt: "2026-12-23T12:04:10.000Z" });
    // Quarta, a rotina de cinco em cinco minutos.
    const sent = async (time: string) => {
      vi.setSystemTime(new Date(`2026-12-23T${time}:00Z`));
      await run();
      return (await batchNow(id)).sent;
    };
    expect([await sent("12:00"), await sent("12:05"), await sent("12:10")]).toEqual([0, 2, 3]);
    expect((await batchNow(id)).status).toBe("pronto");
  });

  it("o limite que abre à noite espera a manhã", async () => {
    const w = await chatWorld();
    await makeTemplate(w);
    await update(COLLECTIONS.partnerChatChannels, w.channel.id, { health: { at: "2026-12-22T12:00:00.000Z", sends: "sim", problems: [], dailyLimit: 2 } } as never);
    await makeChat(w, { templateAt: "2026-12-22T23:40:00.000Z", lastInboundAt: "2026-12-01T12:00:00.000Z" });
    await stored(w, { name: "DAS.pdf" });
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T14:00:00Z") });
    const id = await send(w);
    await run(id);
    expect(await batchNow(id)).toMatchObject({ status: "agendado", nextAt: "2026-12-24T11:00:00.000Z" });
  });

  it("o que muda entre a revisão e a hora de sair é conferido de novo: nada vai ao cliente errado, nem duas vezes", async () => {
    const w = await chatWorld();
    await ownFolders(w);
    await makeTemplate(w);
    const people = await Promise.all(["Um", "Dois", "Três", "Quatro", "Cinco", "Seis", "Sete"].map(async (name, i) => {
      const client = `${w.id}__c${i}`;
      await create(COLLECTIONS.partnerOfficeClients, { officeId: w.id, document: `0000000000${i}`, status: "ativo", source: "manual", tradeName: `Cliente ${i}`, contactName: name, phone: `(88) 98888-000${i}` } as never, client);
      return { client, file: await stored(w, { name: `Guia ${i}.pdf`, clientId: client }) };
    }));
    const chosen = await makeChat(w, { profileName: "Antigo sócio", linked: [people[5].client], receives: [people[5].client] });
    const id = await send(w, { later: true });
    await changeFiles(w.id, [people[0].file], { kind: "mover", clientId: w.padaria }, w.bruno, TEAM);
    await changeFiles(w.id, [people[1].file], { kind: "mover", folder: "f_socios" }, w.ana, FULL);
    await changeFiles(w.id, [people[2].file], { kind: "mover", folder: "contabil" }, w.ana, FULL);
    await update(COLLECTIONS.partnerOfficeClients, people[3].client, { status: "inativo" } as never);
    await update(COLLECTIONS.partnerOfficeClients, people[4].client, { phone: "(88) 97777-2222" } as never);
    await changeChat(w.id, chosen.id, { kind: "cliente", clientId: people[5].client, on: false }, ana(w));
    // Este, alguém mandou à mão pela conversa.
    const byHand = await makeChat(w, { phone: "5588988880006" });
    await sendMessage(w.id, { chatId: byHand.id, requestId: `mao${w.id}`, driveFileId: people[6].file }, bruno(w));
    await runLater(id);
    if ((await batchNow(id)).status === "parado") await resumeBatch(w.id, id).then(() => run(id));
    expect(Object.fromEntries((await itemsOf(id)).map((i) => [i.clientName, i.error ?? i.state]))).toEqual({
      "Cliente 0": "O arquivo mudou de cliente no DriveInter. Faça outro envio.",
      "Cliente 1": "Está numa pasta reservada. Mande pela conversa.",
      // Mudar para outra pasta da equipe não impede.
      "Cliente 2": "enviada",
      "Cliente 3": "O cliente foi excluído ou está inativo.",
      "Cliente 4": "O contato deste cliente mudou depois da revisão. Faça outro envio.",
      "Cliente 5": "O contato deste cliente mudou depois da revisão. Faça outro envio.",
      "Cliente 6": "Este arquivo já foi pelo WhatsApp depois da revisão.",
    });
    expect(dialed()).toEqual(["5588988880006", "5588988880002"]);
  });

  it("aviso para duas empresas do mesmo dono: vai enquanto uma delas estiver ativa", async () => {
    onTuesday();
    const w = await chatWorld();
    await makeChat(w, { phone: JOANA_AS_DIALED });
    const order = async () => createBatch(w.id, orderOf(w, await review(w, { kind: "aviso" }), { kind: "aviso", typed: [null, "Fechado dia 24."], later: true }), bruno(w));
    const [a, b] = [await order(), await order()];
    await update(COLLECTIONS.partnerOfficeClients, w.oficina, { status: "inativo" } as never);
    expect(await runLater(a.id)).toMatchObject({ sent: 1 });
    await update(COLLECTIONS.partnerOfficeClients, w.padaria, { status: "inativo" } as never);
    expect(await runLater(b.id)).toMatchObject({ sent: 0, failed: 1 });
  });

  it("modelo que ganhou um campo na Meta para o envio com o que fazer; o que virou divulgação para uma vez, com o preço", async () => {
    const w = await chatWorld();
    const t = await makeTemplate(w);
    await stored(w, { name: "DAS.pdf" });
    const id = await send(w, { later: true });
    const change = (data: object) => update(COLLECTIONS.partnerChatTemplates, t.id, data as never);
    await change({ fields: [...t.fields, { key: "livre", label: "Campo 3" }] });
    await runLater(id);
    expect(await batchNow(id)).toMatchObject({ status: "parado", reason: "O modelo “Documento” mudou na Meta depois da revisão. Cancele este envio e faça outro." });
    await change({ fields: t.fields, category: "divulgacao" });
    await resumeBatch(w.id, id);
    await run(id);
    expect(await batchNow(id)).toMatchObject({ status: "parado", reason: "A Meta passou o modelo “Documento” para divulgação: cada mensagem custa R$ 0,32, em vez de R$ 0,035. Continue para mandar assim mesmo, ou cancele." });
    expect(sentMessages()).toEqual([]);
    await resumeBatch(w.id, id);
    expect(await run(id)).toMatchObject({ sent: 1 });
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
    expect(await batchNow(id)).toMatchObject({ status: "pronto", sent: 0, failed: 0, unsure: 1 });
    expect(await states(id)).toEqual(["incerta"]);
    await expect(retryBatch(w.id, id)).rejects.toThrow("Nenhuma mensagem deste envio falhou");
    // Numa revisão nova, o arquivo aparece com o aviso, e só vai se a pessoa quiser.
    expect(await review(w)).toMatchObject({ rows: [], already: 0, skipped: [{ reason: expect.stringContaining("sem confirmação: pode ter chegado"), canForce: true }] });
    const [m] = await messagesOf(chat);
    await status(w, "wamid.tardio", "delivered", { biz_opaque_callback_data: m.id });
    expect([await batchNow(id), await states(id)]).toMatchObject([{ sent: 1, delivered: 1, unsure: 0 }, ["entregue"]]);
    expect((await fileOf(m.file!.id!)).wa).toMatchObject({ messageId: m.id });
    expect((await review(w)).already).toBe(1);
  });

  it("as sem confirmação voltam só a pedido; a antiga fica na conversa e, se confirmar depois, não mexe na nova", async () => {
    const { w, chat, files } = await talking(1);
    metaSays("/messages", "sem resposta", true);
    const id = await send(w);
    await run(id);
    const [old] = await messagesOf(chat);
    expect(await retryBatch(w.id, id, "incerta")).toEqual({ count: 1 });
    expect(await batchNow(id)).toMatchObject({ status: "agendado", unsure: 0 });
    expect(await run(id)).toMatchObject({ sent: 1 });
    const [item] = await itemsOf(id);
    expect([item.state, (await messagesOf(chat)).map((m) => m.state).sort()]).toEqual(["enviada", ["enviada", "incerta"]]);
    await status(w, "wamid.velha", "read", { biz_opaque_callback_data: old.id });
    expect([await batchNow(id), await states(id), (await fileOf(files[0])).wa?.messageId]).toMatchObject([{ sent: 1, read: 0, unsure: 0 }, ["enviada"], item.messageId]);
    await expect(retryBatch(w.id, id, "incerta")).rejects.toThrow("Nenhuma mensagem deste envio está sem confirmação");
  });

  it("confirmada depois de o arquivo mudar de cliente: fica no histórico, e o cliente certo continua esperando", async () => {
    const { w, chat, files } = await talking(1);
    metaSays("/messages", "sem resposta", true);
    await run(await send(w));
    await changeFiles(w.id, files, { kind: "mover", clientId: w.oficina }, w.bruno, TEAM);
    const [m] = await messagesOf(chat);
    await status(w, "wamid.tarde", "delivered", { biz_opaque_callback_data: m.id });
    const file = await fileOf(files[0]);
    expect([file.wa, file.log.at(-1)?.text]).toEqual([undefined, "Confirmou que foi para Joana"]);
    expect((await review(w)).rows.map((r) => r.clientName)).toEqual(["Oficina Boa Vista"]);
  });

  it("a Meta fora do ar no meio das guias: quem mandou fica sabendo de quem pode ter ficado sem", async () => {
    const { w } = await talking(7);
    metaSays("/messages", "sem resposta");
    const id = await send(w);
    await run(id);
    expect(await batchNow(id)).toMatchObject({ status: "parado", unsure: 5, failed: 0, reason: "5 mensagens seguidas não foram. A última: o WhatsApp não respondeu, e ela pode ter chegado." });
    fakeMeta();
    await resumeBatch(w.id, id);
    await run(id);
    const { finishedAt } = await batchNow(id);
    await tellFailures(new Date(Date.parse(finishedAt!) + 11 * 60_000));
    const [told] = (await noticesOf(w, "envio_parado")).filter((n) => n.title.includes("sem confirmação"));
    expect(told).toMatchObject({ title: "5 mensagens do envio “Guias de novembro” estão sem confirmação", body: "A Meta não respondeu, e podem ter chegado: confira antes de repetir." });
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
    expect(await retryBatch(w.id, id)).toEqual({ count: 1 });
    expect(await batchNow(id)).toMatchObject({ status: "agendado", failed: 0 });
    await run(id);
    expect(await batchNow(id)).toMatchObject({ status: "pronto", sent: 2, failed: 0 });
    expect((await messagesOf(chat)).map((m) => m.state)).toEqual(["enviada", "enviada"]);
  });

  it("mandar de novo não leva ao cliente errado nem repete o que já foi em outro envio", async () => {
    const { w, files } = await talking(2);
    metaSays("/messages", refusal(131026));
    const id = await send(w);
    await run(id);
    fakeMeta();
    await changeFiles(w.id, [files[0]], { kind: "mover", clientId: w.clinica }, w.bruno, TEAM);
    await run(await send(w));
    expect(sentMessages()).toHaveLength(1);
    await retryBatch(w.id, id);
    expect(await run(id)).toMatchObject({ sent: 0, failed: 2 });
    expect((await itemsOf(id)).map((i) => i.error)).toEqual(["O arquivo mudou de cliente no DriveInter. Faça outro envio.", "Este arquivo já foi pelo WhatsApp depois da revisão."]);
    expect(sentMessages()).toHaveLength(1);
  });

  it("mandar de novo na hora em que o envio termina: a que voltou para a fila não fica para trás", async () => {
    const { w } = await talking(1);
    metaSays("/messages", refusal(131026), true);
    const id = await send(w);
    const real = docdb.runTransaction.bind(docdb);
    let clicked = false;
    // O clique entra logo antes da transação que fecharia o envio.
    const spy = vi.spyOn(docdb, "runTransaction").mockImplementation((async (work: Parameters<typeof real>[0]) => {
      if (!clicked && (await batchNow(id)).failed === 1) {
        clicked = true;
        await retryBatch(w.id, id);
      }
      return real(work);
    }) as typeof docdb.runTransaction);
    await run(id);
    spy.mockRestore();
    expect([clicked, await batchNow(id), await states(id)]).toMatchObject([true, { status: "enviando" }, ["fila"]]);
    expect(await runLater(id)).toMatchObject({ sent: 1 });
    expect((await batchNow(id)).status).toBe("pronto");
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
    const told = async () => (await noticesOf(w, "envio_parado")).map((n) => n.title);
    expect(await told()).toEqual(["2 mensagens do envio “Guias de novembro” não foram", "2 mensagens do envio “Guias de novembro” não foram"]);
    // Mandadas de novo, e de novo não foram: quem mandou é avisado outra vez.
    await retryBatch(w.id, id);
    await run(id);
    await tellFailures(new Date(Date.parse((await batchNow(id)).finishedAt!) + 11 * 60_000));
    expect(await told()).toHaveLength(4);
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

  it("cancelado com uma mensagem no ar, que a Meta recusa: ela não volta para a fila, e o arquivo pode ir em outro envio", async () => {
    const { w } = await talking(1);
    const id = await send(w);
    metaSays("/messages", refusal(131042), true);
    const real = fetch;
    let canceled = false;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url.endsWith("/messages") && !canceled) {
        canceled = true;
        await cancelBatch(w.id, id, w.bruno);
      }
      return real(url, init);
    });
    await run(id);
    expect([(await batchNow(id)).status, await states(id), (await review(w)).rows.length]).toEqual(["cancelado", ["cancelada"], 1]);
  });

  it("de outro escritório, o envio não existe", async () => {
    const [{ w }, other] = [await talking(1), await chatWorld()];
    const id = await send(w);
    for (const act of [() => cancelBatch(other.id, id, other.ana), () => resumeBatch(other.id, id), () => retryBatch(other.id, id)]) await expect(act()).rejects.toThrow("Envio não encontrado");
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
