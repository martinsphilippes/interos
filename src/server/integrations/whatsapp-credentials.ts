import "server-only";
/**
 * Credenciais do WhatsApp (Meta Cloud API). O normal é preencher em Canais e filas › WhatsApp: ficam em
 * channel_connections (documento "whatsapp"), com os segredos cifrados (vault.ts). Campo que não foi preenchido na tela
 * vale o da variável de ambiente. Lido do banco a cada uso: o que a tela salva (e a pausa) vale na hora, sem deploy.
 */
import { create, getById, nowIso, update } from "@/server/db";
import { COLLECTIONS, type ChannelConnection, type UserRef } from "@/domain/types";
import { seal, unseal } from "./vault";

const ID = "whatsapp";

export interface WhatsappCredentials {
  token?: string;
  phoneNumberId?: string;
  businessAccountId?: string;
  /** App que tem o webhook (o que recebe). Só o «Testar conexão» usa. */
  appId?: string;
  appSecret?: string;
  verifyToken?: string;
  /** Canal pausado na tela: nada sai pela Meta; as mensagens dos clientes continuam chegando. */
  paused: boolean;
}

/** Dados que a tela grava. Texto vazio apaga (volta a valer a variável); segredo ausente mantém o atual. */
export interface WhatsappCredentialsInput {
  label: string;
  displayPhone: string;
  appId: string;
  businessAccountId: string;
  phoneNumberId: string;
  token?: string;
  appSecret?: string;
  verifyToken?: string;
}

/** Aparadas: espaço ou quebra de linha colados junto na Vercel não derrubam a integração. */
const env = (name: string) => process.env[name]?.trim() || undefined;

export async function getWhatsappConnection(): Promise<ChannelConnection | null> {
  return getById<ChannelConnection>(COLLECTIONS.channelConnections, ID);
}

export function resolveWhatsappCredentials(c: ChannelConnection | null): WhatsappCredentials {
  // Segredo salvo que não abre (a chave do cofre mudou) conta como ausente: a tela pede para colar de novo.
  const secret = (sealed: string | undefined, name: string) => (sealed ? (unseal(sealed) ?? undefined) : env(name));
  return {
    token: secret(c?.tokenSealed, "WHATSAPP_ACCESS_TOKEN"),
    phoneNumberId: c?.phoneNumberId || env("WHATSAPP_PHONE_NUMBER_ID"),
    businessAccountId: c?.businessAccountId || env("WHATSAPP_BUSINESS_ACCOUNT_ID"),
    appId: c?.appId || undefined,
    appSecret: secret(c?.secretSealed, "WHATSAPP_APP_SECRET"),
    verifyToken: secret(c?.verifyTokenSealed, "WHATSAPP_VERIFY_TOKEN"),
    paused: c?.paused === true,
  };
}

export async function getWhatsappCredentials(): Promise<WhatsappCredentials> {
  return resolveWhatsappCredentials(await getWhatsappConnection());
}

export function canSendWhatsapp(c: WhatsappCredentials): boolean {
  return Boolean(c.token && c.phoneNumberId) && !c.paused;
}

/** O INTEROS envia pelo WhatsApp da Meta agora (credenciais presentes e canal não pausado). */
export async function isWhatsappConnected(): Promise<boolean> {
  return canSendWhatsapp(await getWhatsappCredentials());
}

async function write(data: Partial<ChannelConnection>, actor: UserRef): Promise<void> {
  const doc = { ...data, connectedAt: nowIso(), connectedById: actor.id, connectedByName: actor.name };
  if (await getWhatsappConnection()) await update<ChannelConnection>(COLLECTIONS.channelConnections, ID, doc);
  else await create<ChannelConnection>(COLLECTIONS.channelConnections, { ...doc, kind: "whatsapp" }, ID);
}

export async function saveWhatsappCredentials(input: WhatsappCredentialsInput, actor: UserRef): Promise<void> {
  const { token, appSecret, verifyToken, ...plain } = input;
  await write(
    {
      ...plain,
      ...(token ? { tokenSealed: seal(token) } : {}),
      ...(appSecret ? { secretSealed: seal(appSecret) } : {}),
      ...(verifyToken ? { verifyTokenSealed: seal(verifyToken) } : {}),
    },
    actor,
  );
}

export async function setWhatsappPaused(paused: boolean, actor: UserRef): Promise<void> {
  await write({ paused }, actor);
}
