import { NextResponse, after, type NextRequest } from "next/server";
import { chatApp } from "@/server/integrations/chat-app";
import { answersChallenge } from "@/server/integrations/meta-connect";
import { metaSignatureValid } from "@/server/integrations/meta-social";
import { handleNotices, storeNotice } from "@/server/partners/chat/inbox";

/**
 * Avisos do WhatsApp dos escritórios (ConnectInter, seção 8.9 de docs/portal-contador/05-modulos-de-trabalho.md). É outro
 * aplicativo na Meta, separado do da Central (/api/webhooks/whatsapp): ver docs/integracao-connectinter.md.
 *
 * GET: a Meta confere o endereço (CONNECTINTER_META_VERIFY_TOKEN).
 * POST: assinatura X-Hub-Signature-256 do corpo bruto (CONNECTINTER_META_APP_SECRET). Cada mudança é gravada, a resposta
 * sai e o tratamento continua em seguida; o que falhar volta em /api/cron/conversas.
 * Respostas: 200 · 400 JSON inválido · 401 assinatura inválida · 503 módulo não configurado · 500 não gravou (a Meta reenvia).
 */
export const maxDuration = 300;
/** Depois disto, o arquivo que falta fica para a rotina. */
const FILES_UNTIL_MS = 200_000;

export function GET(request: NextRequest) {
  const answer = answersChallenge(chatApp(), request.nextUrl.searchParams);
  return answer === null ? NextResponse.json({ error: "Verificação inválida" }, { status: 403 }) : new NextResponse(answer, { status: 200 });
}

export async function POST(request: NextRequest) {
  const app = chatApp();
  if (!app) return NextResponse.json({ error: "ConnectInter não configurado" }, { status: 503 });
  const raw = await request.text();
  if (!metaSignatureValid(raw, request.headers.get("x-hub-signature-256"), app.appSecret)) return NextResponse.json({ error: "Assinatura inválida" }, { status: 401 });
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Corpo JSON inválido" }, { status: 400 });
  }
  let ids: string[];
  try {
    ids = await storeNotice(payload);
  } catch (error) {
    console.error("[webhook:connectinter] aviso não gravado", error);
    return NextResponse.json({ error: "Tente de novo" }, { status: 500 });
  }
  const until = Date.now() + FILES_UNTIL_MS;
  if (ids.length) after(() => handleNotices(ids, until).catch((error) => console.error("[webhook:connectinter] avisos para a rotina", error)));
  return NextResponse.json({ received: ids.length }, { status: 200 });
}
