/**
 * Quem usa nome de usuário no WhatsApp e não mostra o telefone, no banco (npm run test:db), pelo webhook de verdade e
 * com a Meta simulada (fetch): no lugar do número a Meta manda o código da pessoa. A conversa abre, a resposta sai pelo
 * código, quem já conversou com o número à mostra continua na mesma conversa, e o código nunca é lido como telefone.
 */
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const background: Promise<unknown>[] = [];
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (fn: () => Promise<unknown>) => void background.push(fn()) }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { NextRequest } from "next/server";
import { closeDocdb, docdb } from "@/server/docdb";
import { create, getById, list, nowIso, update } from "@/server/db";
import { COLLECTIONS, type ChannelEvent, type ChatVisitor, type Client, type Communication, type Contact, type Conversation, type CurrentUser, type Lead, type MessageTemplate, type TimelineEvent, type User } from "@/domain/types";
import { whatsappStopText } from "@/domain/whatsapp-health";
import { POST } from "@/app/api/webhooks/whatsapp/route";
import { inboundCommunicationId, receiveInboundMessage } from "@/server/conversations/inbound";
import { CHANNEL_NOTICE_TEMPLATE_KEY, closeConversation, linkConversationIdentity, sendConversationMessage, sendConversationTemplate } from "@/server/conversations/service";
import { getConversationDetail } from "@/server/conversations/queries";
import { assertCanAttach } from "@/server/conversations/media-access";
import { currentUserFor } from "@/server/auth/session";
import { sendOrRecord } from "@/server/integrations/communications";
import { noteWhatsappRefusal } from "@/server/integrations/whatsapp-credentials";
import { createTicketFromConversation, getTicketChannelStatus, replyToTicket } from "@/server/support/service";
import { replyToInbox } from "@/server/marketing/service";

const RUN = `su${Date.now().toString(36)}`;
const OP = { id: `${RUN}_op`, name: "Operação Teste" };
const wamid = (n: string) => `${RUN}.${n}`;

interface Person {
  phone: string;
  code: string;
}
const people: Person[] = [];
/** Telefone e código da mesma pessoa. O código termina com os 8 dígitos do telefone: lido como número, seria ele. */
function person(): Person {
  const tail = String(10_000_000 + ((Date.now() + people.length * 7919) % 80_000_000));
  const p = { phone: `5589${tail}`, code: `BR.1349120865530${tail}` };
  people.push(p);
  return p;
}

const sent: Record<string, unknown>[] = [];
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
  sent.push(JSON.parse(String(init?.body)));
  return json({ messages: [{ id: wamid(`out${sent.length}`) }] });
});

/** Um minuto entre um aviso e o outro. */
let clock = Math.floor(Date.now() / 1000) - 3 * 3600;
const tick = () => String((clock += 60));

async function webhook(value: Record<string, unknown>) {
  const raw = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "111" }, ...value } }] }] });
  const signature = `sha256=${createHmac("sha256", "segredo").update(raw).digest("hex")}`;
  const res = await POST(new NextRequest("https://interos.local/api/webhooks/whatsapp", { method: "POST", body: raw, headers: { "x-hub-signature-256": signature } }));
  expect(res.status).toBe(200);
  await Promise.all(background.splice(0));
}

/** Mensagem como a Meta manda: `phone` e `username` só quando a pessoa os mostra. */
const write = (who: { phone?: string; code?: string; username?: string; name?: string }, id: string, text = "oi") =>
  webhook({
    contacts: [{ wa_id: who.phone, user_id: who.code, profile: { name: who.name, username: who.username } }],
    messages: [{ from: who.phone, from_user_id: who.code, id: wamid(id), timestamp: tick(), type: "text", text: { body: text } }],
  });
const told = (id: string, status: string, who: { phone?: string; code?: string }) => webhook({ statuses: [{ id, status, timestamp: tick(), recipient_id: who.phone, recipient_user_id: who.code }] });

const inbound = async (id: string) => (await getById<Communication>(COLLECTIONS.communications, inboundCommunicationId("whatsapp", wamid(id))))!;
const conv = async (id: string) => (await getById<Conversation>(COLLECTIONS.conversations, id))!;
const conversationOf = async (id: string) => conv((await inbound(id)).conversationId!);
const messagesOf = async (id: string) => (await list<Communication>(COLLECTIONS.communications, { where: [["conversationId", "==", id]] })).filter((m) => m.channel !== "interno");
const close = (id: string) => closeConversation(id, { reason: "resolvida", summary: "Teste de quem não mostra o telefone", ticket: "nenhum" }, OP);

const clientIds: string[] = [];
async function clientWith(contact: Partial<Contact> = {}): Promise<{ clientId: string; contactId: string }> {
  const n = clientIds.length + 1;
  const [clientId, contactId] = [`${RUN}_cli${n}`, `${RUN}_ctt${n}`];
  clientIds.push(clientId);
  await create<Client>(COLLECTIONS.clients, { legalName: `Empresa ${RUN} ${n} LTDA`, tradeName: `Empresa ${RUN} ${n}`, status: "ativo", address: {}, mrr: 0, tags: [] } as never, clientId);
  await create<Contact>(COLLECTIONS.contacts, { clientId, name: `Contato ${RUN} ${n}`, isPrimary: true, ...contact } as never, contactId);
  return { clientId, contactId };
}

let viewer: CurrentUser;

beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "tok");
  vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "111");
  vi.stubEnv("WHATSAPP_APP_SECRET", "segredo");
  vi.stubGlobal("fetch", fetchMock);
  await create<User>(COLLECTIONS.users, { name: OP.name, email: `${RUN}@teste.local`, role: "admin", departmentId: "suporte", active: true, presence: "online" } as Omit<User, "id" | "organizationId" | "createdAt" | "updatedAt">, OP.id);
  viewer = await currentUserFor((await getById<User>(COLLECTIONS.users, OP.id))!);
});

afterAll(async () => {
  const sql = docdb.sql();
  const addresses = people.flatMap((p) => [p.phone, p.code]);
  const rows = (await sql`select distinct data->>'conversationId' as id from interos.communications where data->>'externalId' like ${`${RUN}%`} or data->>'address' = any(${addresses})`) as unknown as { id: string | null }[];
  const ids = rows.flatMap((r) => (r.id ? [r.id] : []));
  await sql`delete from interos.communications where data->>'conversationId' = any(${ids}) or data->>'externalId' like ${`${RUN}%`} or data->>'address' = any(${addresses})`;
  await sql`delete from interos.conversations where id = any(${ids})`;
  await sql`delete from interos.channel_events where data->>'conversationId' = any(${ids}) or data->>'externalId' like ${`${RUN}%`}`;
  for (const t of ["timeline_events", "events", "support_tickets", "contacts"]) await sql`delete from interos.${sql(t)} where data->>'clientId' = any(${clientIds})`;
  await sql`delete from interos.clients where id = any(${clientIds})`;
  await sql`delete from interos.leads where data->>'name' like ${`%${RUN}%`}`;
  await sql`delete from interos.message_templates where id like ${`${RUN}%`}`;
  await sql`delete from interos.chat_visitors where id like ${`${RUN}%`}`;
  await sql`delete from interos.notifications where data->>'userId' = ${OP.id}`;
  await sql`delete from interos.users where id = ${OP.id}`;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await closeDocdb();
});

describe("mensagem sem telefone", () => {
  it("abre o atendimento com o nome de usuário, sem cair no cliente de telefone parecido, e a resposta sai pelo código", async () => {
    const p = person();
    await clientWith({ whatsapp: p.phone });
    await write({ code: p.code, username: "ana.lima", name: "Ana" }, "a1", "Oi, tudo bem?");
    const c = await conversationOf("a1");
    expect(c).toMatchObject({ channel: "whatsapp", identity: "desconhecido", address: p.code, contactKey: `u:${p.code}`, displayName: "Ana", username: "ana.lima" });
    expect(c.clientId).toBeUndefined();
    expect((await sendConversationMessage(c.id, { body: "Oi, Ana!" }, OP)).delivery).toBe("enviada");
    expect(sent.at(-1)).toMatchObject({ recipient: p.code, text: { body: "Oi, Ana!" } });
    expect(sent.at(-1)).not.toHaveProperty("to");
    // A próxima cai na mesma conversa.
    await write({ code: p.code, username: "ana.lima", name: "Ana" }, "a2", "Obrigada");
    expect((await inbound("a2")).conversationId).toBe(c.id);
    const detail = (await getConversationDetail(viewer, c.id))!;
    expect(detail.row).toMatchObject({ name: "Ana", subtitle: "@ana.lima · não identificado" });
    expect(detail.call?.numbers).toEqual([]);
  });

  it("sem telefone nem código, fica nos registros técnicos como falha", async () => {
    await write({ name: "Ninguém" }, "n1");
    expect(await inbound("n1")).toBeNull();
    const [event] = await list<ChannelEvent>(COLLECTIONS.channelEvents, { where: [["externalId", "==", wamid("n1")]] });
    expect(event).toMatchObject({ channel: "whatsapp", kind: "mensagem_recebida", result: "falha" });
  });
});

describe("quem já conversou com o telefone à mostra", () => {
  it("escreveu com o número e depois o escondeu: a mesma conversa, o mesmo cliente e a resposta pelo telefone", async () => {
    const p = person();
    const { clientId } = await clientWith({ whatsapp: p.phone });
    await write(p, "b1");
    const c = await conversationOf("b1");
    expect(c.clientId).toBe(clientId);
    await write({ code: p.code, username: "bia" }, "b2");
    expect(await inbound("b2")).toMatchObject({ conversationId: c.id, clientId, address: p.phone, whatsappUserId: p.code });
    await sendConversationMessage(c.id, { body: "certo" }, OP);
    expect(sent.at(-1)).toMatchObject({ to: p.phone });
  });

  it("só recebeu (um boleto, por exemplo): o aviso de entrega traz o código, mesmo atrasado", async () => {
    const p = person();
    const { clientId } = await clientWith({ whatsapp: p.phone });
    const { communication } = await sendOrRecord({ channel: "whatsapp", to: p.phone, text: "Seu boleto", whatsappTemplate: { name: "boleto", language: "pt_BR", params: [] }, clientId, entity: { type: "billing", id: `${RUN}_cob` }, actor: OP });
    await told(communication.externalId!, "read", { phone: p.phone });
    await told(communication.externalId!, "delivered", p);
    expect(await getById<Communication>(COLLECTIONS.communications, communication.id)).toMatchObject({ status: "lida", whatsappUserId: p.code });
    await write({ code: p.code }, "c1", "já paguei");
    expect(await conversationOf("c1")).toMatchObject({ clientId, contactKey: `p:${p.phone.slice(2)}` });
  });
});

describe("o telefone aparece depois", () => {
  it("a conversa aberta pelo código passa para o número e vai, com as mensagens, para o cliente do cadastro", async () => {
    const p = person();
    const { clientId, contactId } = await clientWith({ whatsapp: p.phone });
    await write({ code: p.code }, "d1");
    const c = await conversationOf("d1");
    expect(c.clientId).toBeUndefined();
    await write(p, "d2");
    expect(await conversationOf("d2")).toMatchObject({ id: c.id, address: p.phone, identity: "cliente", clientId, contactId });
    expect((await messagesOf(c.id)).map((m) => m.clientId)).toEqual([clientId, clientId]);
    // De novo escondido: já se sabe de quem é.
    await write({ code: p.code }, "d3");
    expect(await inbound("d3")).toMatchObject({ conversationId: c.id, clientId });
  });
});

describe("a pessoa trocou de número", () => {
  it("a conversa e o cliente seguem com o código novo; o número antigo, com outra pessoa, abre outra conversa", async () => {
    const [before, after, stranger] = [person(), person(), person()];
    const { clientId } = await clientWith({ whatsapp: before.phone });
    await write(before, "e1");
    const c = await conversationOf("e1");
    await webhook({ messages: [{ id: wamid("e2"), timestamp: tick(), type: "system", system: { type: "user_changed_user_id", body: `User ${before.code} changed to ${after.code}`, user_id: after.code, previous_user_id: before.code } }] });
    const notice = (await list<Communication>(COLLECTIONS.communications, { where: [["conversationId", "==", c.id]] })).find((m) => m.templateKey === CHANNEL_NOTICE_TEMPLATE_KEY);
    expect(notice?.body).toBeTruthy();
    expect(notice?.body).not.toContain(after.code);
    await write({ code: after.code, username: "caio" }, "e3");
    expect(await inbound("e3")).toMatchObject({ conversationId: c.id, clientId, address: after.code });
    expect((await conv(c.id)).username).toBe("caio");
    await sendConversationMessage(c.id, { body: "anotado" }, OP);
    expect(sent.at(-1)).toMatchObject({ recipient: after.code });
    await write({ phone: before.phone, code: stranger.code }, "e4");
    expect((await inbound("e4")).conversationId).not.toBe(c.id);
    expect(await conversationOf("e4")).toMatchObject({ address: before.phone });
  });
});

describe("«Quem é?»", () => {
  it("identificada uma vez, a próxima conversa já vem com o contato, na empresa em que ele está hoje", async () => {
    const p = person();
    const { contactId } = await clientWith();
    const other = await clientWith();
    await write({ code: p.code }, "f1");
    const c = await conversationOf("f1");
    await linkConversationIdentity(c.id, { kind: "contato", id: contactId }, OP);
    await close(c.id);
    await update<Contact>(COLLECTIONS.contacts, contactId, { clientId: other.clientId });
    await write({ code: p.code }, "f2");
    const next = await conversationOf("f2");
    expect(next.id).not.toBe(c.id);
    expect(next).toMatchObject({ identity: "cliente", clientId: other.clientId, contactId });
    // Deixada sem identificar, não volta sozinha.
    await linkConversationIdentity(next.id, { kind: "nenhum" }, OP);
    await close(next.id);
    await write({ code: p.code }, "f3");
    const last = await conversationOf("f3");
    expect(last.identity).toBe("desconhecido");
    expect(last.clientId).toBeUndefined();
  });

  it("contato apagado do cadastro não é lembrado", async () => {
    const p = person();
    const { contactId } = await clientWith();
    await write({ code: p.code }, "g1");
    const c = await conversationOf("g1");
    await linkConversationIdentity(c.id, { kind: "contato", id: contactId }, OP);
    await close(c.id);
    await docdb.sql()`delete from interos.contacts where id = ${contactId}`;
    await write({ code: p.code }, "g2");
    expect((await conversationOf("g2")).clientId).toBeUndefined();
  });

  it("lead novo: pede telefone ou e-mail e nunca grava o código como telefone", async () => {
    const p = person();
    await write({ code: p.code }, "h1");
    const c = await conversationOf("h1");
    await expect(linkConversationIdentity(c.id, { kind: "novo_lead", name: `Lead ${RUN}` }, OP)).rejects.toThrow(/telefone ou e-mail/i);
    const linked = await linkConversationIdentity(c.id, { kind: "novo_lead", name: `Lead ${RUN}`, reach: `${RUN}@exemplo.com.br` }, OP);
    const lead = (await getById<Lead>(COLLECTIONS.leads, linked.leadId!))!;
    expect(lead).toMatchObject({ name: `Lead ${RUN}`, email: `${RUN}@exemplo.com.br`, origin: "whatsapp" });
    expect(lead.phone).toBeUndefined();
  });

  it("lead novo pelo Telegram, com o telefone informado", async () => {
    const chatId = `7${String(Date.now()).slice(-8)}`;
    const r = await receiveInboundMessage({ channel: "telegram", from: chatId, body: "oi", externalId: wamid("tg1") });
    expect((await getConversationDetail(viewer, r.conversationId!))?.leadNeedsReach).toBe(true);
    const linked = await linkConversationIdentity(r.conversationId!, { kind: "novo_lead", name: `Lead ${RUN} tg`, reach: "(89) 99811-2040" }, OP);
    expect(await getById<Lead>(COLLECTIONS.leads, linked.leadId!)).toMatchObject({ phone: "89998112040", origin: "telegram" });
  });

  it("lead novo pelo chat do site: vale o e-mail que a pessoa informou ao entrar", async () => {
    const [visitor, name, email] = [`${RUN}_visita`, `Lead ${RUN} chat`, `${RUN}.chat@exemplo.com.br`];
    await create<ChatVisitor>(COLLECTIONS.chatVisitors, { name, email, ipHash: RUN }, visitor);
    const r = await receiveInboundMessage({ channel: "chat", from: visitor, displayName: name, body: "oi", externalId: wamid("ch1"), hints: { email } });
    expect((await getConversationDetail(viewer, r.conversationId!))?.leadNeedsReach).toBe(false);
    const linked = await linkConversationIdentity(r.conversationId!, { kind: "novo_lead" }, OP);
    expect(await getById<Lead>(COLLECTIONS.leads, linked.leadId!)).toMatchObject({ name, email, origin: "chat" });
  });
});

describe("resposta", () => {
  it("fora das 24 h, só modelo aprovado; pelo aparelho, nunca (não há número)", async () => {
    const p = person();
    await write({ code: p.code }, "i1");
    const c = await conversationOf("i1");
    const before = sent.length;
    await expect(sendConversationMessage(c.id, { body: "oi", manual: true }, OP)).rejects.toThrow(/não mostra o telefone/);
    await update<Conversation>(COLLECTIONS.conversations, c.id, { lastInboundAt: new Date(Date.now() - 25 * 3_600_000).toISOString() });
    await expect(sendConversationMessage(c.id, { body: "oi" }, OP)).rejects.toThrow(/modelo aprovado/);
    expect(sent).toHaveLength(before);
  });

  it("o modelo aprovado sai pelo código; com o WhatsApp desconectado, nada é registrado como se tivesse saído", async () => {
    const p = person();
    await write({ code: p.code }, "l1");
    const c = await conversationOf("l1");
    const template = `${RUN}_retorno`;
    await create<MessageTemplate>(COLLECTIONS.messageTemplates, { name: template, language: "pt_BR", category: "utilidade", status: "aprovado", body: "Podemos continuar?", variables: [], context: "conversa" }, template);
    const byTemplate = () => sendConversationTemplate(c.id, template, OP);
    const byInbox = async () => replyToInbox({ communicationId: (await inbound("l1")).id, channel: "whatsapp", body: "oi" }, { ...OP, role: "admin" } as never);
    await update<Conversation>(COLLECTIONS.conversations, c.id, { lastInboundAt: new Date(Date.now() - 25 * 3_600_000).toISOString() });
    await expect(byInbox()).rejects.toThrow(/modelo aprovado/);
    expect((await byTemplate()).delivery).toBe("enviada");
    expect(sent.at(-1)).toMatchObject({ recipient: p.code, type: "template", template: { name: template } });
    const before = sent.length;
    vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "");
    try {
      for (const attempt of [byTemplate, byInbox, () => sendConversationMessage(c.id, { body: "oi" }, OP)]) await expect(attempt()).rejects.toThrow(/não está conectado/);
      expect((await getConversationDetail(viewer, c.id))?.unreachable).toMatch(/não está conectado/);
    } finally {
      vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "tok");
    }
    expect(sent).toHaveLength(before);
    expect((await messagesOf(c.id)).map((m) => m.direction).sort()).toEqual(["entrada", "saida"]);
  });

  it("pelo chamado e pela Caixa de Entrada, vai para quem escreveu, não para o telefone do cadastro", async () => {
    const p = person();
    const { clientId, contactId } = await clientWith({ whatsapp: person().phone });
    await write({ code: p.code }, "j1", "não consigo emitir");
    const c = await conversationOf("j1");
    await linkConversationIdentity(c.id, { kind: "contato", id: contactId }, OP);
    const ticket = await createTicketFromConversation({ clientId, contactId, channel: "whatsapp", subject: `Chamado ${RUN}`, description: "não consigo emitir" }, OP);
    await update<Conversation>(COLLECTIONS.conversations, c.id, { ticketId: ticket.id });
    const reply = await replyToTicket(ticket.id, "whatsapp", "vou ver", OP);
    expect(reply.manual).toBe(false);
    expect(sent.at(-1)).toMatchObject({ recipient: p.code, text: { body: "vou ver" } });
    await replyToInbox({ communicationId: (await inbound("j1")).id, channel: "whatsapp", body: "pode mandar a tela?" }, { ...OP, role: "admin" } as never);
    expect(sent.at(-1)).toMatchObject({ recipient: p.code, text: { body: "pode mandar a tela?" } });
  });

  it("o chamado avisa antes de escrever o que vai acontecer com o WhatsApp", async () => {
    const p = person();
    const registered = person();
    const { clientId, contactId } = await clientWith({ whatsapp: registered.phone });
    const ticket = await createTicketFromConversation({ clientId, contactId, channel: "whatsapp", subject: `Chamado ${RUN}`, description: "não consigo emitir" }, OP);
    const [contact, client] = await Promise.all([getById<Contact>(COLLECTIONS.contacts, contactId), getById<Client>(COLLECTIONS.clients, clientId)]);
    const status = () => getTicketChannelStatus({ ticket, contact, client });

    // Ninguém escreveu ainda: o texto fica como registro manual, pelo aparelho.
    expect(await status()).toMatchObject({ whatsapp: true, whatsappWindow: "fechada", whatsappUnreachable: undefined });
    expect(await replyToTicket(ticket.id, "whatsapp", "bom dia", OP)).toMatchObject({ manual: true });
    // O contato escreve pelo telefone do cadastro: a resposta sai.
    await write(registered, "t1", "oi");
    expect(await status()).toMatchObject({ whatsappWindow: "aberta", whatsappUnreachable: undefined });

    // Depois quem escreve não mostra o telefone: vale a conversa dessa pessoa.
    await write({ code: p.code }, "t2", "sou eu de novo");
    const c = await conversationOf("t2");
    await update<Conversation>(COLLECTIONS.conversations, c.id, { ticketId: ticket.id });
    expect(await status()).toMatchObject({ whatsappWindow: "aberta", whatsappUnreachable: undefined });
    await update<Conversation>(COLLECTIONS.conversations, (await conversationOf("t1")).id, { status: "encerrada" });
    await update<Conversation>(COLLECTIONS.conversations, c.id, { lastInboundAt: new Date(Date.now() - 25 * 3_600_000).toISOString() });
    const closed = await status();
    expect(closed).toMatchObject({ whatsappWindow: "fechada", whatsappUnreachable: expect.stringContaining("modelo aprovado") });
    await expect(replyToTicket(ticket.id, "whatsapp", "bom dia", OP)).rejects.toThrow(closed.whatsappUnreachable);
  });

  it("cliente sem telefone nem e-mail no cadastro: o chamado registra, e nunca diz que enviou", async () => {
    const { clientId, contactId } = await clientWith();
    const ticket = await createTicketFromConversation({ clientId, contactId, channel: "whatsapp", subject: `Chamado ${RUN}`, description: "teste" }, OP);
    const [contact, client] = await Promise.all([getById<Contact>(COLLECTIONS.contacts, contactId), getById<Client>(COLLECTIONS.clients, clientId)]);
    expect(await getTicketChannelStatus({ ticket, contact, client })).toMatchObject({ whatsapp: true, hasPhone: false, hasEmail: false });
    const calls = sent.length;
    expect(await replyToTicket(ticket.id, "whatsapp", "bom dia", OP)).toMatchObject({ manual: true, interaction: { manual: true } });
    expect(await replyToTicket(ticket.id, "portal", "bom dia", OP)).toMatchObject({ manual: false });
    expect(sent).toHaveLength(calls);
    const titles = (await list<TimelineEvent>(COLLECTIONS.timelineEvents, { where: [["clientId", "==", clientId]] })).map((e) => e.title).filter((t) => t.startsWith("WhatsApp"));
    expect(titles).toEqual([expect.stringContaining("registrado manualmente")]);
  });

  it("a Meta parou de enviar: a conversa e o chamado dizem o motivo, e nada fica registrado como enviado", async () => {
    const p = person();
    const { clientId, contactId } = await clientWith({ whatsapp: person().phone });
    await write({ code: p.code }, "s1");
    const c = await conversationOf("s1");
    await linkConversationIdentity(c.id, { kind: "contato", id: contactId }, OP);
    const ticket = await createTicketFromConversation({ clientId, contactId, channel: "whatsapp", subject: `Chamado ${RUN}`, description: "sem sistema" }, OP);
    await update<Conversation>(COLLECTIONS.conversations, c.id, { ticketId: ticket.id });
    const [contact, client] = await Promise.all([getById<Contact>(COLLECTIONS.contacts, contactId), getById<Client>(COLLECTIONS.clients, clientId)]);
    const calls = sent.length;
    // O token venceu: a Meta recusou um envio, e o canal todo para.
    await noteWhatsappRefusal(190, { since: nowIso(), template: false });
    try {
      const reason = `${whatsappStopText("token")} Este contato não mostra o telefone`;
      expect((await getConversationDetail(viewer, c.id))?.unreachable).toContain(reason);
      await expect(sendConversationMessage(c.id, { body: "já vejo" }, OP)).rejects.toThrow(reason);
      await expect(assertCanAttach(viewer, c.id)).rejects.toThrow(reason);
      expect(await getTicketChannelStatus({ ticket, contact, client })).toMatchObject({ whatsapp: false, whatsappStop: whatsappStopText("token"), whatsappUnreachable: expect.stringContaining(reason) });
      await expect(replyToTicket(ticket.id, "whatsapp", "já vejo", OP)).rejects.toThrow(reason);
      await expect(replyToInbox({ communicationId: (await inbound("s1")).id, channel: "whatsapp", body: "já vejo" }, { ...OP, role: "admin" } as never)).rejects.toThrow(reason);
      expect(await messagesOf(c.id)).toHaveLength(1);
      expect(sent).toHaveLength(calls);
    } finally {
      await docdb.sql()`delete from interos.channel_connections where id = 'whatsapp'`;
    }
  });
});

describe("conversa identificada com número fora do cadastro", () => {
  it("a mensagem seguinte entra no cliente escolhido e no chamado aberto dele", async () => {
    const p = person();
    const { clientId, contactId } = await clientWith();
    await write(p, "k1");
    const c = await conversationOf("k1");
    await linkConversationIdentity(c.id, { kind: "contato", id: contactId }, OP);
    await write(p, "k2");
    expect(await inbound("k2")).toMatchObject({ conversationId: c.id, clientId, contactId });
    const ticket = await createTicketFromConversation({ clientId, contactId, channel: "whatsapp", subject: `Chamado ${RUN}`, description: "teste" }, OP);
    await write(p, "k3");
    expect(await inbound("k3")).toMatchObject({ conversationId: c.id, clientId, entityType: "ticket", entityId: ticket.id });
  });
});
