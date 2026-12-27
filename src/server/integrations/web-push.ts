import "server-only";
/**
 * Avisos no celular e no computador (Web Push), sem serviço de terceiros, custo ou biblioteca: o servidor fala direto com
 * o serviço de avisos do navegador (Google, Apple, Mozilla, Microsoft). O texto vai cifrado para o aparelho
 * (RFC 8291); o serviço não lê.
 *
 * A chave do servidor (VAPID, RFC 8292) é derivada de SESSION_COOKIE_SECRET: não há variável nova. Trocar o segredo troca
 * a chave, e cada aparelho se inscreve de novo sozinho ao abrir o app (ver `AppDevice.key`).
 */
import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign, type ECDH, type KeyObject } from "node:crypto";

export interface PushTarget {
  endpoint: string;
  /** Chave pública e segredo do aparelho, em base64url. */
  p256dh: string;
  auth: string;
}
export interface PushMessage {
  title: string;
  body: string;
  /** Onde o toque leva (caminho do app). */
  url: string;
  icon?: string;
  /** Avisos com a mesma etiqueta se substituem no aparelho. */
  tag?: string;
}
/** `sumiu`: o aparelho cancelou ou trocou a inscrição; não adianta tentar de novo. */
export type PushResult = "enviado" | "sumiu" | "falhou";

const CURVE = "prime256v1";
const TIMEOUT_MS = 10_000;
/** O serviço guarda o aviso por este tempo, se o aparelho estiver desligado. */
const TTL_SECONDS = 2 * 86_400;
const TOKEN_SECONDS = 12 * 3600;
const RECORD_SIZE = 4096;
/** Serviços de avisos dos navegadores: o endereço vem do aparelho, e o servidor não chama nenhum outro. */
const HOSTS = [/^fcm\.googleapis\.com$/, /^(?:.+\.)?push\.services\.mozilla\.com$/, /^(?:.+\.)?push\.apple\.com$/, /^(?:.+\.)?notify\.windows\.com$/];

const b64 = (v: Uint8Array | string) => Buffer.from(v).toString("base64url");
const bytes = (v: string) => Buffer.from(v, "base64url");

function serverKey(): { pair: ECDH; key: KeyObject } {
  const secret = process.env.SESSION_COOKIE_SECRET;
  if (!secret && process.env.NODE_ENV === "production") throw new Error("SESSION_COOKIE_SECRET não configurado");
  const pair = createECDH(CURVE);
  let d = Buffer.alloc(0);
  // Um em quatro bilhões dos valores não serve como chave desta curva: tenta o seguinte.
  for (let n = 0; ; n++) {
    d = Buffer.from(hkdfSync("sha256", secret ?? "dev-only-secret", "", `interos-web-push-v1:${n}`, 32));
    try {
      pair.setPrivateKey(d);
      break;
    } catch {
      if (n > 10) throw new Error("Chave dos avisos não pôde ser derivada");
    }
  }
  const pub = pair.getPublicKey();
  return { pair, key: createPrivateKey({ key: { kty: "EC", crv: "P-256", x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)), d: b64(d) }, format: "jwk" }) };
}

let cached: { secret: string | undefined; value: ReturnType<typeof serverKey> } | undefined;
function vapid() {
  const secret = process.env.SESSION_COOKIE_SECRET;
  if (!cached || cached.secret !== secret) cached = { secret, value: serverKey() };
  return cached.value;
}

/** Chave pública com que o aparelho se inscreve. */
export const pushPublicKey = (): string => b64(vapid().pair.getPublicKey());

/** O aparelho informou um endereço que o servidor pode chamar? */
export function isPushEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && !url.port && !url.username && endpoint.length <= 1000 && HOSTS.some((h) => h.test(url.hostname));
  } catch {
    return false;
  }
}
export const isPushKeys = (p256dh: string, auth: string): boolean => bytes(p256dh).length === 65 && bytes(p256dh)[0] === 4 && bytes(auth).length === 16;

/** Corpo cifrado para o aparelho (aes128gcm, um registro). `fixed` só nos testes, com o exemplo da RFC 8291. */
export function encryptPush(target: Pick<PushTarget, "p256dh" | "auth">, text: string, fixed?: { salt: Buffer; privateKey: Buffer }): Buffer {
  const device = bytes(target.p256dh);
  const once = createECDH(CURVE);
  if (fixed) once.setPrivateKey(fixed.privateKey);
  else once.generateKeys();
  const mine = once.getPublicKey();
  const secret = Buffer.from(hkdfSync("sha256", once.computeSecret(device), bytes(target.auth), Buffer.concat([Buffer.from("WebPush: info\0"), device, mine]), 32));
  const salt = fixed?.salt ?? randomBytes(16);
  const key = Buffer.from(hkdfSync("sha256", secret, salt, "Content-Encoding: aes128gcm\0", 16));
  const nonce = Buffer.from(hkdfSync("sha256", secret, salt, "Content-Encoding: nonce\0", 12));
  const cipher = createCipheriv("aes-128-gcm", key, nonce);
  // O 2 no fim marca o último registro.
  const sealed = Buffer.concat([cipher.update(text, "utf8"), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(RECORD_SIZE);
  return Buffer.concat([salt, size, Buffer.from([mine.length]), mine, sealed]);
}

/** Prova de quem está mandando, para o serviço de avisos daquele endereço. */
export function vapidHeader(endpoint: string, contact: string, nowMs = Date.now()): string {
  const { key, pair } = vapid();
  const head = b64(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = b64(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(nowMs / 1000) + TOKEN_SECONDS, sub: contact }));
  const signature = sign("sha256", Buffer.from(`${head}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${head}.${claims}.${b64(signature)}, k=${b64(pair.getPublicKey())}`;
}

/** O registro tem 4.096 bytes e a Apple não aceita mais que isso: o texto do aviso é curto de propósito. */
const MAX_BODY = 1200;
const clip = (v: string, max: number) => (v.length > max ? `${v.slice(0, max - 1)}…` : v);

/** Manda um aviso a um aparelho. `contact`: endereço https do sistema (a Apple exige). Não lança. */
export async function sendPush(target: PushTarget, message: PushMessage, contact: string): Promise<PushResult> {
  if (!isPushEndpoint(target.endpoint)) return "sumiu";
  try {
    const body = encryptPush(target, JSON.stringify({ ...message, title: clip(message.title, 120), body: clip(message.body, MAX_BODY) }));
    const response = await fetch(target.endpoint, {
      method: "POST",
      headers: { authorization: vapidHeader(target.endpoint, contact), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: String(TTL_SECONDS), urgency: "normal" },
      body: new Uint8Array(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
    });
    if (response.ok) return "enviado";
    if (response.status === 404 || response.status === 410) return "sumiu";
    console.error(`[web-push] ${new URL(target.endpoint).hostname} respondeu HTTP ${response.status}`);
  } catch (error) {
    console.error(`[web-push] falha ao avisar por ${new URL(target.endpoint).hostname}`, error instanceof Error ? error.message : error);
  }
  return "falhou";
}
