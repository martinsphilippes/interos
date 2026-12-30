import "server-only";
/**
 * Credenciais do WhatsApp (Meta Cloud API). O normal é preencher em Canais e filas › WhatsApp: ficam em
 * channel_connections (documento "whatsapp"), com os segredos cifrados (vault.ts). Campo que não foi preenchido na tela
 * vale o da variável de ambiente. Lido do banco a cada uso: o que a tela salva (e a pausa) vale na hora, sem deploy.
 */
import { col, create, createIfAbsent, getById, nowIso, txGetOwn, update } from "@/server/db";
import { docdb, FieldValue } from "@/server/docdb";
import { COLLECTIONS, type ChannelConnection, type UserRef, type WhatsappProblem } from "@/domain/types";
import { afterReading, afterRefusal, problemOfRefusal, whatsappStopText, type FoundProblem, type WhatsappStopKind } from "@/domain/whatsapp-health";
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
  /** A Meta parou de aceitar os envios (token vencido, conta bloqueada, sem cartão…). */
  problem?: WhatsappProblem;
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
    problem: c?.problem,
  };
}

export async function getWhatsappCredentials(): Promise<WhatsappCredentials> {
  return resolveWhatsappCredentials(await getWhatsappConnection());
}

/** Os dados da Meta estão preenchidos. Não quer dizer que esteja enviando: veja `whatsappStopKind`. */
export const isWhatsappConfigured = (c: WhatsappCredentials): boolean => Boolean(c.token && c.phoneNumberId);

/**
 * O que segura o WhatsApp ligado agora; undefined = envia, ou nunca foi ligado. `template`: vale para o modelo (a
 * mensagem que a empresa manda primeiro), que para em mais casos do que a resposta ao cliente.
 */
export function whatsappStopKind(c: WhatsappCredentials, template = false): WhatsappStopKind | undefined {
  if (!isWhatsappConfigured(c)) return undefined;
  if (c.paused) return "pausado";
  return c.problem && (template || !c.problem.templatesOnly) ? c.problem.kind : undefined;
}

/** O mesmo, no texto que a tela mostra. */
export function whatsappStop(c: WhatsappCredentials, template = false): string | undefined {
  const kind = whatsappStopKind(c, template);
  return kind && whatsappStopText(kind);
}

export const canSendWhatsapp = (c: WhatsappCredentials, template = false): boolean => isWhatsappConfigured(c) && !whatsappStopKind(c, template);

/** De onde vem a mensagem recebida: da Meta, com o canal ligado (mesmo com o envio parado). */
export async function whatsappInboundProvider(): Promise<"meta" | "outro"> {
  return isWhatsappConfigured(await getWhatsappCredentials()) ? "meta" : "outro";
}

/** O INTEROS envia pelo WhatsApp da Meta agora. */
export async function isWhatsappConnected(): Promise<boolean> {
  return canSendWhatsapp(await getWhatsappCredentials());
}

/** O que a tela precisa saber para deixar cada botão do WhatsApp ativo ou inativo, com o motivo. */
export interface WhatsappSending {
  /** O texto livre sai pela Meta. */
  connected: boolean;
  /** Por que ele parou. Ausente quando envia e quando a Meta nunca foi ligada. */
  stop?: string;
  /** O mesmo para o modelo. */
  templateStop?: string;
}

export async function getWhatsappSending(): Promise<WhatsappSending> {
  const c = await getWhatsappCredentials();
  return { connected: canSendWhatsapp(c), stop: whatsappStop(c), templateStop: whatsappStop(c, true) };
}

/**
 * Guarda ou tira o problema, só quando muda. `since`: quando a pergunta à Meta começou; se a conexão foi salva depois
 * disso, a resposta fala do token antigo e não vale.
 */
async function setProblem(next: (current: WhatsappProblem | undefined) => FoundProblem | undefined, since: string): Promise<void> {
  const at = nowIso();
  if (!(await getWhatsappConnection())) {
    // Só com variáveis de ambiente não há documento: ninguém salvou nada na tela.
    const found = next(undefined);
    if (found) await createIfAbsent<ChannelConnection>(COLLECTIONS.channelConnections, ID, { kind: "whatsapp", connectedAt: "", connectedById: "", connectedByName: "", problem: { ...found, at } });
    return;
  }
  const ref = col(COLLECTIONS.channelConnections).doc(ID);
  await docdb.runTransaction(async (tx) => {
    const c = (await txGetOwn(tx, ref))?.data() as ChannelConnection | undefined;
    if (!c || c.connectedAt > since) return;
    const found = next(c.problem);
    if (found?.kind === c.problem?.kind && Boolean(found?.templatesOnly) === Boolean(c.problem?.templatesOnly)) return;
    tx.update(ref, { problem: found ? { ...found, at } : FieldValue.delete(), updatedAt: at });
  });
}

/** A leitura do número (a cada 5 minutos, ou `asked` por uma pessoa) diz como está o envio. */
export async function noteWhatsappReading(found: FoundProblem[] | undefined, { since, asked }: { since: string; asked: boolean }): Promise<void> {
  await setProblem((current) => afterReading(current, found, asked), since);
}

/** A Meta recusou um envio: se o motivo é do canal, os botões param já. Nunca derruba quem estava enviando. */
export async function noteWhatsappRefusal(code: number | undefined, { since, template }: { since: string; template: boolean }): Promise<void> {
  const found = problemOfRefusal(code, template);
  if (!found) return;
  try {
    await setProblem((current) => afterRefusal(current, found), since);
  } catch (error) {
    console.error("[whatsapp] a parada do canal não foi guardada", error);
  }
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
