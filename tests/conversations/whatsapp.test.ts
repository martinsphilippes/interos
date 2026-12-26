import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseWhatsappWebhook, type MetaMessage } from "@/domain/whatsapp-inbound";
import { attachmentProblem, isInlineMedia, mediaLabel, mediaRetryDelayMs, receivedFileName, receivedMimeType } from "@/domain/whatsapp-media";
import { whatsappErrorText } from "@/domain/whatsapp-errors";
import { whatsappChecks, type DiagnosticsInput } from "@/domain/whatsapp-diagnostics";
import { parseByteRange } from "@/domain/stored-files";
import { toInternationalDigits } from "@/components/clients/contact-links";
import { downloadWhatsappMedia, listWhatsappTemplates, sendWhatsappMedia, sendWhatsappText } from "@/server/integrations/whatsapp-cloud";

const NUMBER = "111";
const payload = (messages: MetaMessage[], phoneNumberId = NUMBER) => ({
  entry: [{ changes: [{ value: { metadata: { phone_number_id: phoneNumberId }, contacts: [{ wa_id: "558899990000", profile: { name: "Ana" } }], messages: messages.map((m) => ({ from: "558899990000", id: "wamid.1", timestamp: "1766700000", ...m })) } }] }],
});
const one = (m: MetaMessage) => parseWhatsappWebhook(payload([m]), NUMBER).messages[0];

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
    expect(await sendWhatsappText("5588999990000", "oi")).toEqual({ ok: false, error: expect.stringContaining("acesso avançado") });
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await sendWhatsappText("5588999990000", "oi")).toEqual({ ok: false, error: "Falha de rede ao chamar a Meta" });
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
    const root = "https://graph.facebook.com/v21.0/777/message_templates";
    fetchMock.mockResolvedValueOnce(json({ data: [{ id: "1" }], paging: { next: `${root}?after=a` } })).mockResolvedValueOnce(json({ data: [{ id: "2" }], paging: { next: "https://outro.com/?a" } }));
    expect(await listWhatsappTemplates()).toMatchObject({ ok: true, templates: [{ id: "1" }, { id: "2" }] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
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
    expect(whatsappChecks({ ...good, env: { ...good.env, token: false } })).toMatchObject([{ key: "credenciais", state: "erro" }]);
    expect(state({ ...good, token: { ok: true, data: { data: { is_valid: true, scopes: [] } } } }, "permissoes")).toBe("erro");
    expect(state({ ...good, accountPhones: { ok: true, data: { data: [{ id: "222" }] } } }, "conta")).toBe("erro");
    expect(state({ ...good, subscribedApps: { ok: true, data: { data: [] } } }, "assinatura")).toBe("erro");
    expect(state({ ...good, subscribedApps: { ok: true, data: { data: [{ whatsapp_business_api_data: { id: "B" } }] } } }, "assinatura")).toBe("info");
  });
});
