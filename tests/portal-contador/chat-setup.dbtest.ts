/**
 * ConnectInter (seção 8.9) no banco: ligar e desligar números, os modelos da conta e os ajustes do escritório. A janela da
 * Meta fica de fora: daqui em diante é o código que ela devolve.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => Promise<unknown>) => void background.push(run()) }));
import { getById, list, update } from "@/server/db";
import { COLLECTIONS } from "@/domain/types";
import { DEFAULT_CLOSED_TEXT, DEFAULT_HOURS, MAX_QUICK_REPLIES, type ChatChannel, type ChatSettings } from "@/domain/partners/office-chat";
import type { ChatTemplate } from "@/domain/partners/office-chat-templates";
import { checkChannel, findNumbers, labelChannel, turnOff, turnOn } from "@/server/partners/chat/channels";
import { removeQuickReply, saveQuickReply, saveSettings } from "@/server/partners/chat/settings";
import { createStandards, createTemplate, syncTemplates } from "@/server/partners/chat/templates";
import { unseal } from "@/server/integrations/vault";
import { removeWorlds, restoreOutside, world, type World } from "./client-app-world";
import { auditsOf, background, chatWorld, fakeMeta, linkNumber, meta, metaSays, noticesOf, refusal, type ChatWorld } from "./chat-world";

beforeEach(fakeMeta);
afterEach(restoreOutside);
afterAll(removeWorlds);

const office = () => world({ app: false, submodules: ["meus-clientes", "tarefas", "documentos", "conversas"] });
const channels = (w: World) => list<ChatChannel>(COLLECTIONS.partnerChatChannels, { where: [["officeId", "==", w.id]] });
const channelOf = async (id: string) => (await getById<ChatChannel>(COLLECTIONS.partnerChatChannels, id))!;
const callsTo = (ending: string) => meta.calls.filter((c) => c.path.endsWith(ending));

let numbers = Number(String(Date.now()).slice(-7)) * 1000 + 500_000;
const fresh = () => String(++numbers);
/** Número que continua no celular. */
const onPhone = (id = fresh()) => ({ id, display_phone_number: "+55 88 99999-0001", verified_name: "Alfa Contabilidade", is_on_biz_app: true });
/** Número novo, ainda sem registro. */
const brandNew = (id = fresh()) => ({ id, display_phone_number: "+55 88 3511-1111", verified_name: "Alfa Contabilidade", platform_type: "NOT_APPLICABLE", status: "PENDING" });
/** O que a janela da Meta deixa pronto: a chave do escritório e os números da conta. */
function account(found: object[], { wabaId = fresh(), expires = 0 } = {}) {
  metaSays("oauth/access_token", { json: { access_token: "chave-nova" } });
  metaSays("debug_token", { json: { data: { expires_at: expires, granular_scopes: [{ scope: "whatsapp_business_management", target_ids: [wabaId] }, { scope: "email" }] } } });
  metaSays(`${wabaId}/phone_numbers`, { json: { data: found } });
  return wabaId;
}
const find = (w: World, accounts: string[] = []) => findNumbers(w.id, { code: "codigo-da-janela", accounts }, w.ana);
async function link(w: World, number: { id: string }, options = { history: true }) {
  account([number]);
  const [found] = await find(w);
  return { id: found.id, result: await turnOn(w.id, found.id, options, w.ana) };
}

describe("ligar", () => {
  it("número do celular: guarda a chave cifrada, assina a conta e pede contatos e conversas, sem registrar", async () => {
    const w = await office();
    const number = onPhone();
    const wabaId = account([number]);
    // O que o navegador diz é só candidato: "abc" não é conta, e a outra não abre com esta chave.
    metaSays("99999/phone_numbers", refusal(100));
    const found = await find(w, ["abc", "99999"]);
    expect(found).toMatchObject([{ id: `${w.id}__${number.id}`, status: "desligado", phone: "5588999990001", name: "Alfa Contabilidade", onApp: true, wabaId }]);
    expect([found[0].tokenSealed?.includes("chave-nova"), unseal(found[0].tokenSealed)]).toEqual([false, "chave-nova"]);
    expect(Object.fromEntries(callsTo("oauth/access_token")[0].query)).toEqual({ client_id: "9001", client_secret: "segredo-do-app", code: "codigo-da-janela" });

    expect(await turnOn(w.id, found[0].id, { history: true }, w.ana)).toEqual({ state: "ligado" });
    const on = await channelOf(found[0].id);
    expect(on).toMatchObject({ status: "ativo", contactSync: "pedida", historySync: "pedida", connectedByName: "Ana", health: { sends: "sim" }, pulse: expect.any(String) });
    expect(callsTo("/register")).toEqual([]);
    expect(callsTo("/subscribed_apps").map((c) => [c.method, c.path, c.token])).toEqual([["POST", `${wabaId}/subscribed_apps`, "chave-nova"]]);
    expect(callsTo("/smb_app_data").map((c) => c.body.sync_type)).toEqual(["smb_app_state_sync", "history"]);
    expect(await auditsOf(w)).toMatchObject([{ title: "Escritório ligou um número no ConnectInter", payload: { action: "ligar", onApp: true } }]);
    expect(JSON.stringify(await auditsOf(w))).not.toMatch(/99999|chave/);
    // De novo: já está ligado, e nada é pedido outra vez.
    meta.calls = [];
    expect(await turnOn(w.id, found[0].id, { history: true }, w.ana)).toEqual({ state: "ligado" });
    expect(meta.calls).toEqual([]);
  });

  it("sem trazer as conversas, só os contatos; o pedido que a Meta recusa aparece", async () => {
    const w = await office();
    metaSays("/smb_app_data", refusal(2593109));
    const { id } = await link(w, onPhone(), { history: false });
    const on = await channelOf(id);
    expect([on.status, on.contactSync, on.historySync]).toEqual(["ativo", "falhou", undefined]);
  });

  it("número novo é registrado com um código, que volta para o escritório quando ele desliga", async () => {
    const w = await office();
    const { id } = await link(w, brandNew());
    const { pin } = callsTo("/register")[0].body;
    expect(pin).toMatch(/^\d{6}$/);
    expect(callsTo("/smb_app_data")).toEqual([]);
    const on = await channelOf(id);
    expect([on.contactSync, on.pinSealed?.includes(String(pin))]).toEqual([undefined, false]);
    expect(await turnOff(w.id, id, w.ana)).toEqual({ pin });
    const off = await channelOf(id);
    expect([off.status, off.tokenSealed, off.pinSealed, off.health]).toEqual(["desligado", undefined, undefined, undefined]);
    expect(callsTo("/subscribed_apps").map((c) => c.method)).toEqual(["POST", "DELETE"]);
    // Desligar de novo não faz nada, e ligar pede a janela da Meta.
    expect(await turnOff(w.id, id, w.ana)).toEqual({});
    await expect(turnOn(w.id, id, { history: true }, w.ana)).rejects.toThrow("Clique em Ligar WhatsApp para autorizar de novo");
    expect((await auditsOf(w)).map((e) => e.payload.action).sort()).toEqual(["desligar", "ligar"]);
  });

  it("com confirmação em duas etapas, pede o código do escritório até ele conferir", async () => {
    const w = await office();
    metaSays("/register", (c) => (c.body.pin === "123456" ? { json: { success: true } } : refusal(133005)));
    const { id, result } = await link(w, brandNew());
    expect(result).toEqual({ state: "codigo", message: "Este número já tem a confirmação em duas etapas. Digite o código de seis números que você criou." });
    expect(await channelOf(id)).toMatchObject({ status: "desligado", needsPin: true });
    expect(await turnOn(w.id, id, { history: false, pin: "000000" }, w.ana)).toMatchObject({ state: "codigo", message: expect.stringContaining("O código não confere") });
    expect(await turnOn(w.id, id, { history: false, pin: "123456" }, w.ana)).toEqual({ state: "ligado" });
    const on = await channelOf(id);
    expect([on.status, on.needsPin, unseal(on.pinSealed)]).toEqual(["ativo", undefined, "123456"]);
  });

  it("se a resposta do registro se perde, a nova tentativa usa o mesmo código", async () => {
    const w = await office();
    metaSays("/register", "sem resposta", true);
    account([brandNew()]);
    const [{ id }] = await find(w);
    await expect(turnOn(w.id, id, { history: false }, w.ana)).rejects.toThrow("O WhatsApp não respondeu");
    expect((await channelOf(id)).status).toBe("desligado");
    await turnOn(w.id, id, { history: false }, w.ana);
    const [first, second] = callsTo("/register").map((c) => c.body.pin);
    expect(second).toBe(first);
  });

  it("respeita quantos números o escritório pode ter, mesmo com dois cliques juntos", async () => {
    const w = await office();
    account([onPhone(), onPhone(), onPhone()]);
    const found = await find(w);
    const both = await Promise.allSettled([turnOn(w.id, found[0].id, { history: false }, w.ana), turnOn(w.id, found[1].id, { history: false }, w.ana)]);
    expect(both.map((b) => b.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await channels(w)).filter((c) => c.status === "ativo")).toHaveLength(1);
    await expect(turnOn(w.id, found[2].id, { history: false }, w.ana)).rejects.toThrow("O escritório pode ligar um número, e já tem um ligado. Desligue um deles ou peça mais números à Intercert.");
    await update(COLLECTIONS.partnerOffices, w.id, { chatNumbers: 2 } as never);
    expect(await turnOn(w.id, found[2].id, { history: false }, w.ana)).toEqual({ state: "ligado" });
  });

  it("número ligado em outro escritório só passa depois de desligado lá", async () => {
    const [a, b] = [await office(), await office()];
    const number = onPhone();
    const { id } = await link(a, number);
    account([number]);
    const [mine] = await find(b);
    await expect(turnOn(b.id, mine.id, { history: false }, b.ana)).rejects.toThrow("Este número está ligado em outro escritório");
    await expect(turnOff(b.id, id, b.ana)).rejects.toThrow("Número não encontrado");
    await turnOff(a.id, id, a.ana);
    expect(await turnOn(b.id, mine.id, { history: false }, b.ana)).toEqual({ state: "ligado" });
  });

  it("autorizar de novo troca a chave de quem já está ligado e não cria outro", async () => {
    const w = await chatWorld();
    expect(unseal(w.channel.tokenSealed)).toBe("chave-do-escritorio");
    account([{ ...onPhone(w.numberId) }], { wabaId: w.wabaId, expires: 1_800_000_000 });
    await find(w);
    const [only, ...others] = await channels(w);
    expect(others).toEqual([]);
    expect([only.status, unseal(only.tokenSealed), only.accessUntil]).toEqual(["ativo", "chave-nova", new Date(1_800_000_000_000).toISOString()]);
  });

  it("o que impede de ligar é dito em português", async () => {
    const w = await office();
    metaSays("oauth/access_token", { status: 400, json: { error: { code: 100, message: "This authorization code has been used." } } });
    await expect(find(w)).rejects.toThrow("A Meta não deixou ligar o número: This authorization code has been used (código 100). Tente de novo e, se continuar, avise a Intercert.");
    account([]);
    await expect(find(w)).rejects.toThrow("A Meta não informou nenhum número nesta conta");
    vi.stubEnv("CONNECTINTER_META_APP_ID", "");
    await expect(find(w)).rejects.toThrow("O ConnectInter ainda não foi configurado");
    expect(await channels(w)).toEqual([]);
  });
});

describe("desligar", () => {
  it("só o último da conta deixa de receber os avisos dela", async () => {
    const w = await chatWorld();
    const second = await linkNumber(w, { wabaId: w.wabaId });
    await turnOff(w.id, w.channel.id, w.ana);
    expect(callsTo("/subscribed_apps")).toEqual([]);
    expect(await turnOff(w.id, second.id, w.ana)).toEqual({ pin: undefined });
    expect(callsTo("/subscribed_apps").map((c) => c.method)).toEqual(["DELETE"]);
  });

  it("apelido do número", async () => {
    const w = await chatWorld();
    await labelChannel(w.id, w.channel.id, "  Fiscal ");
    expect((await channelOf(w.channel.id)).label).toBe("Fiscal");
    await expect(labelChannel(w.id, w.channel.id, "a".repeat(31))).rejects.toThrow("até 30 letras");
    await labelChannel(w.id, w.channel.id, "");
    expect((await channelOf(w.channel.id)).label).toBeUndefined();
  });
});

describe("como está", () => {
  it("guarda o que a Meta diz do número, e derruba o que perdeu o acesso", async () => {
    const w = await chatWorld();
    metaSays(w.numberId, {
      json: { id: w.numberId, display_phone_number: "+55 88 3511-0000", verified_name: "Alfa Nova", quality_rating: "YELLOW", whatsapp_business_manager_messaging_limit: "TIER_2K", health_status: { can_send_message: "LIMITED", entities: [{ errors: [{ error_code: 131042, error_description: "x" }] }, { errors: [{ error_code: 131042 }] }] } },
    });
    await checkChannel(w.channel.id);
    expect(await channelOf(w.channel.id)).toMatchObject({ status: "ativo", name: "Alfa Nova", checkedAt: expect.any(String), health: { sends: "limitado", quality: "media", dailyLimit: 2000, problems: ["Falta acertar a forma de pagamento da conta no Gerenciador do WhatsApp."] } });
    expect((await channelOf(w.channel.id)).onApp).toBeUndefined();
    metaSays(w.numberId, refusal(190));
    await checkChannel(w.channel.id);
    expect(await channelOf(w.channel.id)).toMatchObject({ status: "caiu", statusReason: "O acesso ao número venceu. O responsável precisa ligar o número de novo, em Ajustes." });
    expect((await noticesOf(w, "whatsapp_caiu")).map((n) => n.partnerUserId)).toEqual([w.ana.id]);
    // Uma falha de rede não derruba ninguém.
    await update(COLLECTIONS.partnerChatChannels, w.channel.id, { status: "ativo" } as never);
    metaSays(w.numberId, "sem resposta");
    await checkChannel(w.channel.id);
    expect((await channelOf(w.channel.id)).status).toBe("ativo");
  });
});

describe("modelos", () => {
  const templates = async (w: World) => (await list<ChatTemplate>(COLLECTIONS.partnerChatTemplates, { where: [["officeId", "==", w.id]] })).sort((a, b) => a.title.localeCompare(b.title));
  const asked = () => callsTo("/message_templates").filter((c) => c.method === "POST");
  type Component = { type: string; text?: string; format?: string; example?: Record<string, unknown> };
  const component = (body: Record<string, unknown>, type: string) => (body.components as Component[]).find((c) => c.type === type);

  it("cria os quatro de todo escritório, e repetir só cria os que faltam", async () => {
    const w = await chatWorld();
    metaSays("/message_templates", refusal(132007), true);
    expect(await createStandards(w.id, w.channel.id, w.ana)).toEqual({ created: 0, problem: "Documento: A Meta recusou o texto do modelo." });
    expect(await createStandards(w.id, w.channel.id, w.ana)).toEqual({ created: 4 });
    expect(await createStandards(w.id, w.channel.id, w.ana)).toEqual({ created: 0 });
    expect((await templates(w)).map((t) => [t.title, t.standard, t.status, t.header, t.category])).toEqual([
      ["Aviso", "aviso", "analise", undefined, "utilidade"],
      ["Documento", "documento", "analise", "documento", "utilidade"],
      ["Pedir documentos", "pedido", "analise", undefined, "utilidade"],
      ["Retomar conversa", "retomar", "analise", undefined, "utilidade"],
    ]);
    const [, document, request] = asked().map((c) => c.body);
    expect(document).toMatchObject({ category: "UTILITY", language: "pt_BR", name: expect.stringMatching(/^documento_\d{14}$/) });
    expect(component(document, "HEADER")).toMatchObject({ format: "DOCUMENT", example: { header_handle: ["amostra"] } });
    expect(component(document, "BODY")!.text).toContain(`do escritório Escritório ${w.id}. Segue um documento de {{1}}: {{2}}.`);
    expect(component(request, "BODY")).toMatchObject({ example: { body_text: [["novembro de 2026", "Mercado São José", "extrato do banco e notas de compra"]] } });
    // Recusado pela Meta: pode ser criado outra vez.
    const refused = (await templates(w)).find((t) => t.standard === "aviso")!;
    await update(COLLECTIONS.partnerChatTemplates, refused.id, { status: "recusado" } as never);
    expect(await createStandards(w.id, w.channel.id, w.ana)).toEqual({ created: 1 });
  });

  it("cria um próprio, com os campos entre chaves", async () => {
    const w = await chatWorld();
    const make = (more: object = {}) => createTemplate(w.id, w.channel.id, { title: "Lembrete do pró-labore", text: "Olá, {contato}! Lembre de {assunto} até sexta.", promotional: false, withDocument: false, ...more }, w.bruno);
    const made = await make();
    expect(made).toMatchObject({ title: "Lembrete do pró-labore", body: "Olá, {{1}}! Lembre de {{2}} até sexta.", fields: [{ key: "contato", label: "Contato" }, { key: "livre", label: "Assunto" }], status: "analise", category: "utilidade", createdByName: "Bruno" });
    expect(asked()[0].body).toMatchObject({ name: expect.stringMatching(/^lembrete_do_pro_labore_\d{14}$/), category: "UTILITY" });
    await expect(make({ text: "{contato}" })).rejects.toThrow("não pode começar nem terminar com um campo");
    await make({ title: "Oferta", promotional: true });
    expect(asked()[1].body.category).toBe("MARKETING");
    metaSays("/uploads", refusal(100));
    await expect(make({ withDocument: true })).rejects.toThrow();
    expect(await templates(w)).toHaveLength(2);
  });

  it("acompanha a lista da Meta sem perder o nome e os campos dados aqui", async () => {
    const w = await chatWorld();
    const mine = await createTemplate(w.id, w.channel.id, { title: "Lembrete", text: "Olá, {contato}! Tudo certo?", promotional: false, withDocument: false }, w.ana);
    const metaId = mine.id.split("__")[1];
    const old = await createTemplate(w.id, w.channel.id, { title: "Antigo", text: "Olá! Tudo certo?", promotional: false, withDocument: false }, w.ana);
    await update(COLLECTIONS.partnerChatTemplates, old.id, { createdAt: "2026-01-01T00:00:00.000Z" } as never);
    const recent = await createTemplate(w.id, w.channel.id, { title: "Recente", text: "Oi! Tudo certo?", promotional: false, withDocument: false }, w.ana);
    metaSays("/message_templates", {
      json: {
        data: [
          { id: metaId, name: mine.name, language: "pt_BR", status: "APPROVED", category: "MARKETING", components: [{ type: "BODY", text: mine.body }] },
          { id: `${metaId}1`, name: "codigo", language: "pt_BR", status: "APPROVED", category: "AUTHENTICATION", components: [] },
          { id: `${metaId}2`, name: "com_foto", language: "pt_BR", status: "APPROVED", category: "MARKETING", components: [{ type: "HEADER", format: "IMAGE" }, { type: "BODY", text: "Olha {{1}} isto" }] },
        ],
      },
    });
    expect(await syncTemplates(w.channel)).toEqual({ ok: true, total: 2 });
    expect(await templates(w)).toMatchObject([
      { title: "Com foto", header: "outro", fields: [{ key: "livre", label: "Campo 1" }] },
      { id: mine.id, title: "Lembrete", status: "aprovado", category: "divulgacao", fields: [{ key: "contato", label: "Contato" }], createdByName: "Ana" },
      { id: recent.id, title: "Recente", status: "analise" },
    ]);
  });
});

describe("ajustes", () => {
  const saved = async (w: ChatWorld) => (await getById<ChatSettings>(COLLECTIONS.partnerChatSettings, w.id))!;

  it("confere horário, avisos e menu, e não guarda o texto de fábrica", async () => {
    const w = await chatWorld();
    const days = DEFAULT_HOURS.map((d, i) => (i === 6 ? { from: "08:00", to: "12:00" } : d));
    await saveSettings(w.id, { hours: days, closedOn: true, closedText: `  ${DEFAULT_CLOSED_TEXT}  `, menuOn: true, menuText: "Oi! Escolha:", menuDepartments: ["fiscal", "pessoal", "fiscal"], warnMinutes: 30, showRead: true });
    expect(await saved(w)).toMatchObject({ officeId: w.id, hours: days, closedOn: true, menuText: "Oi! Escolha:", menuDepartments: ["fiscal", "pessoal"], warnMinutes: 30, showRead: true });
    expect((await saved(w)).closedText).toBeUndefined();
    for (const [change, message] of [
      [{ hours: [null, { from: "18:00", to: "08:00" }, null, null, null, null, null] }, "o fim precisa ser depois do começo"],
      [{ hours: DEFAULT_HOURS.map(() => null) }, "ao menos um dia de atendimento"],
      [{ menuDepartments: ["fiscal"] }, "pelo menos dois departamentos"],
      [{ warnMinutes: 7 }, "em quanto tempo avisar"],
      [{ menuText: "a".repeat(901) }, "até 900 letras"],
    ] as const)
      await expect(saveSettings(w.id, change as never)).rejects.toThrow(message);
    // Nenhuma recusa mexeu no que estava salvo.
    expect(await saved(w)).toMatchObject({ hours: days, menuDepartments: ["fiscal", "pessoal"] });
    await saveSettings(w.id, { menuOn: false });
    expect(await saved(w)).toMatchObject({ menuOn: false, closedOn: true });
  });

  it("respostas prontas: criar, mudar, nome repetido, limite e excluir", async () => {
    const w = await chatWorld();
    const make = (title: string, id?: string) => saveQuickReply(w.id, { id, title, text: "Segue o endereço." });
    const address = await make("Endereço");
    await make("Agendar");
    expect((await saved(w)).quickReplies!.map((r) => r.title)).toEqual(["Agendar", "Endereço"]);
    await expect(make("ENDEREÇO")).rejects.toThrow("Já existe uma resposta pronta com este nome");
    await make("Zona sul", address.id);
    expect((await saved(w)).quickReplies!.map((r) => r.title)).toEqual(["Agendar", "Zona sul"]);
    await expect(make("X", "nao-existe")).rejects.toThrow("Resposta pronta não encontrada");
    await expect(saveQuickReply(w.id, { title: "Vazia", text: " " })).rejects.toThrow("Escreva a mensagem");
    await removeQuickReply(w.id, address.id);
    expect((await saved(w)).quickReplies!.map((r) => r.title)).toEqual(["Agendar"]);
    await update(COLLECTIONS.partnerChatSettings, w.id, { quickReplies: Array.from({ length: MAX_QUICK_REPLIES }, (_, i) => ({ id: `r${i}`, title: `R${i}`, text: "x" })) } as never);
    await expect(make("Mais uma")).rejects.toThrow("Exclua uma para criar outra");
  });
});
