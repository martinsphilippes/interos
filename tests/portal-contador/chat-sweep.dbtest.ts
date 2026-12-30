/**
 * ConnectInter (seção 8.9) no banco: a rotina de cada cinco minutos. Quem espera resposta, o que a Meta não respondeu, como
 * estão os números, e a rota que o agendador chama.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => Promise<unknown>) => void background.push(run()) }));
import { NextRequest } from "next/server";
import { GET } from "@/app/api/cron/conversas/route";
import { create, getById, remove, update } from "@/server/db";
import { COLLECTIONS } from "@/domain/types";
import type { Chat, ChatMessage, ChatSettings } from "@/domain/partners/office-chat";
import type { ChatBatch } from "@/domain/partners/office-chat-batch";
import { membershipId } from "@/domain/partners/types";
import { createBatch, reviewBatch } from "@/server/partners/chat/batches";
import { makePersonal } from "@/server/partners/chat/organize";
import { messageRef, newMessage, stableId } from "@/server/partners/chat/store";
import { runChatSweep, settleUnanswered, sweepChannels, warnWaiting } from "@/server/partners/chat/sweep";
import { removeWorlds, restoreOutside } from "./client-app-world";
import { ana, background, bruno, channelNow, chatWorld, chatsOf, fakeMeta, linesOf, linkNumber, makeChat, makeTemplate, messagesOf, meta, metaSays, noticesOf, receive, refusal, sentMessages, settings, stored, type ChatWorld } from "./chat-world";

beforeEach(fakeMeta);
afterEach(restoreOutside);
afterAll(removeWorlds);

/** Quinta-feira, meio-dia em Brasília. */
const NOON = new Date("2026-12-10T15:00:00Z");
const before = (minutes: number, from = NOON) => new Date(from.getTime() - minutes * 60_000).toISOString();
const waiting = (w: ChatWorld, minutes: number, data: Partial<Chat> = {}) => makeChat(w, { waitingSince: before(minutes), lastInboundAt: before(minutes), ...data });
const warnings = async (w: ChatWorld) => (await noticesOf(w, "conversa_esperando")).map((n) => [n.partnerUserId, n.title, n.body, n.href]);
const PAGE = "/portal-contador/conversas";

describe("quem espera resposta", () => {
  it("avisa quem cuida, uma vez por espera", async () => {
    const w = await chatWorld();
    const chat = await waiting(w, 90, { assigneeId: w.bruno.id });
    await waiting(w, 20, { assigneeId: w.bruno.id });
    await warnWaiting(NOON);
    await warnWaiting(new Date(NOON.getTime() + 5 * 60_000));
    expect(await warnings(w)).toEqual([[w.bruno.id, "Joana espera resposta há 1 h", undefined, `${PAGE}?conversa=${chat.id}`]]);
    // Respondida e perguntada de novo, é outra espera.
    await update(COLLECTIONS.partnerChats, chat.id, { waitingSince: before(-60) } as never);
    await warnWaiting(new Date(NOON.getTime() + 180 * 60_000));
    expect((await warnings(w)).filter(([, title]) => title === "Joana espera resposta há 2 h" || String(title).startsWith("2 conversas"))).toHaveLength(1);
  });

  it("sem dono, ou com quem já saiu, avisa o responsável; várias juntas viram um aviso", async () => {
    const w = await chatWorld();
    await waiting(w, 90, { assigneeId: "quem-ja-saiu", profileName: "Lia" });
    await waiting(w, 150, { profileName: "Beto" });
    await waiting(w, 400, { reserved: true, assigneeId: w.ana.id, profileName: "Rui" });
    await warnWaiting(NOON);
    expect((await warnings(w)).sort((a, b) => String(a[1]).localeCompare(String(b[1])))).toEqual([
      [w.ana.id, "2 conversas esperam resposta", "A mais antiga espera há 2 h. Ninguém está cuidando destas conversas.", `${PAGE}?aba=livres`],
      [w.ana.id, "Rui espera resposta há 6 h", undefined, expect.stringContaining("?conversa=")],
    ]);
  });

  it("a conversa reservada só avisa quem a vê, mesmo que quem cuidava tenha mudado de função", async () => {
    const w = await chatWorld();
    await waiting(w, 120, { reserved: true, profileName: "Marcos", assigneeId: w.ana.id });
    const turn = (id: string, role: string) => update(COLLECTIONS.partnerMemberships, membershipId(w.id, id), { role } as never);
    await turn(w.carla.id, "responsavel");
    await turn(w.ana.id, "operador");
    await warnWaiting(NOON);
    expect((await warnings(w)).map(([who, title]) => [who, title])).toEqual([[w.carla.id, "Marcos espera resposta há 2 h"]]);
  });

  it("a reservada que se junta com a que a equipe cuidava passa a ser de quem a via", async () => {
    const w = await chatWorld();
    await settings(w, { hours: Array.from({ length: 7 }, () => ({ from: "00:00", to: "23:59" })) });
    const quiet = { waitingSince: undefined, unread: undefined };
    const team = await makeChat(w, { ...quiet, assigneeId: w.bruno.id });
    await makeChat(w, { ...quiet, phone: undefined, userId: "BR.900", reserved: true, assigneeId: w.ana.id });
    await receive(w, { id: "junta", from: team.phone, userId: "BR.900", at: new Date(Date.now() - 200 * 60_000), text: "É sobre a separação" });
    expect((await chatsOf(w)).map((c) => [c.reserved, c.assigneeId])).toEqual([[true, w.ana.id]]);
    await warnWaiting(new Date());
    expect((await warnings(w)).map(([who]) => who)).toEqual([w.ana.id]);
  });

  it("o aviso de várias conversas não diz o nome de ninguém: ele fica se uma delas for apagada", async () => {
    const w = await chatWorld();
    const sister = await waiting(w, 180, { profileName: "Lúcia", assigneeId: w.bruno.id });
    await waiting(w, 120, { profileName: "Outro", assigneeId: w.bruno.id });
    await warnWaiting(NOON);
    await makePersonal(w.id, sister.id, ana(w));
    const left = await noticesOf(w, "conversa_esperando");
    expect(left).toHaveLength(1);
    expect(`${left[0].title} ${left[0].body}`).not.toContain("Lúcia");
  });

  it("só conta o horário de atendimento, no tempo que o escritório escolheu", async () => {
    const [w, off] = [await chatWorld(), await chatWorld()];
    await settings(off, { warnMinutes: 0 });
    await waiting(off, 600);
    // Escreveu ontem às 17h40: até hoje às 8h30 passaram 50 minutos de atendimento.
    await makeChat(w, { waitingSince: "2026-12-09T20:40:00.000Z" });
    await warnWaiting(new Date("2026-12-10T11:30:00Z"));
    expect(await warnings(w)).toEqual([]);
    await warnWaiting(new Date("2026-12-10T11:41:00Z"));
    expect(await warnings(w)).toHaveLength(1);
    expect(await warnings(off)).toEqual([]);
  });

  it("com o módulo desligado, ninguém é avisado", async () => {
    const w = await chatWorld();
    await waiting(w, 90);
    await update(COLLECTIONS.partnerOffices, w.id, { submodules: ["documentos"] } as never);
    await warnWaiting(NOON);
    expect(await warnings(w)).toEqual([]);
  });
});

describe("sem resposta da Meta", () => {
  it("a que ficou enviando há mais de quatro minutos vira sem confirmação", async () => {
    const w = await chatWorld();
    const chat = await makeChat(w);
    const now = new Date();
    for (const minutes of [5, 1]) {
      const at = before(minutes, now);
      const { id, ...data } = newMessage(chat, stableId(chat.id, String(minutes)), { at, from: "escritorio", kind: "texto", text: `há ${minutes}`, state: "enviando", byId: w.bruno.id, byName: "Bruno" }, at);
      await messageRef(id).set(data);
    }
    await settleUnanswered(now);
    expect((await messagesOf(chat)).map((m: ChatMessage) => [m.text, m.state])).toEqual([["há 5", "incerta"], ["há 1", "enviando"]]);
  });
});

describe("os números", () => {
  it("cada um de hora em hora, e os modelos uma vez por conta", async () => {
    const w = await chatWorld();
    const second = await linkNumber(w, { wabaId: w.wabaId });
    const recent = await linkNumber(w, { checkedAt: before(30) });
    await linkNumber(w, { status: "desligado" });
    await sweepChannels(NOON, Date.now() + 20_000);
    const asked = meta.calls.map((c) => c.path);
    expect(asked.filter((p) => p === w.numberId || p === second.numberId).sort()).toEqual([w.numberId, second.numberId].sort());
    expect(asked).not.toContain(recent.numberId);
    expect(asked.filter((p) => p === `${w.wabaId}/message_templates`)).toHaveLength(1);
    expect((await channelNow(w)).checkedAt).toBe(NOON.toISOString());
    meta.calls = [];
    await sweepChannels(new Date(NOON.getTime() + 5 * 60_000), Date.now() + 20_000);
    expect(meta.calls.map((c) => c.path)).not.toContain(w.numberId);
  });

  it("avisa uma semana antes de a chave da conta vencer", async () => {
    const w = await chatWorld();
    await update(COLLECTIONS.partnerChatChannels, w.channel.id, { accessUntil: "2026-12-15T12:00:00.000Z" } as never);
    await sweepChannels(NOON, Date.now() + 20_000);
    await sweepChannels(new Date(NOON.getTime() + 61 * 60_000), Date.now() + 20_000);
    expect((await noticesOf(w, "whatsapp_caiu")).map((n) => [n.partnerUserId, n.title])).toEqual([[w.ana.id, "O acesso ao WhatsApp (88) 3511-0000 vence em 15/12/2026"]]);
  });
});

describe("a rodada inteira", () => {
  const call = (headers: Record<string, string> = {}) => GET(new NextRequest("https://sistema.example/api/cron/conversas", { headers }));

  it("só o agendador entra, e sem as variáveis da Meta não faz nada", async () => {
    vi.stubEnv("CRON_SECRET", "segredo");
    expect((await call()).status).toBe(401);
    vi.stubEnv("CONNECTINTER_META_APP_ID", "");
    const res = await call({ authorization: "Bearer segredo" });
    expect([res.status, await res.json()]).toEqual([200, { ok: true, report: { steps: [] } }]);
  });

  it("faz todos os passos, e a falha de um não para os outros", async () => {
    const w = await chatWorld();
    await makeTemplate(w);
    await makeChat(w, { linked: [w.clinica], assigneeId: w.bruno.id });
    await stored(w, { name: "DARF.pdf", clientId: w.clinica });
    const r = await reviewBatch(w.id, { channelId: w.channel.id, kind: "documentos", from: { folder: "fiscal", competence: "2026-11" } }, bruno(w));
    const { id } = await createBatch(w.id, { requestId: "a", channelId: w.channel.id, kind: "documentos", title: "Guias", templateId: r.model.id, lines: linesOf("documentos", r.rows) }, bruno(w));
    // Um aviso guardado que ninguém consegue ler, e a Meta fora do ar para as consultas.
    await create(COLLECTIONS.partnerChatInbox, { raw: "não é json", receivedAt: before(10), leaseUntil: before(5), tries: 0 } as never, `${w.id}_ruim`);
    metaSays(w.numberId, refusal(2));
    const report = await runChatSweep(Date.now() + 20_000);
    expect(report.steps.map((s) => [s.name, s.ok]).sort()).toEqual([["arquivos", true], ["avisos", true], ["envios", true], ["espera", true], ["falhas-de-envio", true], ["numeros", true], ["sem-resposta", true]]);
    expect(await getById<ChatBatch>(COLLECTIONS.partnerChatBatches, id)).toMatchObject({ status: "pronto", sent: 1 });
    expect(sentMessages().length).toBeGreaterThan(0);
    expect(await getById(COLLECTIONS.partnerChatInbox, `${w.id}_ruim`)).toMatchObject({ tries: 1, error: expect.stringContaining("SyntaxError") });
    expect(await getById<ChatSettings>(COLLECTIONS.partnerChatSettings, w.id)).toBeNull();
    // A caixa de avisos é de todos os escritórios.
    await remove(COLLECTIONS.partnerChatInbox, `${w.id}_ruim`);
  });
});
