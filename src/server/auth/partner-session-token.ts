/**
 * Portal do Contador — token do cookie de sessão do parceiro (puro: sem banco nem `next/headers`, testável).
 *
 * Formato igual ao da sessão interna ("<payload base64url>.<HMAC-SHA256 base64url>"), com payload
 * `{ uid, oid, iat, iatMs, exp, via, rem? }`: `uid` é a pessoa (`pu_…`), `oid` o escritório ativo, `via` como a
 * identidade foi conferida (`auth` = Supabase Auth; `demo` = acesso rápido, só fora de produção) e `rem: false` quando a
 * pessoa não pediu para lembrar o acesso (a troca de escritório reemite o cookie do mesmo jeito). A chave é derivada do
 * mesmo segredo com RÓTULO PRÓPRIO: um cookie do parceiro nunca vale como cookie interno, nem o contrário.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { isPartnerUserId } from "@/domain/partners/types";
import type { SessionVia } from "./session-lock";
import { renewalDue } from "./session-token";

export const PARTNER_SESSION_COOKIE = "interos_partner_session";
export const PARTNER_SESSION_DAYS = 14;

export interface PartnerSessionPayload {
  uid: string;
  oid: string;
  iat: number;
  iatMs: number;
  exp: number;
  via?: SessionVia;
  /** false: cookie só da sessão do navegador ("lembrar meu acesso" desmarcado). Ausente = lembrar. */
  rem?: false;
}

function partnerSessionKey(): Buffer {
  const secret = process.env.SESSION_COOKIE_SECRET;
  if (!secret && process.env.NODE_ENV === "production") throw new Error("SESSION_COOKIE_SECRET não configurado");
  return createHmac("sha256", secret ?? "dev-only-secret").update("interos-partner-session-v1").digest();
}

function sign(payload: string): string {
  return createHmac("sha256", partnerSessionKey()).update(payload).digest("base64url");
}

export function encodePartnerSession(uid: string, oid: string, via: SessionVia, nowMs = Date.now(), remember = true): string {
  const iatMs = Math.floor(nowMs);
  const iat = Math.floor(iatMs / 1000);
  const body: PartnerSessionPayload = { uid, oid, iat, iatMs, exp: iat + PARTNER_SESSION_DAYS * 24 * 60 * 60, via, ...(remember ? {} : { rem: false as const }) };
  const payload = Buffer.from(JSON.stringify(body)).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

/** Payload de um cookie válido (assinatura, validade e forma), ou null. */
export function decodePartnerSession(token: string, nowMs = Date.now()): PartnerSessionPayload | null {
  const [payload, mac, extra] = token.split(".");
  if (!payload || !mac || extra !== undefined) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<PartnerSessionPayload>;
    if (typeof data.uid !== "string" || !isPartnerUserId(data.uid)) return null;
    if (typeof data.oid !== "string" || !data.oid) return null;
    if (typeof data.iat !== "number" || typeof data.exp !== "number" || typeof data.iatMs !== "number" || !Number.isFinite(data.iatMs)) return null;
    if (data.exp * 1000 <= nowMs) return null;
    const via: SessionVia | undefined = data.via === "auth" ? "auth" : data.via === "demo" ? "demo" : undefined;
    return { uid: data.uid, oid: data.oid, iat: data.iat, iatMs: data.iatMs, exp: data.exp, ...(via ? { via } : {}), ...(data.rem === false ? { rem: false as const } : {}) };
  } catch {
    return null;
  }
}

/** Cookie com a validade renovada pelo uso (mesma regra da sessão interna, session-token.ts), ou null. */
export function renewPartnerSession(token: string, nowMs = Date.now()): string | null {
  const session = decodePartnerSession(token, nowMs);
  if (!session || session.rem === false || !renewalDue(session.exp, nowMs, PARTNER_SESSION_DAYS)) return null;
  const body: PartnerSessionPayload = { ...session, exp: Math.floor(nowMs / 1000) + PARTNER_SESSION_DAYS * 24 * 60 * 60 };
  const payload = Buffer.from(JSON.stringify(body)).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

/**
 * A sessão do parceiro vale? Em produção, só login verificado (`auth`): o acesso rápido nunca abre o portal e cookie
 * sem a marca é recusado (não só travado, como na sessão interna). Fora de produção vale também `demo`.
 */
export function partnerSessionAllowed(via: SessionVia | undefined, production: boolean): boolean {
  if (via === "auth") return true;
  return !production && via === "demo";
}
