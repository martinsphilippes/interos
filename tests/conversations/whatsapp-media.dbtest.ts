/**
 * Arquivos e citações do WhatsApp no banco (npm run test:db), pelo webhook de verdade e com a Meta simulada (fetch):
 * foto recebida → baixada → aberta; falha → agendador; anexo enviado uma vez só; citação; aviso; outro número.
 */
import { createHash, createHmac } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const background: Promise<unknown>[] = [];
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (fn: () => Promise<unknown>) => void background.push(fn()) }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { NextRequest } from "next/server";
import { closeDocdb, docdb } from "@/server/docdb";
import { create, getById, list } from "@/server/db";
import { COLLECTIONS, type ChannelConnection, type ChannelEvent, type Communication, type Conversation, type CurrentUser, type User } from "@/domain/types";
import { GET, POST } from "@/app/api/webhooks/whatsapp/route";
import { inboundCommunicationId } from "@/server/conversations/inbound";
import { completeAttachment, downloadReceivedMedia, putAttachmentChunk, startAttachment, sweepReceivedMedia } from "@/server/conversations/media";
import { openConversationMedia } from "@/server/conversations/media-access";
import { sendConversationMessage } from "@/server/conversations/service";
import { buildThread, getConversationDetail } from "@/server/conversations/queries";
import { currentUserFor } from "@/server/auth/session";
import { getWhatsappSetup, pauseWhatsapp, saveWhatsappSetup } from "@/server/conversations/whatsapp-setup";
import { isWhatsappConnected } from "@/server/integrations/whatsapp-credentials";
import { readFileBytes } from "@/server/files/store";

const RUN = `wm${Date.now().toString(36)}`;
const PHONE = `5589${String(Date.now()).slice(-8)}`;
const OP = { id: `${RUN}_op`, name: "Operadora Mídia" };
const OUT = { id: `${RUN}_fora`, name: "Outra Pessoa" };
const PHOTO = new Uint8Array(3 * 1024 * 1024).map((_, i) => i % 251);
const wamid = (n: string) => `${RUN}.${n}`;

let downloadFails = false;
const sent: Record<string, unknown>[] = [];
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (url.startsWith("https://lookaside.fbsbx.com/")) return new Response(PHOTO);
  if (url.endsWith("/111/messages")) {
    sent.push(JSON.parse(String(init?.body)));
    return json({ messages: [{ id: wamid(`out${sent.length}`) }] });
  }
  if (url.endsWith("/111/media")) return json({ id: "up1" });
  if (downloadFails) return json({ error: { code: 1, message: "indisponível" } }, 500);
  return json({ url: "https://lookaside.fbsbx.com/x", mime_type: "image/jpeg", file_size: PHOTO.byteLength });
});

async function webhook(message: Record<string, unknown>, phoneNumberId = "111") {
  const raw = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: phoneNumberId }, messages: [{ from: PHONE, timestamp: String(Math.floor(Date.now() / 1000)), ...message }] } }] }] });
  const signature = `sha256=${createHmac("sha256", "segredo").update(raw).digest("hex")}`;
  const res = await POST(new NextRequest("https://interos.local/api/webhooks/whatsapp", { method: "POST", body: raw, headers: { "x-hub-signature-256": signature } }));
  expect(res.status).toBe(200);
  await Promise.all(background.splice(0));
}
const inbound = async (n: string) => (await getById<Communication>(COLLECTIONS.communications, inboundCommunicationId("whatsapp", wamid(n))))!;
const conversations = () => list<Conversation>(COLLECTIONS.conversations, { where: [["address", "==", PHONE]] });
const messagesOf = (id: string) => list<Communication>(COLLECTIONS.communications, { where: [["conversationId", "==", id]] });

let viewer: CurrentUser;
let outsider: CurrentUser;

beforeAll(async () => {
  vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "tok");
  vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "111");
  vi.stubEnv("WHATSAPP_APP_SECRET", "segredo");
  vi.stubGlobal("fetch", fetchMock);
  for (const u of [OP, OUT]) await create<User>(COLLECTIONS.users, { name: u.name, email: `${u.id}@teste.local`, role: "suporte", departmentId: "suporte", active: true } as Omit<User, "id" | "organizationId" | "createdAt" | "updatedAt">, u.id);
  viewer = await currentUserFor((await getById<User>(COLLECTIONS.users, OP.id))!);
  outsider = await currentUserFor((await getById<User>(COLLECTIONS.users, OUT.id))!);
});
beforeEach(() => {
  downloadFails = false;
});
afterAll(async () => {
  const sql = docdb.sql();
  const ids = (await conversations()).map((c) => c.id);
  await sql`delete from interos.stored_files where data->>'ownerId' = any(${ids})`;
  await sql`delete from interos.communications where data->>'conversationId' = any(${ids})`;
  await sql`delete from interos.channel_events where data->>'conversationId' = any(${ids}) or data->>'detail' like ${`%${RUN}%`}`;
  await sql`delete from interos.conversations where id = any(${ids})`;
  await sql`delete from interos.users where id = any(${[OP.id, OUT.id]})`;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await closeDocdb();
});

describe("arquivos do WhatsApp", () => {
  it("foto entra, é baixada em partes e só abre para quem vê a conversa", async () => {
    await webhook({ id: wamid("foto"), type: "image", image: { id: "m1", mime_type: "image/jpeg", caption: "olha" } });
    const c = await inbound("foto");
    expect(c).toMatchObject({ body: "olha", media: { kind: "image", status: "pronta", size: PHOTO.byteLength, attempts: 1 } });
    // Responder deixa a conversa com a OP.
    await sendConversationMessage(c.conversationId!, { body: "recebi", replyToId: c.id }, OP);
    expect(sent.at(-1)).toMatchObject({ text: { body: "recebi" }, context: { message_id: wamid("foto") } });
    const file = await openConversationMedia(viewer, c.conversationId!, c.id);
    expect(Buffer.compare(await readFileBytes(file!), PHOTO)).toBe(0);
    expect(await openConversationMedia(outsider, c.conversationId!, c.id)).toBeNull();
    expect(await openConversationMedia(viewer, "outra", c.id)).toBeNull();
  });

  it("falha fica para o agendador; dois downloads ao mesmo tempo baixam uma vez; depois de 7 dias desiste", async () => {
    downloadFails = true;
    await webhook({ id: wamid("audio"), type: "audio", audio: { id: "m2", mime_type: "audio/ogg; codecs=opus" } });
    const c = await inbound("audio");
    expect(c.media).toMatchObject({ status: "pendente", attempts: 1, error: expect.any(String) });
    expect(await downloadReceivedMedia(c.id)).toBe("ignorada");
    downloadFails = false;
    const later = new Date(Date.now() + 10 * 60_000);
    const outcomes = await Promise.all([downloadReceivedMedia(c.id, later), downloadReceivedMedia(c.id, later)]);
    expect(outcomes.sort()).toEqual(["ignorada", "pronta"]);

    downloadFails = true;
    await webhook({ id: wamid("velho"), type: "video", video: { id: "m3" } });
    await sweepReceivedMedia(new Date(Date.now() + 8 * 86_400_000), 20_000);
    expect((await inbound("velho")).media).toMatchObject({ status: "falha" });
  });

  it("anexo sai pelo id da Meta, uma vez só, e aparece na conversa com a citação", async () => {
    const id = (await inbound("foto")).conversationId!;
    const bytes = new TextEncoder().encode(`%PDF ${RUN}`);
    const start = { name: "contrato.pdf", size: bytes.byteLength, sha256: `sha256:${createHash("sha256").update(bytes).digest("hex")}` };
    const file = await startAttachment(id, start, OP);
    await expect(sendConversationMessage(id, { body: "", attachmentId: file.id }, OP)).rejects.toThrow(/não encontrado/);
    await putAttachmentChunk(id, file.id, 0, bytes, OP);
    await completeAttachment(id, file.id, OP);
    await expect(sendConversationMessage(id, { body: "", attachmentId: file.id }, OUT)).rejects.toThrow(/não encontrado/);
    const before = sent.length;
    const input = { body: "", attachmentId: file.id, replyToId: (await inbound("foto")).id };
    await sendConversationMessage(id, input, OP);
    await sendConversationMessage(id, input, OP);
    expect(sent.length).toBe(before + 1);
    expect(sent.at(-1)).toMatchObject({ type: "document", document: { id: "up1", filename: "contrato.pdf" } });

    const detail = await getConversationDetail(viewer, id);
    expect(detail?.canAttach).toBe(true);
    const item = detail!.thread.find((t) => t.kind === "message" && t.media?.kind === "document");
    expect(item).toMatchObject({ body: "", quotable: true, media: { name: "contrato.pdf", url: expect.stringContaining("/midia/") }, quote: { text: "olha" } });
  });

  it("citar mensagem de outra conversa é recusado", async () => {
    const id = (await inbound("foto")).conversationId!;
    await expect(sendConversationMessage(id, { body: "x", replyToId: "nao-existe" }, OP)).rejects.toThrow(/citar/);
  });

  it("aviso do WhatsApp entra discreto e outro número não entra", async () => {
    const [conv] = await conversations();
    await webhook({ id: wamid("aviso"), type: "system", system: { body: "Trocou de número" } });
    expect((await getById<Conversation>(COLLECTIONS.conversations, conv.id))!.lastMessagePreview).toBe(conv.lastMessagePreview);
    const messages = await messagesOf(conv.id);
    expect(buildThread(conv, messages, new Map(), { viewerId: OP.id, customerName: "Cliente" })).toContainEqual(expect.objectContaining({ kind: "system", title: "Aviso do WhatsApp", description: "Trocou de número" }));

    await webhook({ id: wamid("outro"), type: "text", text: { body: "x" } }, RUN);
    expect(await getById(COLLECTIONS.communications, inboundCommunicationId("whatsapp", wamid("outro")))).toBeNull();
    const events = await list<ChannelEvent>(COLLECTIONS.channelEvents, { where: [["result", "==", "ignorado"]] });
    expect(events.some((e) => e.detail.includes(RUN))).toBe(true);
  });

  it("credenciais pela tela: cifradas, valem na hora para o webhook, e a pausa segura o envio sem perder mensagem", async () => {
    const actor = { id: OP.id, name: OP.name };
    const plain = { label: "", displayPhone: "", appId: "501", businessAccountId: "777", phoneNumberId: "111" };
    const verify = (token: string) => GET(new NextRequest(`https://interos.local/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=ok`));
    try {
      expect((await verify("verificacao-tela")).status).toBe(403);
      await saveWhatsappSetup({ ...plain, token: "tok-tela", verifyToken: "verificacao-tela" }, actor);
      expect((await verify("verificacao-tela")).status).toBe(200);
      const raw = JSON.stringify(await getById<ChannelConnection>(COLLECTIONS.channelConnections, "whatsapp"));
      expect(raw).not.toContain("tok-tela");
      expect(raw).not.toContain("verificacao-tela");
      // Salvar de novo sem os segredos mantém os atuais; o App Secret segue vindo da variável.
      await saveWhatsappSetup({ ...plain, label: "Atendimento" }, actor);
      expect(await getWhatsappSetup(false)).toMatchObject({ label: "Atendimento", token: "tela", appSecret: "vercel", verifyToken: "tela", verifyTokenValue: undefined });
      expect((await getWhatsappSetup(true)).verifyTokenValue).toBe("verificacao-tela");
      await pauseWhatsapp(true, actor);
      expect(await isWhatsappConnected()).toBe(false);
      await webhook({ id: wamid("pausado"), type: "text", text: { body: "ainda chega" } });
      expect((await inbound("pausado")).body).toBe("ainda chega");
      await pauseWhatsapp(false, actor);
      expect(await isWhatsappConnected()).toBe(true);
    } finally {
      await docdb.sql()`delete from interos.channel_connections where id = 'whatsapp'`;
    }
  });
});
