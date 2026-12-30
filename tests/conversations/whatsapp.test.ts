import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseWhatsappWebhook, type MetaMessage } from "@/domain/whatsapp-inbound";
import { attachmentProblem, isInlineMedia, mediaLabel, mediaRetryDelayMs, receivedFileName, receivedMimeType } from "@/domain/whatsapp-media";
import { whatsappErrorText } from "@/domain/whatsapp-errors";
import { whatsappCredentialsSchema } from "@/domain/whatsapp-credentials";
import type { ChannelConnection } from "@/domain/types";
import { seal } from "@/server/integrations/vault";
import { getWhatsappIntegration } from "@/server/integrations/status";
import { getWhatsappCredentials, isWhatsappConnected } from "@/server/integrations/whatsapp-credentials";
import { whatsappChecks, type DiagnosticsInput } from "@/domain/whatsapp-diagnostics";
import { parseByteRange } from "@/domain/stored-files";
import { toInternationalDigits } from "@/components/clients/contact-links";
import { createWhatsappTemplate, downloadWhatsappMedia, listWhatsappTemplates, otherAccountProblem, sendWhatsappMedia, sendWhatsappTemplate, sendWhatsappText, subscribeWhatsappApp, uploadTemplateSample, whatsappMessagingLimit } from "@/server/integrations/whatsapp-cloud";

const NUMBER = "111";
const payload = (messages: MetaMessage[], phoneNumberId = NUMBER) => ({
  entry: [{ changes: [{ value: { metadata: { phone_number_id: phoneNumberId }, contacts: [{ wa_id: "558899990000", profile: { name: "Ana" } }], messages: messages.map((m) => ({ from: "558899990000", id: "wamid.1", timestamp: "1766700000", ...m })) } }] }],
});
const one = (m: MetaMessage) => parseWhatsappWebhook(payload([m]), NUMBER).messages[0];

// As credenciais vêm do banco (tela) com a variável de reserva; aqui o banco é este documento.
let saved: ChannelConnection | null = null;
vi.mock("@/server/db", async (original) => ({ ...(await original<typeof import("@/server/db")>()), getById: async () => saved }));

describe("webhook da Meta → Central", () => {
  it("texto com nome, hora e citação", () => {
    expect(one({ type: "text", text: { body: "oi" }, context: { id: "wamid.0" } })).toMatchObject({ from: "558899990000", body: "oi", displayName: "Ana", externalId: "wamid.1", replyToExternalId: "wamid.0", at: new Date(1766700000_000).toISOString() });
  });
  it("arquivos nascem pendentes, com legenda ou rótulo", () => {
    expect(one({ type: "image", image: { id: "m1", mime_type: "image/jpeg", caption: "a foto" } })).toMatchObject({ body: "a foto", media: { kind: "image", status: "pendente", providerId: "m1" } });
    expect(one({ type: "document", document: { id: "m2", filename: "contrato.pdf" } })).toMatchObject({ body: "[Documento: contrato.pdf]", media: { name: "contrato.pdf" } });
    expect(one({ type: "audio", audio: { id: "m3" } }).body).toBe("[Áudio]");
  });
  it("localização, contato, botão e tipo desconhecido viram texto; reação não é mensagem", () => {
    expect(one({ type: "location", location: { latitude: -3.7, longitude: -38.5, name: "Loja" } }).body).toContain("q=-3.7,-38.5");
    expect(one({ type: "contacts", contacts: [{ name: { formatted_name: "Bia" }, phones: [{ phone: "+55 88 9" }] }] }).body).toContain("Bia");
    expect(one({ type: "button", button: { text: "Sim" } }).body).toBe("Sim");
    expect(one({ type: "order" }).body).toContain("«order»");
    expect(parseWhatsappWebhook(payload([{ type: "reaction" }]), NUMBER).messages).toEqual([]);
  });
  it("aviso do WhatsApp é marcado como aviso", () => {
    expect(one({ type: "system", system: { body: "trocou de número" } })).toMatchObject({ body: "trocou de número", notice: true });
  });
  it("quem usa nome de usuário e não mostra o telefone: vale o código da pessoa", () => {
    const code = "BR.13491208655302741918";
    const read = (message: MetaMessage, contact: object = { user_id: code, profile: { name: "Ana", username: "ana.lima" } }) =>
      parseWhatsappWebhook({ entry: [{ changes: [{ value: { metadata: { phone_number_id: NUMBER }, contacts: [contact], messages: [{ id: "wamid.1", timestamp: "1766700000", type: "text", text: { body: "oi" }, ...message }] } }] }] }, NUMBER);
    expect(read({ from_user_id: code }).messages[0]).toMatchObject({ from: code, userId: code, username: "ana.lima", displayName: "Ana", body: "oi" });
    // Com o número à mostra, ele é o endereço, e o código vem junto.
    expect(read({ from: "558899990000", from_user_id: code }, { wa_id: "558899990000", user_id: code, profile: { name: "Ana" } }).messages[0]).toMatchObject({ from: "558899990000", userId: code, displayName: "Ana" });
    // Sem nenhum dos dois, não some em silêncio. Código com formato estranho não vale.
    expect(read({})).toMatchObject({ messages: [], noSender: ["wamid.1"] });
    expect(read({ from_user_id: "<b>x</b>" })).toMatchObject({ messages: [], noSender: ["wamid.1"] });
    expect(read({ type: "reaction" })).toMatchObject({ messages: [], noSender: [] });
  });
  it("trocou de número e a Meta só contou o código novo: aviso sem os códigos no texto", () => {
    const [before, after] = ["BR.111", "BR.222"];
    const { messages } = parseWhatsappWebhook({ entry: [{ changes: [{ value: { messages: [{ id: "wamid.1", type: "system", system: { type: "user_changed_user_id", body: `User ${before} changed to ${after}`, user_id: after, previous_user_id: before } }] } }] }] });
    expect(messages).toEqual([expect.objectContaining({ from: before, userId: before, newUserId: after, notice: true })]);
    expect(messages[0].body).not.toMatch(/BR\./);
  });
  it("a situação da mensagem traz o código de quem recebeu", () => {
    const { statuses } = parseWhatsappWebhook({ entry: [{ changes: [{ value: { statuses: [{ id: "wamid.1", status: "delivered", recipient_user_id: "BR.111" }, { id: "wamid.2", status: "failed" }] } }] }] });
    expect(statuses.map((s) => s.userId)).toEqual(["BR.111", undefined]);
  });
  it("outro número da conta fica de fora e é contado; sem número configurado, entra", () => {
    expect(parseWhatsappWebhook(payload([{ type: "text", text: { body: "x" } }], "999"), NUMBER)).toMatchObject({ messages: [], otherNumber: [{ phoneNumberId: "999", count: 1 }] });
    expect(parseWhatsappWebhook(payload([{ type: "text", text: { body: "x" } }], "999")).messages).toHaveLength(1);
  });
  it("número estrangeiro curto não vira número do Brasil na resposta", () => {
    const from = one({ from: "14155550123", type: "text", text: { body: "hi" } }).from;
    expect(from).toBe("+14155550123");
    expect(toInternationalDigits(from)).toBe("14155550123");
    expect(toInternationalDigits("88 99999-0000")).toBe("5588999990000");
  });
  it("corpo estranho não derruba", () => {
    for (const p of [null, "x", [], { entry: "x" }, { entry: [{}] }]) expect(parseWhatsappWebhook(p).messages).toEqual([]);
  });
});

describe("arquivos", () => {
  it("HTML e SVG recebidos nunca abrem no navegador", () => {
    for (const mime of ["text/html", "image/svg+xml", undefined]) expect(isInlineMedia(receivedMimeType(mime))).toBe(false);
    expect(receivedMimeType("audio/ogg; codecs=opus")).toBe("audio/ogg");
  });
  it("limites por tipo e nome de arquivo sem nome", () => {
    expect(attachmentProblem({ name: "a.jpg", size: 6 * 1024 * 1024 })).toContain("limite");
    expect(attachmentProblem({ name: "a.pdf", size: 6 * 1024 * 1024 })).toBeNull();
    expect(attachmentProblem({ name: "a.exe", size: 1 })).toContain("não aceita");
    expect(receivedFileName({ kind: "image" }, "image/jpeg", "2026-12-26T10:11:12.000Z")).toBe("imagem-2026-12-26-101112.jpg");
    expect(mediaLabel({ kind: "video" })).toBe("[Vídeo]");
    expect(mediaRetryDelayMs(1)).toBe(120_000);
    expect(mediaRetryDelayMs(50)).toBe(3_600_000);
  });
  it("Range: começo, fim, aberto e inválido", () => {
    expect(parseByteRange("bytes=0-1", 10)).toEqual({ start: 0, end: 1 });
    expect(parseByteRange("bytes=5-", 10)).toEqual({ start: 5, end: 9 });
    expect(parseByteRange("bytes=-3", 10)).toEqual({ start: 7, end: 9 });
    expect(parseByteRange("bytes=10-", 10)).toBe("invalido");
    expect(parseByteRange(null, 10)).toBeNull();
  });
});

describe("chamadas à Meta", () => {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("WHATSAPP_ACCESS_TOKEN", " tok\n");
    vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", NUMBER);
    vi.stubEnv("WHATSAPP_BUSINESS_ACCOUNT_ID", "777");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
  const bodyOf = (i: number) => JSON.parse(String(fetchMock.mock.calls[i][1]?.body));

  it("texto com citação e credencial aparada", async () => {
    fetchMock.mockResolvedValueOnce(json({ messages: [{ id: "wamid.9" }] }));
    expect(await sendWhatsappText("5588999990000", "oi", "wamid.1")).toEqual({ ok: true, externalId: "wamid.9" });
    expect(bodyOf(0)).toMatchObject({ to: "5588999990000", type: "text", text: { body: "oi" }, context: { message_id: "wamid.1" } });
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get("authorization")).toBe("Bearer tok");
  });
  it("quem não mostra o telefone recebe pelo código: texto, arquivo e modelo", async () => {
    const userId = "BR.13491208655302741918";
    fetchMock.mockImplementation(async () => json({ id: "m1", messages: [{ id: "wamid.9" }] }));
    await sendWhatsappText({ userId }, "oi");
    await sendWhatsappMedia({ userId }, { kind: "image", bytes: Buffer.from("x"), mimeType: "image/png", filename: "a.png" });
    await sendWhatsappTemplate({ userId }, { name: "retorno", language: "pt_BR", params: [] });
    // A segunda chamada é a subida do arquivo.
    for (const [i, type] of [[0, "text"], [2, "image"], [3, "template"]] as const) {
      expect(bodyOf(i)).toMatchObject({ recipient: userId, type });
      expect(bodyOf(i)).not.toHaveProperty("to");
    }
  });
  it("o que foi salvo na tela vale mais que a variável; canal pausado não envia nem sobe arquivo", async () => {
    saved = { phoneNumberId: "99900011122233", tokenSealed: seal("tok-da-tela"), businessAccountId: "" } as ChannelConnection;
    try {
      expect(await getWhatsappCredentials()).toMatchObject({ token: "tok-da-tela", phoneNumberId: "99900011122233", businessAccountId: "777", paused: false });
      fetchMock.mockResolvedValueOnce(json({ messages: [{ id: "w" }] }));
      expect(await sendWhatsappText("5588999990000", "oi")).toMatchObject({ ok: true });
      expect(fetchMock.mock.calls[0][0]).toContain("/99900011122233/messages");
      expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get("authorization")).toBe("Bearer tok-da-tela");
      saved = { ...saved, paused: true };
      fetchMock.mockClear();
      expect(await isWhatsappConnected()).toBe(false);
      expect((await getWhatsappIntegration()).stateReason).toContain("pausado");
      expect(await sendWhatsappText("5588999990000", "oi")).toMatchObject({ ok: false, error: expect.stringContaining("pausado") });
      expect(await sendWhatsappMedia("5588999990000", { kind: "image", bytes: new Uint8Array([1]), mimeType: "image/png", filename: "a.png" })).toMatchObject({ ok: false });
      expect(fetchMock).not.toHaveBeenCalled();
      // Segredo que não abre mais não cai na variável sem avisar.
      saved = { ...saved, paused: false, tokenSealed: "v1.x.y.z" };
      expect(await isWhatsappConnected()).toBe(false);
    } finally {
      saved = null;
    }
  });
  it("assinar o app: só com token do app que recebe, na conta salva", async () => {
    saved = { appId: "42" } as ChannelConnection;
    try {
      fetchMock.mockResolvedValueOnce(json({ data: { app_id: "43", application: "Envio" } }));
      expect(await subscribeWhatsappApp("t1")).toMatchObject({ ok: false, error: expect.stringContaining("«Envio»") });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      fetchMock.mockResolvedValueOnce(json({ data: { app_id: "42", application: "Recebe" } })).mockResolvedValueOnce(json({ success: true }));
      expect(await subscribeWhatsappApp("t1")).toEqual({ ok: true, app: "Recebe" });
      expect(fetchMock.mock.calls[2]).toMatchObject([expect.stringContaining("/777/subscribed_apps"), { method: "POST" }]);
    } finally {
      saved = null;
    }
  });
  it("arquivo sobe e sai pelo id: documento com nome e legenda, áudio sem legenda", async () => {
    const send = async (kind: "document" | "audio") => {
      fetchMock.mockResolvedValueOnce(json({ id: "up1" })).mockResolvedValueOnce(json({ messages: [{ id: "w" }] }));
      await sendWhatsappMedia("5588999990000", { kind, bytes: new Uint8Array([1]), mimeType: "application/pdf", filename: "c.pdf", caption: "veja" });
    };
    await send("document");
    expect((fetchMock.mock.calls[0][1]?.body as FormData).get("type")).toBe("application/pdf");
    expect(bodyOf(1).document).toEqual({ id: "up1", caption: "veja", filename: "c.pdf" });
    await send("audio");
    expect(bodyOf(3).audio).toEqual({ id: "up1" });
  });
  it("recusa vira explicação em português; queda de rede não lança", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { code: 131005, message: "Access denied" } }, 403));
    expect(await sendWhatsappText("5588999990000", "oi")).toEqual({ ok: false, error: expect.stringContaining("acesso avançado"), code: 131005, unanswered: false });
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await sendWhatsappText("5588999990000", "oi")).toEqual({ ok: false, error: "Falha de rede ao chamar a Meta", unanswered: true });
  });
  it("modelo do boleto: o PDF sobe antes e vai no cabeçalho, com o texto e o que cada botão copia", async () => {
    const copyCodes = { boleto: "03399026944140000002628346101018898510000008848", pix: "00020101021226-exemplo" };
    const template = { name: "boleto_pdf_botao_v1", language: "pt_BR", params: ["a", "b"], document: { bytes: new Uint8Array([1]), filename: "boleto.pdf" }, copyCodes };
    fetchMock.mockResolvedValueOnce(json({ id: "up1" })).mockResolvedValueOnce(json({ messages: [{ id: "w" }] }));
    expect(await sendWhatsappTemplate("5588999990000", template)).toEqual({ ok: true, externalId: "w" });
    expect(bodyOf(1).template).toEqual({
      name: "boleto_pdf_botao_v1",
      language: { code: "pt_BR" },
      components: [
        { type: "header", parameters: [{ type: "document", document: { id: "up1", filename: "boleto.pdf" } }] },
        { type: "body", parameters: [{ type: "text", text: "a" }, { type: "text", text: "b" }] },
        { type: "button", sub_type: "payment_request", index: "0", parameters: [{ type: "action", action: { payment_request: { payment_setting: { type: "boleto", boleto: { digitable_line: copyCodes.boleto } } } } }] },
        { type: "button", sub_type: "payment_request", index: "1", parameters: [{ type: "action", action: { payment_request: { payment_setting: { type: "pix_dynamic_code", pix_dynamic_code: { code: copyCodes.pix } } } } }] },
      ],
    });
    // PDF recusado: a mensagem nem é tentada, e o código da recusa volta para a fila decidir.
    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(json({ error: { code: 190, message: "Token" } }, 401));
    expect(await sendWhatsappTemplate("5588999990000", template)).toMatchObject({ ok: false, code: 190, retryable: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // A rede caiu antes da mensagem: nada saiu, e quem envia pode tentar de novo. Depois do PDF, já não dá para saber.
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await sendWhatsappTemplate("5588999990000", template)).toEqual({ ok: false, error: "Falha de rede ao chamar a Meta", code: undefined, retryable: true });
    fetchMock.mockResolvedValueOnce(json({ id: "up1" })).mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await sendWhatsappTemplate("5588999990000", template)).toMatchObject({ ok: false, unanswered: true });
  });
  it("modelo novo com PDF e botões: a amostra sobe pelo app dono do token e entra pelo identificador", async () => {
    fetchMock.mockResolvedValueOnce(json({ data: { app_id: "42" } })).mockResolvedValueOnce(json({ id: "upload:abc?sig=x" })).mockResolvedValueOnce(json({ h: "4::handle" }));
    expect(await uploadTemplateSample(new Uint8Array([1, 2, 3]), "exemplo.pdf")).toEqual({ ok: true, handle: "4::handle" });
    const calls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(calls[1]).toBe("https://graph.facebook.com/v26.0/42/uploads?file_name=exemplo.pdf&file_length=3&file_type=application%2Fpdf");
    expect(calls[2]).toBe("https://graph.facebook.com/v26.0/upload:abc?sig=x");
    expect(new Headers(fetchMock.mock.calls[2][1]?.headers).get("authorization")).toBe("OAuth tok");

    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(json({ id: "9", status: "PENDING" }));
    expect(await createWhatsappTemplate({ name: "m", language: "pt_BR", category: "UTILITY", body: "Oi {{1}}", examples: ["Zé"], documentSample: "4::handle", copyCodes: { boleto: "1", pix: "2" } })).toEqual({ ok: true, id: "9", status: "PENDING" });
    expect(bodyOf(0).components).toEqual([
      { type: "HEADER", format: "DOCUMENT", example: { header_handle: ["4::handle"] } },
      { type: "BODY", text: "Oi {{1}}", example: { body_text: [["Zé"]] } },
      {
        type: "BUTTONS",
        buttons: [
          { type: "PAYMENT_REQUEST", text: "Copy Boleto code", payment_setting: { type: "boleto", boleto: { digitable_line: "1" } } },
          { type: "PAYMENT_REQUEST", text: "Copy Pix code", payment_setting: { type: "pix_dynamic_code", pix_dynamic_code: { code: "2" } } },
        ],
      },
    ]);
  });
  it("identificador estranho da amostra não vira endereço (o token não sai)", async () => {
    fetchMock.mockResolvedValueOnce(json({ data: { app_id: "42" } })).mockResolvedValueOnce(json({ id: "../outro.com" }));
    expect(await uploadTemplateSample(new Uint8Array([1]), "x.pdf")).toMatchObject({ ok: false });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("limite diário da conta", async () => {
    fetchMock.mockResolvedValueOnce(json({ whatsapp_business_manager_messaging_limit: "TIER_2K" })).mockResolvedValueOnce(json({ id: "1" }));
    expect(await whatsappMessagingLimit()).toEqual({ ok: true, tier: "TIER_2K" });
    expect(await whatsappMessagingLimit()).toMatchObject({ ok: false });
  });
  it("download: arquivo, grande demais e endereço sem https (o token não sai)", async () => {
    fetchMock.mockResolvedValueOnce(json({ url: "https://lookaside.fbsbx.com/x", mime_type: "image/jpeg" })).mockResolvedValueOnce(new Response(new Uint8Array([1, 2])));
    expect(await downloadWhatsappMedia("m", 10, "grande")).toEqual({ ok: true, bytes: new Uint8Array([1, 2]), mimeType: "image/jpeg" });
    fetchMock.mockResolvedValueOnce(json({ url: "https://x", file_size: 11 }));
    expect(await downloadWhatsappMedia("m", 10, "grande")).toEqual({ ok: false, error: "grande", permanent: true });
    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(json({ url: "http://x" }));
    expect(await downloadWhatsappMedia("m", 10, "grande")).toMatchObject({ ok: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("modelos: segue as páginas da própria conta e para em endereço estranho", async () => {
    const root = "https://graph.facebook.com/v26.0/777/message_templates";
    fetchMock.mockResolvedValueOnce(json({ data: [{ id: "1" }], paging: { next: `${root}?after=a` } })).mockResolvedValueOnce(json({ data: [{ id: "2" }], paging: { next: "https://outro.com/?a" } }));
    expect(await listWhatsappTemplates()).toMatchObject({ ok: true, templates: [{ id: "1" }, { id: "2" }], complete: false });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock.mockResolvedValueOnce(json({ data: [{ id: "1" }], paging: {} }));
    expect(await listWhatsappTemplates()).toMatchObject({ ok: true, complete: true });
  });
  it("modelo novo só na conta do número que envia; sem resposta da Meta, não impede", async () => {
    const health = (id: string) => json({ health_status: { can_send_message: "AVAILABLE", entities: [{ entity_type: "PHONE_NUMBER", id: NUMBER }, { entity_type: "WABA", id }] } });
    fetchMock.mockResolvedValueOnce(health("888")).mockResolvedValueOnce(json({ data: [{ id: "222" }] }));
    expect(await otherAccountProblem()).toContain("outra conta do WhatsApp");
    expect(fetchMock.mock.calls.map(([url]) => String(url).split("/v26.0/")[1])).toEqual([`${NUMBER}?fields=health_status`, "777/phone_numbers?fields=id&limit=100"]);
    // A lista de números da conta tem a palavra final.
    fetchMock.mockResolvedValueOnce(health("888")).mockResolvedValueOnce(json({ data: [{ id: "222" }, { id: NUMBER }] }));
    expect(await otherAccountProblem()).toBeNull();
    fetchMock.mockResolvedValueOnce(health("777")).mockResolvedValueOnce(json({ error: { code: 190 } }, 401)).mockRejectedValueOnce(new TypeError("fetch failed"));
    expect([await otherAccountProblem(), await otherAccountProblem(), await otherAccountProblem()]).toEqual([null, null, null]);
    vi.stubEnv("WHATSAPP_BUSINESS_ACCOUNT_ID", "");
    expect(await otherAccountProblem()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(7);
  });
});

describe("erros e «Testar conexão»", () => {
  it("código conhecido em português; desconhecido usa o texto da Meta", () => {
    expect(whatsappErrorText({ code: 190 })).toMatch(/Token.*\(190\)/);
    expect(whatsappErrorText({ code: 9, message: "x" })).toBe("x (9)");
    expect(whatsappErrorText(undefined, 500)).toBe("HTTP 500");
  });
  const good: DiagnosticsInput = {
    env: { token: true, phoneNumberId: NUMBER, businessAccountId: "777", appSecret: true, verifyToken: true },
    token: { ok: true, data: { data: { is_valid: true, app_id: "A", application: "App", expires_at: 0, scopes: ["whatsapp_business_messaging", "whatsapp_business_management"] } } },
    phone: { ok: true, data: { display_phone_number: "+55 88", status: "CONNECTED", health_status: { can_send_message: "AVAILABLE" } } },
    accountPhones: { ok: true, data: { data: [{ id: NUMBER }] } },
    subscribedApps: { ok: true, data: { data: [{ whatsapp_business_api_data: { id: "A", name: "App" } }] } },
    lastInboundAt: "2026-12-26T00:00:00.000Z",
    now: Date.parse("2026-12-26T10:00:00.000Z"),
  };
  const state = (input: DiagnosticsInput, key: string) => whatsappChecks(input).find((c) => c.key === key)?.state;
  it("tudo certo", () => {
    expect(whatsappChecks(good).every((c) => c.state === "ok")).toBe(true);
  });
  it("aponta credencial, permissão, número migrado, app não assinado e dois apps", () => {
    // Outro sistema assinado na mesma conta não vale pelo app do INTEROS.
    const app = (id: string, name: string) => ({ whatsapp_business_api_data: { id, name } });
    const two = (apps: ReturnType<typeof app>[]): DiagnosticsInput => ({ ...good, env: { ...good.env, appId: "501" }, subscribedApps: { ok: true, data: { data: apps } } });
    expect(state(two([app("900", "Outro sistema")]), "assinatura")).toBe("erro");
    expect(state(two([app("900", "Outro sistema"), app("501", "Recebe")]), "assinatura")).toBe("ok");
    expect(whatsappChecks({ ...good, env: { ...good.env, token: false } })).toMatchObject([{ key: "credenciais", state: "erro" }]);
    expect(state({ ...good, token: { ok: true, data: { data: { is_valid: true, scopes: [] } } } }, "permissoes")).toBe("erro");
    expect(state({ ...good, accountPhones: { ok: true, data: { data: [{ id: "222" }] } } }, "conta")).toBe("erro");
    expect(state({ ...good, subscribedApps: { ok: true, data: { data: [] } } }, "assinatura")).toBe("erro");
    expect(state({ ...good, subscribedApps: { ok: true, data: { data: [{ whatsapp_business_api_data: { id: "B" } }] } } }, "assinatura")).toBe("info");
  });

  type Part = NonNullable<NonNullable<NonNullable<NonNullable<DiagnosticsInput["phone"]>["data"]>["health_status"]>["entities"]>[number];
  /** O número como a Meta responde: o resumo dela e cada parte (número, conta, empresa e app). */
  const phoneWith = (can_send_message: string, ...entities: Part[]): DiagnosticsInput => ({ ...good, phone: { ok: true, data: { ...good.phone!.data, health_status: { can_send_message, entities } } } });
  const check = (input: DiagnosticsInput, key: string) => whatsappChecks(input).find((c) => c.key === key);

  it("número em outra conta: aponta a conta certa, para trocar num toque", () => {
    const other = phoneWith("AVAILABLE", { entity_type: "WABA", id: "888", can_send_message: "AVAILABLE" });
    const listed = { ok: true, data: { data: [{ id: "222", display_phone_number: "+55 71" }] } };
    expect(check({ ...other, accountPhones: listed }, "conta")).toMatchObject({ state: "erro", rightAccountId: "888", detail: "O número que envia está em outra conta, a de ID 888. A conta preenchida tem: +55 71 (ID 222).", fix: expect.stringContaining("Troque o WABA ID por 888.") });
    // Conta errada e sem acesso a ela: a certa ainda aparece.
    expect(check({ ...other, accountPhones: { ok: false, error: { code: 100, message: "sem acesso" } } }, "conta")?.rightAccountId).toBe("888");
    expect(check(phoneWith("AVAILABLE", { entity_type: "WABA", id: "777", can_send_message: "AVAILABLE" }), "conta")).toMatchObject({ state: "ok" });
    // O número está na lista da conta preenchida: ela tem a palavra final.
    expect(check(other, "conta")).toMatchObject({ state: "ok" });
  });
  it("aviso só de ligação não é problema de mensagem; cartão que falta é dito em português", () => {
    const sip = (code: number) => ({ errors: [{ error_code: code, error_description: "SIP is not enabled", possible_solution: "Enable SIP" }] });
    const parts: Part[] = [
      { entity_type: "PHONE_NUMBER", id: NUMBER, can_send_message: "AVAILABLE", ...sip(138024) },
      { entity_type: "WABA", id: "777", can_send_message: "AVAILABLE" },
      { entity_type: "APP", id: "42", can_send_message: "AVAILABLE", ...sip(138025) },
    ];
    expect(check(phoneWith("BLOCKED", ...parts), "saude")).toMatchObject({ state: "ok" });

    const payment = { error_code: 141006, error_description: "There is an error with the payment method.", possible_solution: "Please add a new payment method to the account." };
    const noCard = check(phoneWith("BLOCKED", parts[0], { ...parts[1], can_send_message: "BLOCKED", errors: [payment] }, parts[2]), "saude");
    expect(noCard).toMatchObject({ state: "erro", detail: expect.stringContaining("sem cartão válido"), fix: expect.stringContaining("Adicionar forma de pagamento") });
    expect(noCard?.detail).not.toMatch(/SIP|payment/);

    const banned = { error_code: 141010, error_description: "Restricted.", possible_solution: "Appeal." };
    expect(check(phoneWith("LIMITED", { entity_type: "BUSINESS", can_send_message: "LIMITED", errors: [banned] }), "saude")).toMatchObject({ state: "atencao", detail: "Restricted. Appeal." });
  });
});

describe("dados da Meta digitados na tela", () => {
  const base = { label: "", displayPhone: "", appId: " 123456789012345 ", businessAccountId: "", phoneNumberId: "", token: "", appSecret: "", verifyToken: " " };
  it("apara, e segredo vazio fica de fora (mantém o atual)", () => {
    const r = whatsappCredentialsSchema.parse(base);
    expect(r.appId).toBe("123456789012345");
    expect([r.token, r.appSecret, r.verifyToken]).toEqual([undefined, undefined, undefined]);
  });
  it("recusa o telefone no lugar do ID e segredo pela metade", () => {
    const message = (over: Partial<typeof base>) => whatsappCredentialsSchema.safeParse({ ...base, ...over }).error?.issues[0]?.message;
    expect(message({ phoneNumberId: "5571999990000" })).toContain("parece o telefone");
    expect(message({ token: "EAAcurto" })).toContain("incompleto");
    expect(message({ appSecret: "abc" })).toContain("32");
    expect(message({ verifyToken: "curto" })).toContain("12");
    expect(message({ phoneNumberId: "109876543210987", token: "E".repeat(180), appSecret: "a1".repeat(16), verifyToken: "interos-abc123def" })).toBeUndefined();
  });
});
