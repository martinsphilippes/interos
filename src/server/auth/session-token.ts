/**
 * Token do cookie de sessão da equipe interna (puro: sem banco nem `next/headers`), usado pelo servidor (session.ts) e
 * pelo proxy (src/proxy.ts), que renova a validade.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { SessionVia } from "./session-lock";

export const SESSION_COOKIE = "interos_session";
export const SESSION_DAYS = 14;
const DAY_SECONDS = 24 * 60 * 60;

/** Já dá para renovar? No máximo uma vez por dia de uso, para não regravar o cookie a cada página. */
export function renewalDue(exp: number, nowMs: number, days = SESSION_DAYS): boolean {
  return exp - nowMs / 1000 < (days - 1) * DAY_SECONDS;
}

/*
 * Cookie de sessão do INTEROS: "<payload base64url>.<HMAC-SHA256 base64url>", payload { uid, iat, iatMs, exp, via, rem? }
 * (`iat` e `exp` em segundos; `iatMs`, a hora da sessão em milissegundos). Emitido só pelo servidor depois que o
 * Supabase Auth confirma a identidade (/api/auth/session, via "auth") ou no acesso rápido do modo demonstração (via
 * "demo"). A marca `via` está dentro do trecho assinado: não dá para trocar nem retirar. Cookie emitido antes da marca
 * existir volta com `via` indefinido e é tratado como não verificado (travado como o acesso rápido). Revogação:
 * cookies com hora anterior a users.sessionsRevokedAt são recusados (sessionIssuedMs; cookie antigo, sem `iatMs`,
 * usa o segundo do `iat` — arredondado para baixo, então cai também no mesmo segundo do corte).
 * Renovação: quem marcou "Lembrar meu acesso" (`rem: true`) ganha mais SESSION_DAYS ao usar o sistema (src/proxy.ts).
 * Só o `exp` muda: a hora da sessão fica a da entrada, então um corte continua derrubando o cookie renovado.
 */
export interface SessionPayload {
  uid: string;
  iat: number;
  /** Hora da sessão em ms (cookies anteriores a este campo não têm). */
  iatMs?: number;
  exp: number;
  via?: SessionVia;
  /** A pessoa pediu para lembrar o acesso: a validade se renova com o uso. Ausente (cookie antigo ou sem lembrar) = não. */
  rem?: true;
}

/** Hora da sessão em ms, para comparar com users.sessionsRevokedAt. */
export function sessionIssuedMs(session: Pick<SessionPayload, "iat" | "iatMs">): number {
  return session.iatMs ?? session.iat * 1000;
}

function sessionKey(): Buffer {
  const secret = process.env.SESSION_COOKIE_SECRET;
  if (!secret && process.env.NODE_ENV === "production") throw new Error("SESSION_COOKIE_SECRET não configurado");
  // Chave derivada com rótulo próprio: o mesmo segredo assina os tokens do CSAT sem que um sirva para o outro.
  return createHmac("sha256", secret ?? "dev-only-secret").update("interos-session-v1").digest();
}

function sign(payload: string): string {
  return createHmac("sha256", sessionKey()).update(payload).digest("base64url");
}

export function encodeSession(uid: string, via: SessionVia, nowMs = Date.now(), remember = false): string {
  const iatMs = Math.floor(nowMs);
  const iat = Math.floor(iatMs / 1000);
  const payload = Buffer.from(JSON.stringify({ uid, iat, iatMs, exp: iat + SESSION_DAYS * 24 * 60 * 60, via, ...(remember ? { rem: true as const } : {}) } satisfies SessionPayload)).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

/** Payload de um cookie válido (assinatura e validade), ou null. */
export function decodeSession(token: string, nowMs = Date.now()): SessionPayload | null {
  const [payload, mac, extra] = token.split(".");
  if (!payload || !mac || extra !== undefined) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<SessionPayload>;
    if (typeof data.uid !== "string" || typeof data.iat !== "number" || typeof data.exp !== "number") return null;
    if (data.exp * 1000 <= nowMs) return null;
    // Só os dois valores conhecidos passam; qualquer outra coisa (ou a falta da marca) fica indefinida = não verificada.
    const via: SessionVia | undefined = data.via === "auth" ? "auth" : data.via === "demo" ? "demo" : undefined;
    const iatMs = typeof data.iatMs === "number" && Number.isFinite(data.iatMs) ? data.iatMs : undefined;
    return { uid: data.uid, iat: data.iat, ...(iatMs !== undefined ? { iatMs } : {}), exp: data.exp, ...(via ? { via } : {}), ...(data.rem === true ? { rem: true as const } : {}) };
  } catch {
    return null;
  }
}

/** Cookie com a validade renovada, ou null quando não há o que renovar (inválido, vencido, sem "lembrar" ou recente). */
export function renewSession(token: string, nowMs = Date.now()): string | null {
  const session = decodeSession(token, nowMs);
  if (!session || session.rem !== true || !renewalDue(session.exp, nowMs)) return null;
  const payload = Buffer.from(JSON.stringify({ ...session, exp: Math.floor(nowMs / 1000) + SESSION_DAYS * DAY_SECONDS } satisfies SessionPayload)).toString("base64url");
  return `${payload}.${sign(payload)}`;
}
