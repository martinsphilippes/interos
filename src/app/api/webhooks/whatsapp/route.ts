import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse, after, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { receiveInboundMessage, recordChannelNotice } from "@/server/conversations/inbound";
import { downloadReceivedMediaBatch } from "@/server/conversations/media";
import { logChannelEvent } from "@/server/conversations/channel-events";
import { applyWhatsappStatuses } from "@/server/integrations/communications";
import { syncBoletoSends } from "@/server/finance/boleto-send";
import { getWhatsappCredentials } from "@/server/integrations/whatsapp-credentials";
import { parseWhatsappWebhook } from "@/domain/whatsapp-inbound";
import { whatsappErrorText } from "@/domain/whatsapp-errors";

/** O download dos arquivos recebidos roda depois da resposta, na mesma execução. */
export const maxDuration = 300;

/**
 * Webhook de entrada do WhatsApp (ver src/server/support/channels.ts e src/server/integrations/communications.ts).
 *
 * GET  /api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=...&hub.challenge=...  → handshake da Meta
 *      (compara com o Verify Token).
 * POST /api/webhooks/whatsapp
 *      - Formato Meta Cloud API: { entry: [{ changes: [{ value: { messages: [...], statuses: [...] } }] }] }
 *      - Formato simplificado (testes/integradores): { from, body, id? }
 *      Autenticação (uma das duas):
 *        1. `X-Hub-Signature-256: sha256=<HMAC-SHA256 do corpo bruto com o App Secret>` — a assinatura
 *           que a Meta envia em toda chamada. Validada sempre que houver App Secret.
 *        2. Header `x-interos-token: <WHATSAPP_WEBHOOK_TOKEN>` (integradores próprios/testes).
 *      Verify Token e App Secret vêm da tela Canais e filas › WhatsApp (ou das variáveis: whatsapp-credentials.ts). Em
 *      produção, sem App Secret nem WHATSAPP_WEBHOOK_TOKEN, o webhook responde 503.
 *      Mensagens: entram na Central de Atendimento (src/server/conversations/inbound.ts) — conversa do contato, fila e
 *      responsável; com chamado aberto do cliente, também no chamado. Aviso repetido (mesmo id da Meta) é ignorado.
 *      Fotos, áudios, vídeos e documentos: a mensagem entra na hora e o arquivo é baixado depois da resposta (media.ts).
 *      Quem usa nome de usuário e não mostra o telefone vem só com o código da pessoa: é atendido por ele.
 *      Aviso de outro número da mesma conta (phone_number_id diferente do configurado) fica só nos registros técnicos.
 *      Statuses (sent/delivered/read/failed): atualizam `communications.status` pela id da mensagem (externalId) e a
 *      situação do envio do boleto na cobrança (src/server/finance/boleto-send.ts).
 * Respostas: 200 { processed, results, statuses } · 400 JSON inválido · 401 assinatura/token inválido · 503 não configurado.
 */

function safeEqual(received: string, expected: string): boolean {
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Valida a assinatura da Meta (HMAC-SHA256 do corpo bruto com o App Secret). */
function metaSignatureValid(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header) return false;
  const received = header.startsWith("sha256=") ? header.slice(7) : header;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  return safeEqual(received.toLowerCase(), expected);
}

export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const expected = (await getWhatsappCredentials()).verifyToken;
  if (url.searchParams.get("hub.mode") === "subscribe" && expected && safeEqual(url.searchParams.get("hub.verify_token") ?? "", expected)) {
    return new NextResponse(url.searchParams.get("hub.challenge") ?? "", { status: 200 });
  }
  return NextResponse.json({ error: "Verificação inválida" }, { status: 403 });
}

export async function POST(request: NextRequest) {
  const { appSecret, phoneNumberId } = await getWhatsappCredentials();
  const token = process.env.WHATSAPP_WEBHOOK_TOKEN;
  const rawBody = await request.text();

  // Autenticação: assinatura da Meta (quando há App Secret) ou token próprio; em produção, um dos dois é obrigatório.
  const signature = request.headers.get("x-hub-signature-256");
  const receivedToken = request.headers.get("x-interos-token") ?? "";
  let authenticated = false;
  if (appSecret && signature) authenticated = metaSignatureValid(rawBody, signature, appSecret);
  else if (token && receivedToken) authenticated = safeEqual(receivedToken, token);
  if (!appSecret && !token) {
    if (process.env.NODE_ENV === "production") return NextResponse.json({ error: "Webhook de WhatsApp não configurado (falta o App Secret)" }, { status: 503 });
    authenticated = true;
  }
  if (!authenticated) {
    await logChannelEvent({ channel: "whatsapp", kind: "autenticacao", result: "recusado", detail: signature ? "Assinatura da Meta inválida: aviso recusado sem processar." : "Token inválido: aviso recusado sem processar." });
    return NextResponse.json({ error: signature ? "Assinatura inválida" : "Token inválido" }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Corpo JSON inválido" }, { status: 400 });
  }
  const { messages, statuses: updates, noSender, otherNumber } = parseWhatsappWebhook(payload, phoneNumberId);
  for (const o of otherNumber) {
    await logChannelEvent({
      channel: "whatsapp",
      kind: "mensagem_recebida",
      result: "ignorado",
      detail: `Aviso de outro número (ID ${o.phoneNumberId}), diferente do configurado: não entrou na Central. Se o número mudou de conta, atualize o Phone Number ID em Canais e filas › WhatsApp. Se é de outro sistema que usa a mesma conta, é o esperado. O botão «Testar» do painel da Meta usa um ID fictício e também cai aqui.`,
    });
  }
  for (const externalId of noSender) {
    await logChannelEvent({ channel: "whatsapp", kind: "mensagem_recebida", result: "falha", detail: "A Meta não informou quem escreveu (nem telefone, nem código da pessoa): a mensagem não entrou na Central.", externalId });
  }
  const results = [];
  const downloads: string[] = [];
  for (const m of messages) {
    try {
      const item = { channel: "whatsapp" as const, from: m.from, userId: m.userId, body: m.body, externalId: m.externalId, at: m.at };
      if (m.notice) {
        await recordChannelNotice({ ...item, newUserId: m.newUserId });
        results.push({ notice: true });
        continue;
      }
      const result = await receiveInboundMessage({ ...item, displayName: m.displayName, username: m.username, media: m.media, replyToExternalId: m.replyToExternalId });
      results.push(result);
      if (m.media && result.communicationId) downloads.push(result.communicationId);
    } catch (error) {
      console.error("[webhook:whatsapp] falha ao processar mensagem", error);
      await logChannelEvent({ channel: "whatsapp", kind: "mensagem_recebida", result: "falha", detail: "Falha ao processar a mensagem (detalhes no log do servidor).", externalId: m.externalId, contact: m.from });
      results.push({ error: "falha ao processar" });
    }
  }
  let statuses = { matched: 0, updated: 0, ignored: 0 };
  if (updates.length > 0) {
    try {
      const { changes, ...counts } = await applyWhatsappStatuses(updates);
      statuses = counts;
      // Boleto enviado em lote: a situação na cobrança acompanha a da mensagem (entregue, lida, falhou).
      await syncBoletoSends(changes);
      for (const u of updates.filter((x) => x.status === "failed")) {
        const e = u.errors?.[0];
        await logChannelEvent({ channel: "whatsapp", kind: "envio", result: "falha", detail: whatsappErrorText(e && { code: e.code, message: e.message ?? e.title }), externalId: u.id, providerCode: e?.code !== undefined ? String(e.code) : undefined });
      }
    } catch (error) {
      console.error("[webhook:whatsapp] falha ao aplicar statuses", error);
    }
  }
  try {
    revalidatePath("/suporte", "layout");
    revalidatePath("/marketing/caixa-de-entrada");
    revalidatePath("/comunicacao");
    if (updates.length > 0) revalidatePath("/financeiro", "layout");
  } catch (error) {
    console.error("[webhook:whatsapp] falha ao revalidar", error);
  }
  if (downloads.length > 0) after(() => downloadReceivedMediaBatch(downloads));
  // A Meta reenvia em caso de erro HTTP: responde 200 mesmo quando uma mensagem individual falha.
  return NextResponse.json({ processed: messages.length, results, statuses: { received: updates.length, ...statuses } }, { status: 200 });
}
