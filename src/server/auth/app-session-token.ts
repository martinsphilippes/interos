/**
 * AppInter — cookies do app do cliente do escritório (seção 8.5). Puro: sem banco nem `next/headers`.
 *
 * Mesmo formato das outras sessões ("<payload base64url>.<HMAC-SHA256 base64url>"), com chave de rótulo próprio: um
 * cookie do app nunca vale como cookie da equipe ou do escritório, nem o contrário. O tipo (sessão ou prévia) entra na
 * assinatura. Cada cookie vale só no caminho do app dele (`/app/<slug>`): dois escritórios no mesmo celular não se
 * misturam.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { isAppPersonId } from "@/domain/partners/client-app";

/** Sessão da pessoa do cliente. */
export const APP_SESSION_COOKIE = "interos_app";
/** "Ver como o cliente", aberto por alguém do escritório: só leitura. Fica à parte para não apagar uma sessão real. */
export const APP_PREVIEW_COOKIE = "interos_app_previa";
export const APP_SESSION_DAYS = 365;
/** Depois disto, o app renova o cookie: quem usa não é desconectado. */
export const APP_RENEW_DAYS = 30;
export const APP_PREVIEW_MINUTES = 30;

interface Stamp {
  slug: string;
  officeId: string;
  iatMs: number;
  /** Validade, em segundos. */
  exp: number;
}
export interface AppSession extends Stamp {
  personId: string;
}
export interface AppPreview extends Stamp {
  clientId: string;
  /** Ver com as empresas e as pastas desta pessoa; ausente = tudo do cliente. */
  personId?: string;
  /** Quem do escritório abriu (`pu_…`). */
  by: string;
}

function key(): Buffer {
  const secret = process.env.SESSION_COOKIE_SECRET;
  if (!secret && process.env.NODE_ENV === "production") throw new Error("SESSION_COOKIE_SECRET não configurado");
  return createHmac("sha256", secret ?? "dev-only-secret").update("interos-client-app-v1").digest();
}
const sign = (kind: string, payload: string) => createHmac("sha256", key()).update(`${kind}.${payload}`).digest("base64url");

function seal(kind: string, body: object): string {
  const payload = Buffer.from(JSON.stringify(body)).toString("base64url");
  return `${payload}.${sign(kind, payload)}`;
}

/** Conteúdo com assinatura e validade conferidas, ou null. */
function open(kind: string, token: string, nowMs: number): Partial<AppSession & AppPreview> | null {
  const [payload, mac, extra] = token.split(".");
  if (!payload || !mac || extra !== undefined) return null;
  const expected = Buffer.from(sign(kind, payload));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<AppSession & AppPreview>;
    if (typeof data.slug !== "string" || typeof data.officeId !== "string" || !data.officeId) return null;
    if (typeof data.iatMs !== "number" || typeof data.exp !== "number" || data.exp * 1000 <= nowMs) return null;
    return data;
  } catch {
    return null;
  }
}

const seconds = (ms: number) => Math.floor(ms / 1000);

export const sealAppSession = (s: Pick<AppSession, "slug" | "officeId" | "personId">, nowMs = Date.now()): string => seal("sessao", { ...s, iatMs: nowMs, exp: seconds(nowMs) + APP_SESSION_DAYS * 86_400 });
export const sealAppPreview = (p: Omit<AppPreview, "iatMs" | "exp">, nowMs = Date.now()): string => seal("previa", { ...p, iatMs: nowMs, exp: seconds(nowMs) + APP_PREVIEW_MINUTES * 60 });

export function openAppSession(token: string | undefined, slug: string, nowMs = Date.now()): AppSession | null {
  const data = token ? open("sessao", token, nowMs) : null;
  return data?.slug === slug && typeof data.personId === "string" && isAppPersonId(data.personId) ? (data as AppSession) : null;
}
export function openAppPreview(token: string | undefined, slug: string, nowMs = Date.now()): AppPreview | null {
  const data = token ? open("previa", token, nowMs) : null;
  return data?.slug === slug && typeof data.clientId === "string" && typeof data.by === "string" ? (data as AppPreview) : null;
}
