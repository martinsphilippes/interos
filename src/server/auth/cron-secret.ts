import "server-only";
/**
 * Guarda das rotas de agendador (/api/cron/sweep, /api/cron/banco, /api/cron/avisos-app e /api/cron/conversas — crons da
 * Vercel — e /api/cron/central — pg_cron do Supabase a cada 5 min): exige o header "authorization: Bearer <CRON_SECRET>",
 * comparado em tempo constante.
 *
 * O valor da variável é aparado: a chave é copiada do Supabase e colada na Vercel (supabase/agendador-central.sql), e um
 * espaço ou uma quebra de linha colados junto não podem derrubar os agendadores. Sem CRON_SECRET, só aceita chamadas
 * locais fora de produção.
 */
import { timingSafeEqual } from "node:crypto";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function cronAuthorized(headers: Headers, env: Record<string, string | undefined> = process.env): boolean {
  const secret = env.CRON_SECRET?.trim();
  if (secret) return safeEqual((headers.get("authorization") ?? "").trim(), `Bearer ${secret}`);
  if (env.NODE_ENV === "production") return false;
  const host = (headers.get("host") ?? "").replace(/:\d+$/, "");
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return LOCAL_HOSTS.has(host) && (!forwarded || LOCAL_HOSTS.has(forwarded));
}
