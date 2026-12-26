import "server-only";
/**
 * «Ligar o WhatsApp» (Canais e filas): o que já está cadastrado e o «Testar conexão». Só leitura: nada muda na Meta nem
 * no INTEROS. As credenciais nunca saem do servidor — a tela recebe só se cada variável existe.
 */
import { col, ORG_ID } from "@/server/db";
import { COLLECTIONS } from "@/domain/types";
import { whatsappChecks, type PhoneReply, type TokenReply, type WhatsappCheck } from "@/domain/whatsapp-diagnostics";
import { whatsappEnv, whatsappGraphGet } from "@/server/integrations/whatsapp-cloud";

export interface WhatsappSetupStatus {
  vars: { name: string; present: boolean; use: string }[];
}

export function getWhatsappSetup(): WhatsappSetupStatus {
  const env = whatsappEnv();
  return {
    vars: [
      { name: "WHATSAPP_ACCESS_TOKEN", present: Boolean(env.token), use: "token do usuário do sistema: envia e baixa arquivos" },
      { name: "WHATSAPP_PHONE_NUMBER_ID", present: Boolean(env.phoneNumberId), use: "ID do número (não é o telefone)" },
      { name: "WHATSAPP_BUSINESS_ACCOUNT_ID", present: Boolean(env.businessAccountId), use: "ID da conta (WABA): modelos e testes" },
      { name: "WHATSAPP_APP_SECRET", present: Boolean(env.appSecret), use: "chave secreta do app que tem o webhook: confere cada aviso" },
      { name: "WHATSAPP_VERIFY_TOKEN", present: Boolean(env.verifyToken), use: "texto inventado por vocês, igual no app da Meta" },
    ],
  };
}

async function lastInboundAt(): Promise<string | undefined> {
  const snap = await col(COLLECTIONS.channelEvents)
    .where("organizationId", "==", ORG_ID)
    .where("channel", "==", "whatsapp")
    .where("kind", "==", "mensagem_recebida")
    .where("result", "==", "processado")
    .orderBy("occurredAt", "desc")
    .limit(1)
    .get();
  return snap.docs[0]?.data().occurredAt as string | undefined;
}

export async function testWhatsappConnection(now: number = Date.now()): Promise<WhatsappCheck[]> {
  const { token, phoneNumberId, businessAccountId, appSecret, verifyToken } = whatsappEnv();
  const env = { token: Boolean(token), phoneNumberId, businessAccountId, appSecret: Boolean(appSecret), verifyToken: Boolean(verifyToken) };
  if (!token || !phoneNumberId) return whatsappChecks({ env, now });
  const account = businessAccountId ? encodeURIComponent(businessAccountId) : undefined;
  const [tokenReply, phone, accountPhones, subscribedApps, last] = await Promise.all([
    whatsappGraphGet<TokenReply>(`/debug_token?input_token=${encodeURIComponent(token)}`),
    whatsappGraphGet<PhoneReply>(`/${encodeURIComponent(phoneNumberId)}?fields=display_phone_number,verified_name,quality_rating,status,platform_type,code_verification_status,health_status`),
    account ? whatsappGraphGet<{ data?: { id?: string; display_phone_number?: string }[] }>(`/${account}/phone_numbers?fields=id,display_phone_number&limit=100`) : undefined,
    account ? whatsappGraphGet<{ data?: { whatsapp_business_api_data?: { id?: string; name?: string } }[] }>(`/${account}/subscribed_apps`) : undefined,
    lastInboundAt(),
  ]);
  return whatsappChecks({ env, token: tokenReply, phone, accountPhones, subscribedApps, lastInboundAt: last, now });
}
