/**
 * Leitor dos avisos do WhatsApp no ConnectInter (src/domain/partners/office-chat-webhook.ts). Os formatos são os da
 * documentação da Meta, com números e nomes inventados.
 */
import { describe, expect, it } from "vitest";
import { numberOf, readChange, splitWebhook, type ChatEvent, type RawChange } from "../../src/domain/partners/office-chat-webhook";

const RECEIVED = "2026-12-15T13:00:00.000Z";
const TS = String(Date.parse("2026-12-15T12:59:00.000Z") / 1000);
const AT = "2026-12-15T12:59:00.000Z";
const metadata = { display_phone_number: "+55 88 99811-0000", phone_number_id: "100" };
const JOANA = { profile: { name: "Joana" }, wa_id: "558898112040", user_id: "BR.777" };
const contact = { phone: "558898112040", userId: "BR.777", profileName: "Joana" };

const read = (field: string, value: object, entryId = "900"): ChatEvent[] => readChange({ entryId, field, value: { messaging_product: "whatsapp", metadata, ...value } }, RECEIVED);
const inbound = (m: object, contacts: object[] = [JOANA]) => read("messages", { contacts, messages: [{ from: "558898112040", id: "wamid.1", timestamp: TS, ...m }] });
const content = (m: object) => {
  const [event] = inbound(m);
  return event?.type === "mensagem" ? event.message : null;
};

describe("mensagem do cliente", () => {
  it("texto, com quem mandou, a hora e a mensagem citada", () => {
    expect(inbound({ type: "text", text: { body: "Bom dia" }, context: { id: "wamid.0", from: "5588998110000" } })).toEqual([
      { type: "mensagem", contact, message: { kind: "texto", text: "Bom dia", wamid: "wamid.1", at: AT, from: "cliente", quote: "wamid.0" } },
    ]);
  });

  it("arquivo, com legenda, nome e tipo; áudio gravado se distingue de música", () => {
    expect(content({ type: "document", document: { id: "m1", mime_type: "application/pdf", filename: "extrato.pdf", caption: "Segue" } })).toMatchObject({ kind: "documento", text: "Segue", file: { mediaId: "m1", mime: "application/pdf", name: "extrato.pdf" } });
    expect(content({ type: "image", image: { id: "m2", mime_type: "image/jpeg" } })).toMatchObject({ kind: "imagem", text: "", file: { mediaId: "m2", mime: "image/jpeg" } });
    expect(content({ type: "audio", audio: { id: "m3", mime_type: "audio/ogg; codecs=opus", voice: true } })?.file).toEqual({ mediaId: "m3", mime: "audio/ogg; codecs=opus", voice: true });
    expect(content({ type: "audio", audio: { id: "m3", mime_type: "audio/mpeg", voice: false } })?.file).toEqual({ mediaId: "m3", mime: "audio/mpeg" });
    expect(content({ type: "sticker", sticker: { id: "m4", mime_type: "image/webp", animated: true } })?.kind).toBe("figurinha");
    expect(content({ type: "image", image: { mime_type: "image/jpeg" } })).toMatchObject({ kind: "outro", text: "Mensagem que só abre no celular." });
  });

  it("botão, opção de lista, localização e contato viram texto; a escolha guarda o id", () => {
    expect(content({ type: "interactive", interactive: { type: "list_reply", list_reply: { id: "setor:fiscal", title: "Fiscal" } } })).toMatchObject({ kind: "texto", text: "Fiscal", choice: "setor:fiscal" });
    expect(content({ type: "interactive", interactive: { type: "button_reply", button_reply: { id: "setor:pessoal", title: "Departamento pessoal" } } })).toMatchObject({ text: "Departamento pessoal", choice: "setor:pessoal" });
    expect(content({ type: "button", button: { text: "Quero falar", payload: "p1" } })).toMatchObject({ text: "Quero falar", choice: "p1" });
    expect(content({ type: "location", location: { latitude: -3.7, longitude: -38.5, name: "Loja", address: "Rua A" } })?.text).toBe("Localização: Loja, Rua A\nhttps://maps.google.com/?q=-3.7,-38.5");
    expect(content({ type: "contacts", contacts: [{ name: { formatted_name: "Rui" }, phones: [{ phone: "+55 88 3511-0000" }] }] })?.text).toBe("Contato: Rui, +55 88 3511-0000");
  });

  it("o que o WhatsApp não repassa aparece, dizendo onde ver", () => {
    expect(content({ type: "unsupported", unsupported: { type: "poll" }, errors: [{ code: 131051 }] })?.text).toBe("Mensagem que só abre no celular.");
    expect(content({ type: "interactive" })?.text).toBe("Mensagem que só abre no celular.");
    expect(content({ type: "algo_novo" })?.text).toBe("Mensagem que só abre no celular.");
    expect(inbound({ type: "text", text: { body: "  " } })).toEqual([]);
    expect(inbound({ type: "request_welcome" })).toEqual([]);
  });

  it("encaminhada, caractere que o banco recusa e relógio errado do celular", () => {
    expect(content({ type: "text", text: { body: "Oi\u0000" }, context: { frequently_forwarded: true } })).toMatchObject({ text: "Oi", forwarded: true });
    expect(content({ type: "text", text: { body: "Oi" }, timestamp: String(Date.parse("2027-05-01T00:00:00Z") / 1000) })?.at).toBe(RECEIVED);
    expect(content({ type: "text", text: { body: "Oi" }, timestamp: "ontem" })?.at).toBe(RECEIVED);
    expect(content({ type: "text", text: { body: "Oi" }, timestamp: Number(TS) })?.at).toBe(AT);
  });

  it("quem usa nome de usuário vem sem telefone, só com o código", () => {
    const hidden = { profile: { name: "Rita", username: "rita.dias" }, user_id: "BR.55" };
    expect(inbound({ from: undefined, from_user_id: "BR.55", type: "text", text: { body: "Oi" } }, [hidden])).toMatchObject([{ contact: { userId: "BR.55", profileName: "Rita", username: "rita.dias" } }]);
    expect(inbound({ from: undefined, type: "text", text: { body: "Oi" } }, [hidden])).toMatchObject([{ contact: { userId: "BR.55" } }]);
    expect(inbound({ from: undefined, type: "text", text: { body: "Oi" } }, [])).toEqual([]);
  });

  it("perfil de outra pessoa nunca se junta ao contato, mesmo vindo no mesmo aviso", () => {
    const rui = { profile: { name: "Rui" }, wa_id: "5511911112222", user_id: "BR.888" };
    expect(inbound({ type: "text", text: { body: "Oi" } }, [rui])).toMatchObject([{ contact: { phone: "558898112040" } }]);
    const [event] = inbound({ type: "text", text: { body: "Oi" } }, [rui]);
    expect(event).not.toHaveProperty("contact.userId");
    // O mesmo número, com e sem o nono dígito, é a mesma pessoa.
    expect(inbound({ type: "text", text: { body: "Oi" } }, [rui, { ...JOANA, wa_id: "5588998112040" }])).toMatchObject([{ contact: { userId: "BR.777" } }]);
  });

  it("reação, edição e mensagem apagada mudam a original", () => {
    expect(inbound({ type: "reaction", reaction: { message_id: "wamid.9", emoji: "👍" } })).toEqual([{ type: "reacao", contact, from: "cliente", wamid: "wamid.9", emoji: "👍", at: AT }]);
    expect(inbound({ type: "reaction", reaction: { message_id: "wamid.9" } })).toMatchObject([{ type: "reacao", emoji: null }]);
    expect(inbound({ type: "reaction", reaction: { message_id: "wamid.9", emoji: "" } })).toMatchObject([{ emoji: null }]);
    expect(inbound({ type: "edit", edit: { original_message_id: "wamid.9", message: { type: "image", image: { id: "m", caption: "Nova legenda" } } } })).toMatchObject([{ type: "editada", wamid: "wamid.9", text: "Nova legenda", from: "cliente" }]);
    expect(inbound({ type: "edit", edit: { original_message_id: "wamid.9", message: { type: "document", document: { caption: "Só a legenda" } } } })).toMatchObject([{ text: "Só a legenda" }]);
    expect(inbound({ type: "edit", edit: { original_message_id: "wamid.9" } })).toEqual([]);
    expect(inbound({ type: "revoke", revoke: { original_message_id: "wamid.9" } })).toMatchObject([{ type: "apagada", wamid: "wamid.9", from: "cliente" }]);
  });

  it("contato que troca de número ou de código", () => {
    expect(read("messages", { messages: [{ from: "558898112040", id: "x", type: "system", system: { type: "user_changed_number", wa_id: "5588911112222" } }] })).toEqual([{ type: "troca", contact: { phone: "558898112040" }, to: { phone: "5588911112222" } }]);
    // O código muda junto. Quem só era conhecido por ele também é achado.
    const both = { type: "user_changed_number", wa_id: "5588911112222", user_id: "BR.2", previous_user_id: "BR.1" };
    expect(read("messages", { messages: [{ from: "558898112040", id: "x", type: "system", system: both }] })).toEqual([{ type: "troca", contact: { phone: "558898112040", userId: "BR.1" }, to: { phone: "5588911112222", userId: "BR.2" } }]);
    expect(read("messages", { messages: [{ id: "x", type: "system", system: both }] })).toMatchObject([{ contact: { userId: "BR.1" }, to: { phone: "5588911112222" } }]);
    expect(read("messages", { messages: [{ id: "x", type: "system", system: { type: "user_changed_number", user_id: "BR.2" } }] })).toEqual([]);
    expect(read("messages", { messages: [{ id: "x", type: "system", system: { type: "user_changed_user_id", user_id: "BR.2", previous_user_id: "BR.1" } }] })).toEqual([{ type: "troca", contact: { userId: "BR.1" }, to: { userId: "BR.2" } }]);
    expect(inbound({ type: "system", system: { type: "customer_identity_changed" } })).toEqual([]);
  });

  it("mensagem de grupo fica de fora", () => {
    expect(inbound({ type: "text", text: { body: "Oi" }, group_id: "g1" })).toEqual([]);
  });
});

describe("o que saiu pelo celular", () => {
  const echo = (m: object) => read("smb_message_echoes", { message_echoes: [{ id: "wamid.e", timestamp: TS, ...m }] });

  it("é mensagem do escritório, para o contato", () => {
    expect(echo({ from: "5588998110000", to: "558898112040", to_user_id: "BR.777", type: "text", text: { body: "Já vai" } })).toEqual([
      { type: "mensagem", contact: { phone: "558898112040", userId: "BR.777" }, message: { kind: "texto", text: "Já vai", wamid: "wamid.e", at: AT, from: "escritorio" } },
    ]);
  });

  it("apagada e editada vêm com os números trocados, e o contato continua certo, com ou sem o nono dígito", () => {
    expect(echo({ from: "558898112040", to: "558898110000", type: "revoke", revoke: { original_message_id: "wamid.9" } })).toMatchObject([{ type: "apagada", from: "escritorio", contact: { phone: "558898112040" }, wamid: "wamid.9" }]);
    expect(echo({ from: "558898112040", to: "5588998110000", type: "edit", edit: { original_message_id: "wamid.9", message: { type: "text", text: { body: "Corrigido" } } } })).toMatchObject([{ type: "editada", from: "escritorio", text: "Corrigido" }]);
  });
});

describe("situação do que foi mandado", () => {
  const status = (s: object, extra: object = {}) => read("messages", { statuses: [{ id: "wamid.s", timestamp: TS, recipient_id: "558898112040", ...s }], ...extra });

  it("leva o id do portal, a hora e o código da pessoa", () => {
    expect(status({ status: "delivered", biz_opaque_callback_data: "msg_1", recipient_user_id: "BR.777" })).toEqual([{ type: "situacao", contact: { phone: "558898112040", userId: "BR.777" }, wamid: "wamid.s", state: "entregue", at: AT, ref: "msg_1" }]);
    expect((["sent", "read", "played", "failed"] as const).map((v) => status({ status: v })[0])).toMatchObject([{ state: "enviada" }, { state: "lida" }, { state: "lida" }, { state: "falhou" }]);
    expect(status({ status: "deleted" })).toEqual([]);
    expect(status({ status: "read", recipient_type: "group" })).toEqual([]);
  });

  it("conta o que foi cobrado pelo tipo e pela categoria, e só na falta deles pelo campo antigo", () => {
    const billing = (pricing: object) => {
      const [e] = status({ status: "delivered", pricing });
      return e.type === "situacao" ? e.billing : "?";
    };
    expect(billing({ type: "free_customer_service", category: "service", billable: false })).toBe("gratis");
    expect(billing({ type: "regular", category: "service" })).toBe("servico");
    expect(billing({ type: "regular", category: "utility", billable: true })).toBe("utilidade");
    expect(billing({ type: "regular", category: "marketing" })).toBe("divulgacao");
    expect(billing({ billable: false, category: "utility" })).toBe("gratis");
    expect(billing({ billable: true, category: "service" })).toBe("servico");
    expect(billing({ type: "regular", category: "novidade" })).toBeUndefined();
  });

  it("traz o motivo da falha", () => {
    expect(status({ status: "failed", errors: [{ code: 131026, title: "Message undeliverable", error_data: { details: "Sem WhatsApp" } }] })).toMatchObject([{ state: "falhou", code: 131026, detail: "Sem WhatsApp" }]);
  });
});

describe("o que vem do celular ao ligar", () => {
  it("histórico: cada conversa, quem falou e até onde chegou", () => {
    const value = {
      history: [
        {
          metadata: { phase: 1, chunk_order: 2, progress: 55 },
          threads: [
            {
              id: "558898112040",
              messages: [
                { from: "558898112040", id: "h1", timestamp: TS, type: "text", text: { body: "Oi" }, history_context: { status: "READ" } },
                { from: "558898110000", id: "h2", timestamp: TS, type: "text", text: { body: "Olá" }, history_context: { status: "DELIVERED" } },
                { from: "558898112040", id: "h3", timestamp: TS, type: "media_placeholder" },
                { from: "558898112040", id: "h4", timestamp: TS, type: "reaction", reaction: {} },
              ],
            },
            { id: "BR.55", context: { username: "rita" }, messages: [{ from_user_id: "BR.55", id: "h5", timestamp: TS, type: "text", text: { body: "Boa" } }] },
            { id: "", messages: [{ id: "h6", type: "text", text: { body: "?" } }] },
          ],
        },
      ],
    };
    expect(read("history", value)).toEqual([
      {
        type: "historico",
        progress: 55,
        threads: [
          {
            contact: { phone: "558898112040" },
            messages: [
              { kind: "texto", text: "Oi", wamid: "h1", at: AT, from: "cliente" },
              { kind: "texto", text: "Olá", wamid: "h2", at: AT, from: "escritorio", state: "entregue" },
              { kind: "outro", text: "Foto, áudio ou arquivo que ficou só no celular.", wamid: "h3", at: AT, from: "cliente" },
            ],
          },
          { contact: { userId: "BR.55", username: "rita" }, messages: [{ kind: "texto", text: "Boa", wamid: "h5", at: AT, from: "cliente" }] },
        ],
      },
    ]);
  });

  it("o arquivo antigo vem à parte e se junta pela mesma mensagem", () => {
    expect(read("history", { contacts: [JOANA], messages: [{ from: "558898112040", id: "h3", timestamp: TS, type: "image", image: { id: "m9", mime_type: "image/jpeg" } }] })).toMatchObject([{ type: "mensagem", history: true, message: { wamid: "h3", kind: "imagem", from: "cliente", file: { mediaId: "m9" } } }]);
    expect(read("history", { messages: [{ from: "558898110000", to: "558898112040", id: "h7", timestamp: TS, type: "image", image: { id: "m8" } }] })).toMatchObject([{ contact: { phone: "558898112040" }, message: { from: "escritorio" } }]);
  });

  it("recusado no celular", () => {
    expect(read("history", { history: [{ errors: [{ code: 2593109, title: "declined" }] }] })).toEqual([{ type: "historico-recusado" }]);
    expect(read("history", { errors: [{ code: 2593109 }] })).toEqual([{ type: "historico-recusado" }]);
  });

  it("agenda: nome de quem só aparece como número; quem foi apagado lá não perde o nome aqui", () => {
    const sync = (action: string, c: object) => ({ type: "contact", contact: c, action, metadata: { timestamp: TS } });
    const state_sync = [sync("add", { full_name: "Joana Mercado", first_name: "Joana", phone_number: "558898112040" }), sync("remove", { full_name: "Rui", phone_number: "5511911112222" }), sync("add", { first_name: "Rita", user_id: "BR.55", username: "rita" }), sync("add", { phone_number: "5511911113333" })];
    expect(read("smb_app_state_sync", { state_sync })).toEqual([{ type: "agenda", entries: [{ contact: { phone: "558898112040" }, name: "Joana Mercado" }, { contact: { userId: "BR.55", username: "rita" }, name: "Rita" }] }]);
    expect(read("smb_app_state_sync", { state_sync: [] })).toEqual([]);
  });
});

describe("conta e modelos", () => {
  it("o número cai com o motivo, na conta certa: a do escritório, e não a de quem integra", () => {
    expect(read("account_update", { event: "PARTNER_REMOVED", waba_info: { waba_id: "900" }, disconnection_info: { reason: "PRIMARY_INACTIVITY" } }, "555")).toEqual([{ type: "conta", wabaId: "900", state: "caiu", at: RECEIVED, reason: "O WhatsApp Business do celular ficou muitos dias sem ser aberto." }]);
    expect(read("account_update", { event: "PARTNER_APP_UNINSTALLED", waba_info: { waba_id: "900", partner_app_id: "42" } }, "555")).toMatchObject([{ wabaId: "900", state: "caiu", appId: "42" }]);
    expect(read("account_update", { event: "ACCOUNT_OFFBOARDED" })).toMatchObject([{ wabaId: "900", state: "caiu" }]);
    expect(read("account_update", { event: "DISABLED_UPDATE", ban_info: { waba_ban_state: "DISABLE" } })).toMatchObject([{ state: "caiu" }]);
    expect(read("account_update", { event: "DISABLED_UPDATE", ban_info: { waba_ban_state: "REINSTATE" } })).toEqual([{ type: "conta", wabaId: "900", state: "conferir", at: RECEIVED }]);
    expect(read("account_update", { event: "ACCOUNT_RECONNECTED" })).toEqual([{ type: "conta", wabaId: "900", state: "voltou", at: RECEIVED }]);
    expect(read("account_update", { event: "ACCOUNT_RESTRICTION" })).toMatchObject([{ state: "conferir" }]);
    expect(read("account_update", { event: "MM_LITE_TERMS_SIGNED" })).toEqual([]);
    expect(read("phone_number_quality_update", { event: "FLAGGED" })).toEqual([{ type: "conta", wabaId: "900", state: "conferir", at: RECEIVED }]);
  });

  it("diz de que número fala, se a conta inteira acabou, e quando foi", () => {
    expect(read("account_update", { event: "PARTNER_REMOVED", phone_number: "+55 88 99811-0000", waba_info: { waba_id: "900" } })).toMatchObject([{ phone: "5588998110000" }]);
    expect(read("account_update", { event: "PARTNER_REMOVED", waba_info: { waba_id: "900" } })[0]).not.toHaveProperty("whole");
    expect(read("account_update", { event: "ACCOUNT_DELETED" })).toMatchObject([{ state: "caiu", whole: true }]);
    expect(read("account_update", { event: "DISABLED_UPDATE", ban_info: { waba_ban_state: "DISABLE" } })).toMatchObject([{ whole: true }]);
    expect(readChange({ entryId: "900", field: "account_update", value: { event: "ACCOUNT_DELETED" }, time: Number(TS) }, RECEIVED)).toMatchObject([{ at: AT }]);
  });

  it("modelo aprovado, recusado com o porquê e reclassificado", () => {
    expect(read("message_template_status_update", { event: "APPROVED", message_template_id: 77, message_template_name: "documento_1", message_template_language: "pt_BR", reason: "NONE", message_template_category: "UTILITY" })).toEqual([
      { type: "modelo", wabaId: "900", templateId: "77", name: "documento_1", language: "pt_BR", status: "APPROVED", category: "UTILITY" },
    ]);
    expect(read("message_template_status_update", { event: "REJECTED", message_template_id: 77, reason: "INVALID_FORMAT", rejection_info: { reason: "Campos colados.", recommendation: "Separe-os." } })).toMatchObject([{ status: "REJECTED", reason: "Campos colados. Separe-os." }]);
    expect(read("template_category_update", { message_template_id: 77, new_category: "MARKETING" })).toEqual([{ type: "modelo", wabaId: "900", templateId: "77", category: "MARKETING" }]);
  });
});

describe("entrada", () => {
  const change = (field: string, value: unknown = { metadata }) => ({ field, value });

  it("separa as mudanças, com a conta de cada uma, e descarta campo que não interessa", () => {
    const payload = { object: "whatsapp_business_account", entry: [{ id: "900", changes: [change("messages"), change("flows"), change("account_update", { event: "X" })] }, { id: "901", changes: [change("history")] }] };
    expect(splitWebhook(payload).map((c) => [c.entryId, c.field, numberOf(c)])).toEqual([["900", "messages", "100"], ["900", "account_update", ""], ["901", "history", "100"]]);
    // A hora do aviso só vai nos da conta: nos outros, o mesmo conteúdo mandado de novo tem de ser igual ao primeiro.
    const timed = { entry: [{ id: "900", time: 1000, changes: [change("messages"), change("account_update", { event: "X" })] }] };
    expect(splitWebhook(timed).map((c) => c.time)).toEqual([undefined, 1000]);
  });

  it("formato estranho não derruba nada", () => {
    for (const bad of [null, undefined, "texto", 7, [], {}, { entry: "x" }, { entry: [null, 3, { changes: {} }, { changes: [null, { field: 9 }] }] }]) expect(splitWebhook(bad)).toEqual([]);
    const weird: unknown[] = [null, "x", [], { messages: "x", statuses: 3 }, { metadata, messages: [null, 1, {}, { type: "text" }, { from: {}, id: [], type: "image", image: 4 }], statuses: [{}, { id: 1 }], history: [null, { threads: [{ id: 5, messages: {} }] }], state_sync: [{}, { contact: 2 }], message_echoes: [{ type: "edit" }] }];
    for (const field of ["messages", "smb_message_echoes", "history", "smb_app_state_sync", "account_update", "message_template_status_update", "outro"]) for (const value of weird) expect(() => readChange({ entryId: "", field, value } as RawChange, RECEIVED)).not.toThrow();
    // Sem o número de quem recebeu, não há de quem ser a mensagem.
    expect(readChange({ entryId: "900", field: "messages", value: { messages: [{ from: "1", id: "x", type: "text", text: { body: "Oi" } }] } }, RECEIVED)).toEqual([]);
  });
});
