/** Avisos no aparelho (Web Push): cifra da RFC 8291, assinatura da RFC 8292 e o que o servidor aceita chamar. */
import { createPublicKey, verify } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encryptPush, isPushEndpoint, isPushKeys, pushPublicKey, sendPush, vapidHeader } from "@/server/integrations/web-push";

const bytes = (v: string) => Buffer.from(v, "base64url");
/** Seção 5 e Apêndice A da RFC 8291. */
const DEVICE = { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" };
const RFC_BODY = "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("cifra e assinatura", () => {
  it("bate com o exemplo da RFC 8291, byte a byte", () => {
    const body = encryptPush(DEVICE, "When I grow up, I want to be a watermelon", { salt: bytes("DGv6ra1nlYgDCS1FRnbzlw"), privateKey: bytes("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw") });
    expect(body.toString("base64url")).toBe(RFC_BODY);
  });

  it("dois avisos iguais nunca saem iguais", () => {
    expect(encryptPush(DEVICE, "oi").equals(encryptPush(DEVICE, "oi"))).toBe(false);
  });

  it("a assinatura confere com a chave pública, vale para um serviço só e expira em até 24 horas", () => {
    vi.stubEnv("SESSION_COOKIE_SECRET", "um-segredo-de-teste");
    const now = Date.parse("2026-12-10T12:00:00Z");
    const [, token, key] = /^vapid t=(.+), k=(.+)$/.exec(vapidHeader("https://web.push.apple.com/abc", "https://sistema.example", now))!;
    expect(key).toBe(pushPublicKey());
    const [head, claims, signature] = token.split(".");
    const pub = bytes(key);
    const jwk = createPublicKey({ key: { kty: "EC", crv: "P-256", x: pub.subarray(1, 33).toString("base64url"), y: pub.subarray(33).toString("base64url") }, format: "jwk" });
    expect(verify("sha256", Buffer.from(`${head}.${claims}`), { key: jwk, dsaEncoding: "ieee-p1363" }, bytes(signature))).toBe(true);
    const data = JSON.parse(bytes(claims).toString()) as { aud: string; exp: number; sub: string };
    expect(data).toMatchObject({ aud: "https://web.push.apple.com", sub: "https://sistema.example" });
    expect(data.exp * 1000 - now).toBeLessThanOrEqual(86_400_000);
  });

  it("a chave sai do segredo do sistema: a mesma sempre, outra se ele mudar", () => {
    vi.stubEnv("SESSION_COOKIE_SECRET", "a");
    const first = pushPublicKey();
    expect(pushPublicKey()).toBe(first);
    expect(bytes(first)).toHaveLength(65);
    vi.stubEnv("SESSION_COOKIE_SECRET", "b");
    expect(pushPublicKey()).not.toBe(first);
  });
});

describe("envio", () => {
  it("só chama os serviços de avisos dos navegadores", () => {
    for (const ok of ["https://fcm.googleapis.com/fcm/send/x", "https://web.push.apple.com/x", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://db5p.notify.windows.com/w/?token=x"]) expect(isPushEndpoint(ok), ok).toBe(true);
    for (const bad of ["http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.com/x", "https://evil.com/fcm.googleapis.com", "https://169.254.169.254/latest", "https://fcm.googleapis.com:8443/x", "https://user@fcm.googleapis.com/x", "https://evilpush.apple.com.br/", "não é endereço"]) expect(isPushEndpoint(bad), bad).toBe(false);
    expect(isPushKeys(DEVICE.p256dh, DEVICE.auth)).toBe(true);
    expect(isPushKeys("abc", DEVICE.auth)).toBe(false);
  });

  it("diz se foi, se o aparelho sumiu ou se falhou, sem lançar", async () => {
    const answers = [new Response(null, { status: 201 }), new Response(null, { status: 410 }), new Response(null, { status: 500 })];
    const calls: RequestInit[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      calls.push(init);
      const next = answers.shift();
      if (!next) throw new Error("rede");
      return next;
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const target = { endpoint: "https://fcm.googleapis.com/fcm/send/x", ...DEVICE };
    const send = () => sendPush(target, { title: "Guia nova", body: "x".repeat(9000), url: "/app/alfa" }, "https://sistema.example");
    expect([await send(), await send(), await send(), await send()]).toEqual(["enviado", "sumiu", "falhou", "falhou"]);
    expect((calls[0].body as Uint8Array).byteLength).toBeLessThan(4096);
    expect(await sendPush({ ...target, endpoint: "https://interno.example/x" }, { title: "", body: "", url: "" }, "https://x")).toBe("sumiu");
    expect(calls).toHaveLength(4);
  });
});
