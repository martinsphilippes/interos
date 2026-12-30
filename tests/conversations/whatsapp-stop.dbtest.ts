/**
 * O WhatsApp que parou de enviar (npm run test:db), com a Meta simulada (fetch): nada sai para a rede.
 * A recusa de um envio e a leitura do número guardam o motivo; ele deixa os botões inativos, barra quem insiste e sai
 * sozinho quando a Meta volta. O texto livre fora das 24 h fica com a pessoa, nunca vira envio que ninguém recebe.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDocdb, docdb } from "@/server/docdb";
import { create, getById, list, nowIso, update } from "@/server/db";
import { COLLECTIONS, type Billing, type ChannelConnection, type Client, type Communication, type Contact, type Contract, type Conversation, type PortalLink, type WhatsappProblem } from "@/domain/types";
import { contactKeyOf } from "@/domain/phone";
import { WHATSAPP_WINDOW_CLOSED, whatsappStopText } from "@/domain/whatsapp-health";
import { applyWhatsappStatuses, sendOrRecord, whatsappRoute } from "@/server/integrations/communications";
import { checkWhatsappSending } from "@/server/integrations/whatsapp-cloud";
import { getWhatsappSending, noteWhatsappReading, noteWhatsappRefusal } from "@/server/integrations/whatsapp-credentials";
import { pauseWhatsapp, saveWhatsappSetup } from "@/server/conversations/whatsapp-setup";
import { sendBillingMessage } from "@/server/finance/service";
import { SYSTEM_ACTOR } from "@/server/finance/billing";
import { createPortalLink, sendPortalLink } from "@/server/portal/service";

const RUN = `ws${Date.now().toString(36)}`;
const ACTOR = { id: `${RUN}_ana`, name: "Ana Teste" };
const [CLIENT, CONTRACT, BILLING] = ["cli", "ct", "b"].map((p) => `${RUN}_${p}`);
const PHONE = `55889${String(Date.now()).slice(-8)}`;
const NUMBER = "111";
const [ACCOUNT, OTHER] = ["70001", "70002"];
const TEMPLATE = { templateKey: "modelo:aviso", whatsappTemplate: { name: "aviso", language: "pt_BR", params: ["Ana"] } };

/** O que a Meta responde. `error`: recusa tudo com este código; `owner`: a conta do número. */
let meta: { error?: number; owner: string; down?: boolean };
const sent: { type: string }[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (meta.down) throw new TypeError("fetch failed");
  if (meta.error) return json({ error: { code: meta.error } }, 401);
  if (url.includes("?fields=health_status")) return json({ health_status: { entities: [{ entity_type: "WABA", id: meta.owner }] } });
  if (url.includes("/phone_numbers?")) return json({ data: [{ id: "222" }] });
  if (url.endsWith(`/${NUMBER}/messages`)) {
    sent.push(JSON.parse(String(init?.body)));
    return json({ messages: [{ id: `wamid.${RUN}.${sent.length}` }] });
  }
  return json({ data: [] });
});

const problem = async () => (await getById<ChannelConnection>(COLLECTIONS.channelConnections, "whatsapp"))?.problem;
const connect = (over: Partial<ChannelConnection> = {}) => create<ChannelConnection>(COLLECTIONS.channelConnections, { kind: "whatsapp", phoneNumberId: NUMBER, businessAccountId: ACCOUNT, connectedAt: "2026-01-01T00:00:00.000Z", connectedById: ACTOR.id, connectedByName: ACTOR.name, ...over } as never, "whatsapp");
const stopped = (kind: WhatsappProblem["kind"], templatesOnly = false) => connect({ problem: { kind, at: nowIso(), ...(templatesOnly ? { templatesOnly } : {}) } });
/** O cliente escreveu há tantas horas. */
const wrote = (hoursAgo: number) =>
  create<Conversation>(COLLECTIONS.conversations, { channel: "whatsapp", address: PHONE, contactKey: contactKeyOf("whatsapp", PHONE), status: "aberta", clientId: CLIENT, lastInboundAt: new Date(Date.now() - hoursAgo * 3600_000).toISOString() } as never, `${RUN}_conv`);
const text = (over: Partial<Parameters<typeof sendOrRecord>[0]> = {}) => sendOrRecord({ channel: "whatsapp", to: PHONE, text: "Olá!", clientId: CLIENT, actor: ACTOR, ...over });
const links = () => list<PortalLink>(COLLECTIONS.portalLinks, { where: [["clientId", "==", CLIENT]] });

const clean = async () => {
  const sql = docdb.sql();
  await sql`delete from interos.channel_connections where id = 'whatsapp'`;
  await sql`delete from interos.conversations where id = ${`${RUN}_conv`}`;
  for (const table of ["communications", "portal_links"]) await sql`delete from interos.${sql(table)} where data->>'clientId' = ${CLIENT}`;
};
beforeAll(async () => {
  for (const [name, value] of Object.entries({ WHATSAPP_ACCESS_TOKEN: "tok", WHATSAPP_PHONE_NUMBER_ID: "", WHATSAPP_BUSINESS_ACCOUNT_ID: "", NEXT_PUBLIC_APP_URL: "https://interos.test" })) vi.stubEnv(name, value);
  vi.stubGlobal("fetch", fetchMock);
  await create<Client>(COLLECTIONS.clients, { legalName: "Cliente Parado Ltda", tradeName: "Cliente Parado", status: "ativo", mrr: 0, tags: [] } as never, CLIENT);
  await create<Contact>(COLLECTIONS.contacts, { clientId: CLIENT, name: "Dono", role: "Responsável", whatsapp: PHONE, isPrimary: true } as never, `${RUN}_p`);
  await create<Contract>(COLLECTIONS.contracts, { clientId: CLIENT, number: "CT-1", version: 1, status: "liberado", items: [], setupTotal: 0, monthlyTotal: 100, hardwareTotal: 0, billingDay: 5, recurrence: "mensal", termMonths: 0, signers: [], documentIds: [], createdBy: ACTOR.id } as never, CONTRACT);
  await create<Billing>(COLLECTIONS.billing, { clientId: CLIENT, contractId: CONTRACT, type: "mensalidade", competence: "2027-01", installment: 1, amount: 100, dueDate: "2027-01-05T12:00:00.000Z", status: "aberta", provider: "manual" } as never, BILLING);
});
beforeEach(async () => {
  await clean();
  meta = { owner: ACCOUNT };
  sent.length = 0;
  fetchMock.mockClear();
});
afterAll(async () => {
  await clean();
  const sql = docdb.sql();
  for (const table of ["events", "timeline_events", "contacts", "billing"]) await sql`delete from interos.${sql(table)} where data->>'clientId' = ${CLIENT}`;
  await sql`delete from interos.events where data->>'actorId' = ${ACTOR.id}`;
  await sql`delete from interos.contracts where id = ${CONTRACT}`;
  await sql`delete from interos.clients where id = ${CLIENT}`;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await closeDocdb();
});

describe("o motivo guardado", () => {
  it("token vencido num envio: os botões param já; o próximo nem tenta; a leitura limpa os devolve", async () => {
    await connect();
    await wrote(1);
    expect(await getWhatsappSending()).toEqual({ connected: true, stop: undefined, templateStop: undefined });
    meta.error = 190;
    expect(await text()).toMatchObject({ delivery: "falha", errorCode: 190 });
    expect(await problem()).toMatchObject({ kind: "token" });
    const stop = whatsappStopText("token");
    expect(await getWhatsappSending()).toEqual({ connected: false, stop, templateStop: stop });
    fetchMock.mockClear();
    expect(await text()).toMatchObject({ delivery: "manual", connected: false, manualUrl: expect.stringContaining("wa.me") });
    expect(await text({ whenNotConnected: "nao_enviada" })).toMatchObject({ delivery: "nao_enviada", error: stop });
    expect(fetchMock).not.toHaveBeenCalled();

    // A Meta fora do ar não diz nada; respondendo que está tudo certo, volta.
    meta = { owner: ACCOUNT, down: true };
    expect(await checkWhatsappSending()).toBe("token");
    meta = { owner: ACCOUNT };
    expect(await checkWhatsappSending()).toBeUndefined();
    expect(await problem()).toBeUndefined();
    expect(await text()).toMatchObject({ delivery: "enviada" });
  });

  it("a Meta aceitou e recusou depois, sem cartão: o modelo para e a resposta ao cliente segue", async () => {
    await connect();
    await wrote(1);
    const noCard = async (over: Parameters<typeof text>[0]) => {
      const { communication } = await text(over);
      expect(communication.status).toBe("enviada");
      await applyWhatsappStatuses([{ id: communication.externalId!, status: "failed", errors: [{ code: 131042 }] }]);
    };
    await noCard(TEMPLATE);
    expect(await problem()).toMatchObject({ kind: "pagamento", templatesOnly: true });
    expect(await getWhatsappSending()).toEqual({ connected: true, stop: undefined, templateStop: whatsappStopText("pagamento") });
    expect(await text(TEMPLATE)).toMatchObject({ delivery: "manual" });
    expect(await text()).toMatchObject({ delivery: "enviada" });
    expect(sent.map((m) => m.type)).toEqual(["template", "text"]);
    // Até a resposta foi recusada: para tudo.
    await noCard({ templateKey: "cobranca" });
    expect((await getWhatsappSending()).connected).toBe(false);
  });

  it("número em outra conta: a lista da conta configurada confirma, e só o modelo para", async () => {
    await connect();
    meta.owner = OTHER;
    expect(await checkWhatsappSending()).toBe("conta");
    expect(fetchMock.mock.calls.map(([url]) => String(url).split("/v26.0/")[1])).toEqual([`${NUMBER}?fields=health_status`, `${ACCOUNT}/phone_numbers?fields=id&limit=100`]);
    expect(await problem()).toMatchObject({ kind: "conta", templatesOnly: true });
    // «Usar a conta certa» salva o WABA ID e confere na hora.
    await saveWhatsappSetup({ label: "", displayPhone: "", appId: "", phoneNumberId: NUMBER, businessAccountId: OTHER }, ACTOR);
    expect(await problem()).toBeUndefined();
  });

  it("resposta sobre o token antigo não para o novo; recusa que é do cliente não para ninguém", async () => {
    const before = new Date(Date.now() - 60_000).toISOString();
    await connect({ connectedAt: nowIso() });
    await noteWhatsappRefusal(190, { since: before, template: false });
    await noteWhatsappReading([{ kind: "bloqueio" }], { since: before, asked: false });
    expect(await problem()).toBeUndefined();
    await noteWhatsappRefusal(131026, { since: nowIso(), template: true });
    expect(await problem()).toBeUndefined();
    await noteWhatsappRefusal(190, { since: nowIso(), template: false });
    expect(await problem()).toMatchObject({ kind: "token" });
  });

  it("o mesmo motivo de novo não regrava; o que só o envio mostra espera alguém conferir", async () => {
    await connect();
    await noteWhatsappRefusal(133010, { since: nowIso(), template: false });
    const first = await getById<ChannelConnection>(COLLECTIONS.channelConnections, "whatsapp");
    expect(first?.problem?.kind).toBe("registro");
    await noteWhatsappRefusal(133010, { since: nowIso(), template: true });
    expect(await getById(COLLECTIONS.channelConnections, "whatsapp")).toEqual(first);
    expect(await checkWhatsappSending()).toBe("registro");
    expect(await checkWhatsappSending(true)).toBeUndefined();
  });

  it("só com as variáveis da Vercel também guarda; sem token, nada é perguntado nem mostrado", async () => {
    vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", NUMBER);
    meta.error = 190;
    expect(await checkWhatsappSending()).toBe("token");
    expect(await getWhatsappSending()).toMatchObject({ connected: false, stop: whatsappStopText("token") });
    vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "");
    fetchMock.mockClear();
    expect(await checkWhatsappSending(true)).toBeUndefined();
    expect(await getWhatsappSending()).toEqual({ connected: false, stop: undefined, templateStop: undefined });
    expect(fetchMock).not.toHaveBeenCalled();
    vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "tok");
    vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "");
  });

  it("pausado vale mais que o motivo da Meta, e retomar mostra de novo o que a Meta tem", async () => {
    await stopped("token");
    await pauseWhatsapp(true, ACTOR);
    expect((await getWhatsappSending()).stop).toBe(whatsappStopText("pausado"));
    await pauseWhatsapp(false, ACTOR);
    expect((await getWhatsappSending()).stop).toBe(whatsappStopText("token"));
  });
});

describe("quem envia", () => {
  it("texto livre só até 24 h depois da mensagem do cliente; o modelo, a qualquer hora", async () => {
    await connect();
    expect(await whatsappRoute(PHONE)).toEqual({ connected: false, stop: WHATSAPP_WINDOW_CLOSED });
    expect(await whatsappRoute(PHONE, { template: true })).toEqual({ connected: true, stop: undefined });
    await wrote(25);
    expect(await text()).toMatchObject({ delivery: "manual", connected: false });
    await update<Conversation>(COLLECTIONS.conversations, `${RUN}_conv`, { lastInboundAt: new Date(Date.now() - 23 * 3600_000).toISOString() });
    expect(await text()).toMatchObject({ delivery: "enviada" });
    expect(sent).toHaveLength(1);
  });

  it("cobrança: parado, o INTEROS recusa antes de criar o link; pelo aparelho, registra e abre o WhatsApp", async () => {
    await stopped("token");
    const withLink = { channel: "whatsapp", text: "Olá! Veja aqui: {linkPortal}" } as const;
    await expect(sendBillingMessage(BILLING, withLink, ACTOR)).rejects.toThrow(whatsappStopText("token"));
    await expect(sendBillingMessage(BILLING, { channel: "ambos" }, ACTOR)).rejects.toThrow(whatsappStopText("token"));
    expect(await links()).toEqual([]);
    expect(await list<Communication>(COLLECTIONS.communications, { where: [["clientId", "==", CLIENT]] })).toEqual([]);
    const out = await sendBillingMessage(BILLING, { ...withLink, device: true }, ACTOR);
    expect(out.results).toEqual([expect.objectContaining({ channel: "whatsapp", delivery: "manual", url: expect.stringContaining("wa.me") })]);
    expect(await links()).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cobrança com o canal certo: fora das 24 h só o aparelho; pelo aparelho nada sai pela Meta, mesmo podendo", async () => {
    await connect();
    await expect(sendBillingMessage(BILLING, { channel: "whatsapp" }, ACTOR)).rejects.toThrow(WHATSAPP_WINDOW_CLOSED);
    await wrote(1);
    expect((await sendBillingMessage(BILLING, { channel: "whatsapp", device: true }, ACTOR)).results[0]).toMatchObject({ delivery: "manual" });
    expect(sent).toEqual([]);
    expect((await sendBillingMessage(BILLING, { channel: "whatsapp" }, ACTOR)).results[0]).toMatchObject({ delivery: "enviada" });
  });

  it("régua: ninguém está na tela, então registra que nada saiu e por quê", async () => {
    await stopped("bloqueio");
    const { results } = await sendBillingMessage(BILLING, { channel: "whatsapp" }, SYSTEM_ACTOR, { id: `${RUN}_regua`, whenNotConnected: "nao_enviada" });
    expect(results[0]).toMatchObject({ delivery: "nao_enviada", error: whatsappStopText("bloqueio") });
  });

  it("link do portal: a mesma regra", async () => {
    await stopped("token");
    const { link, token } = await createPortalLink({ clientId: CLIENT }, ACTOR);
    const input = { linkId: link.id, token, channel: "whatsapp" } as const;
    await expect(sendPortalLink(input, ACTOR)).rejects.toThrow(whatsappStopText("token"));
    expect((await sendPortalLink({ ...input, device: true }, ACTOR)).result).toMatchObject({ delivery: "manual" });
    expect(sent).toEqual([]);
  });
});
