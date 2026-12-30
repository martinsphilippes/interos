/**
 * ConnectInter (seção 8.9): o que se pede à Meta para ligar o número de um escritório, e como cada recusa vira português.
 * Sem banco: as respostas são as da documentação dela.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatApp, chatOn } from "@/server/integrations/chat-app";
import { accountNumbers, accountOf, answersChallenge, authorizeUrl, exchangeCode, numberHealth, readGrant, registerNumber, requestSync, subscribeAccount, unsubscribeAccount } from "@/server/integrations/meta-connect";
import { seal } from "@/server/integrations/vault";

const ENV = { CONNECTINTER_META_APP_ID: " 9001 ", CONNECTINTER_META_APP_SECRET: "segredo", CONNECTINTER_META_CONFIG_ID: "77", CONNECTINTER_META_VERIFY_TOKEN: "senha" };
const APP = { appId: "9001", appSecret: "segredo", configId: "77", verifyToken: "senha" };
const NOW = new Date("2026-12-10T12:00:00Z");

let calls: { url: string; method?: string; auth: string | null; body: unknown }[] = [];
function meta(json: unknown, status = 200) {
  calls = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url: url.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+/, ""), method: init.method, auth: new Headers(init.headers).get("authorization"), body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (json instanceof Error) throw json;
    return Response.json(json, { status });
  });
}
const refusal = (code: number, message = "x", more: object = {}) => ({ error: { code, message, ...more } });
const silence = new TypeError("fetch failed");

beforeEach(() => {
  for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("o aplicativo", () => {
  it("só existe com as quatro variáveis", () => {
    expect(chatApp()).toEqual(APP);
    for (const name of Object.keys(ENV)) {
      vi.stubEnv(name, "  ");
      expect([chatApp(), chatOn()]).toEqual([null, false]);
      vi.stubEnv(name, ENV[name as keyof typeof ENV]);
    }
    expect(chatOn()).toBe(true);
  });

  it("a Meta confere o endereço com a senha combinada", () => {
    const ask = (query: Record<string, string>) => answersChallenge(APP, new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": "senha", "hub.challenge": "42", ...query }));
    expect(ask({})).toBe("42");
    expect([ask({ "hub.verify_token": "senhA" }), ask({ "hub.verify_token": "" }), ask({ "hub.mode": "unsubscribe" })]).toEqual([null, null, null]);
    expect(answersChallenge(null, new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": "", "hub.challenge": "42" }))).toBeNull();
  });
});

describe("a chave do escritório", () => {
  const BACK = "https://interos.com.br/portal-contador/conversas/ajustes";

  it("a página da Meta recebe o que o escritório vai autorizar, e nunca o segredo", () => {
    const url = new URL(authorizeUrl(APP, BACK, "sorteado"));
    expect(`${url.origin}${url.pathname}`).toMatch(/^https:\/\/www\.facebook\.com\/v\d+\.0\/dialog\/oauth$/);
    expect(Object.fromEntries(url.searchParams)).toEqual({ client_id: "9001", config_id: "77", redirect_uri: BACK, state: "sorteado", response_type: "code", override_default_response_type: "true", extras: '{"version":"v5","features":[]}' });
    expect(url.href).not.toMatch(/segredo|senha/);
  });

  it("vem do código da volta, com o endereço da ida e sem cabeçalho de autorização", async () => {
    meta({ access_token: "chave", token_type: "bearer" });
    expect(await exchangeCode(APP, "a b&c", BACK)).toEqual({ ok: true, token: "chave" });
    expect(calls).toEqual([{ url: `/oauth/access_token?client_id=9001&client_secret=segredo&redirect_uri=${encodeURIComponent(BACK)}&code=a+b%26c`, method: "GET", auth: null, body: undefined }]);
  });

  it("código vencido, resposta vazia e queda de rede", async () => {
    meta(refusal(100, "This authorization code has expired."), 400);
    expect(await exchangeCode(APP, "x", BACK)).toEqual({ ok: false, code: 100, lost: false, error: "A Meta não deixou ligar o número: This authorization code has expired (código 100). Tente de novo e, se continuar, avise a Intercert." });
    meta({});
    expect(await exchangeCode(APP, "x", BACK)).toMatchObject({ ok: false });
    meta(silence);
    expect(await exchangeCode(APP, "x", BACK)).toEqual({ ok: false, code: undefined, lost: false, error: "O WhatsApp não respondeu. Tente de novo em alguns minutos." });
  });

  it("diz quais contas alcança e até quando vale", async () => {
    meta({ data: { expires_at: 1_800_000_000, granular_scopes: [{ scope: "whatsapp_business_management", target_ids: ["2", "1"] }, { scope: "whatsapp_business_messaging", target_ids: ["2"] }, { scope: "business_management", target_ids: ["9"] }] } });
    expect(await readGrant(APP, "chave&")).toEqual({ ok: true, accounts: ["2", "1"], expiresAt: new Date(1_800_000_000_000).toISOString() });
    expect(calls[0]).toMatchObject({ url: "/debug_token?input_token=chave%26", auth: "Bearer 9001|segredo" });
    meta({ data: { expires_at: 0 } });
    expect(await readGrant(APP, "chave")).toEqual({ ok: true, accounts: [] });
    meta(refusal(190), 400);
    expect(await readGrant(APP, "chave")).toMatchObject({ ok: false, lost: true });
  });
});

describe("os números da conta", () => {
  it("o do celular não se registra; o novo, sim; o já registrado na API, não", async () => {
    meta({
      data: [
        { id: "1", display_phone_number: "+55 88 99999-0001", verified_name: " Alfa ", is_on_biz_app: true, platform_type: "NOT_APPLICABLE" },
        { id: "2", display_phone_number: "+55 88 3511-0000", verified_name: "Alfa", platform_type: "NOT_APPLICABLE", status: "PENDING" },
        { id: "3", display_phone_number: "+55 88 3511-0001", platform_type: "CLOUD_API", status: "CONNECTED" },
        { id: "4", display_phone_number: "+55 88 3511-0002", platform_type: "CLOUD_API", status: "DISCONNECTED" },
        { id: "5", display_phone_number: "" },
      ],
    });
    const read = await accountNumbers("chave", "80/01");
    expect(read.ok && read.numbers.map((n) => [n.id, n.phone, n.name, n.onApp, n.registered])).toEqual([
      ["1", "5588999990001", "Alfa", true, true],
      ["2", "558835110000", "Alfa", false, false],
      ["3", "558835110001", "", false, true],
      ["4", "558835110002", "", false, false],
    ]);
    expect(calls[0]).toMatchObject({ url: expect.stringMatching(/^\/80%2F01\/phone_numbers\?fields=/), auth: "Bearer chave" });
  });

  it("assina, deixa de assinar, registra e pede as sincronizações", async () => {
    meta({ success: true });
    expect(await subscribeAccount("chave", "8001")).toEqual({ ok: true });
    await unsubscribeAccount("chave", "8001");
    expect(await registerNumber("chave", "555", "012345")).toEqual({ ok: true });
    expect(await requestSync("chave", "555", "history")).toBe(true);
    expect(calls.map((c) => [c.method, c.url, c.body])).toEqual([
      ["POST", "/8001/subscribed_apps", undefined],
      ["DELETE", "/8001/subscribed_apps", undefined],
      ["POST", "/555/register", { messaging_product: "whatsapp", pin: "012345" }],
      ["POST", "/555/smb_app_data", { messaging_product: "whatsapp", sync_type: "history" }],
    ]);
  });

  it("só o código errado pede o do escritório; as outras recusas dizem o que fazer", async () => {
    meta(refusal(133005), 400);
    expect(await registerNumber("chave", "555", "1")).toEqual({ ok: false, wrongPin: true, error: "O código não confere. É o da confirmação em duas etapas deste número." });
    meta(refusal(133016), 400);
    expect(await registerNumber("chave", "555", "1")).toEqual({ ok: false, code: 133016, lost: false, error: "O número foi ligado e desligado muitas vezes. A Meta só libera daqui a três dias." });
    meta(refusal(2593109), 400);
    expect(await requestSync("chave", "555", "history")).toBe(false);
  });
});

describe("a saúde do número", () => {
  const account = () => accountOf({ tokenSealed: seal("chave"), numberId: "555", wabaId: "8001" });

  it("traduz situação, qualidade, limite e problemas", async () => {
    meta({ display_phone_number: "+55 88 3511-0000", verified_name: "Alfa", is_on_biz_app: true, quality_rating: "RED", whatsapp_business_manager_messaging_limit: "TIER_UNLIMITED", health_status: { can_send_message: "BLOCKED", entities: [{ errors: [{ error_code: 131042 }] }, { errors: [{ error_code: 999, error_description: "Algo novo." }] }, {}] } });
    expect(await numberHealth(account(), NOW)).toEqual({
      ok: true,
      onApp: true,
      name: "Alfa",
      phone: "558835110000",
      health: { at: NOW.toISOString(), sends: "nao", quality: "baixa", dailyLimit: null, problems: ["Falta acertar a forma de pagamento da conta no Gerenciador do WhatsApp.", "A Meta aponta um problema: Algo novo (código 999). Veja no Gerenciador do WhatsApp."] },
    });
    // O que ela não disser não vira problema.
    meta({ id: "555" });
    expect(await numberHealth(account(), NOW)).toEqual({ ok: true, onApp: false, health: { at: NOW.toISOString(), sends: "sim", problems: [] } });
  });

  it("separa o acesso perdido da falha passageira", async () => {
    const lost = async (code: number) => {
      meta(refusal(code), 400);
      const check = await numberHealth(account(), NOW);
      return !check.ok && check.lost;
    };
    expect([await lost(190), await lost(200), await lost(10), await lost(2), await lost(131000)]).toEqual([true, true, true, false, false]);
    meta(silence);
    expect(await numberHealth(account(), NOW)).toEqual({ ok: false, lost: false, error: "O WhatsApp não respondeu. Tente de novo em alguns minutos." });
    calls = [];
    // Sem a chave guardada, nem pergunta.
    expect(await numberHealth(accountOf({ numberId: "555", wabaId: "8001" }), NOW)).toMatchObject({ ok: false, lost: true });
    expect(calls).toEqual([]);
  });

  it("a recusa de uma mensagem sai no texto de quem atende", () => {
    const explain = account().explain!;
    expect(explain({ ok: false, status: 400, error: { code: 131047, message: "Re-engagement message" } } as never)).toBe("Passaram 24 horas desde a última mensagem do cliente. Mande um modelo.");
    expect(explain({ ok: false, status: 400, error: { code: 424242, message: "Nova", error_data: { details: "Detalhe da Meta." } } } as never)).toBe("O WhatsApp recusou a mensagem: Detalhe da Meta (código 424242).");
  });
});
