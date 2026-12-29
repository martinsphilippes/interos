import "server-only";
/**
 * E-mail pelo Resend (só usado quando `isConnected` confirma as credenciais). O WhatsApp fica em whatsapp-cloud.ts.
 * Sem SDK: fetch com timeout. Erros viram { ok: false } e o chamador registra a comunicação como "falha".
 */
const TIMEOUT_MS = 15_000;

export type ProviderResult =
  | { ok: true; externalId: string }
  /**
   * `code`: o código do erro no provedor. `unanswered`: ficou sem resposta — não dá para saber se a mensagem saiu.
   * `retryable`: faltou resposta antes de a mensagem ir — nada saiu, tentar de novo é seguro.
   */
  | { ok: false; error: string; code?: number; unanswered?: boolean; retryable?: boolean };

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<{ status: number; json: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: controller.signal });
    const json = await res.json().catch(() => null);
    return { status: res.status, json };
  } finally {
    clearTimeout(timer);
  }
}

async function getJson(url: string, headers: Record<string, string>): Promise<{ status: number; json: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    const json = await res.json().catch(() => null);
    return { status: res.status, json };
  } finally {
    clearTimeout(timer);
  }
}

export interface EmailAttachment {
  filename: string;
  content: Uint8Array;
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  /** Versão formatada; `text` continua obrigatório (leitores sem HTML e filtros de spam). */
  html?: string;
  /** Nome que aparece como remetente, no lugar do de EMAIL_FROM (o endereço é sempre o de EMAIL_FROM). */
  fromName?: string;
  /** Para onde vai a resposta de quem recebe. */
  replyTo?: string;
}

/** `Nome <endereço>` com outro nome e o mesmo endereço. */
export function senderAs(from: string, name: string | undefined): string {
  const clean = name?.replace(/["<>\\\r\n]/g, "").trim();
  return clean ? `"${clean}" <${/<([^>]+)>\s*$/.exec(from)?.[1] ?? from.trim()}>` : from;
}

/** Remetente, destinatário e conteúdo no formato do Resend. */
const emailBody = (from: string, m: EmailMessage) => ({ from: senderAs(from, m.fromName), to: [m.to], subject: m.subject, text: m.text, ...(m.html ? { html: m.html } : {}), ...(m.replyTo ? { reply_to: m.replyTo } : {}) });

const BATCH_SIZE = 100;
const RETRY_AFTER_MS = 1_500;

/**
 * Vários e-mails sem anexo, até 100 por chamada (a cota do Resend é por chamada, não por e-mail). Devolve um resultado
 * por mensagem, na mesma ordem. O lote é tudo ou nada: se o Resend recusar o conteúdo (um endereço inválido, por
 * exemplo), envia um a um para os outros não ficarem sem o e-mail. Falha passageira tenta mais uma vez com a mesma chave
 * de idempotência, sem risco de sair em dobro. São relatórios: vão sem o reply-to da Central (ver `internal` em
 * `sendEmail`), e a resposta não leva o conteúdo citado para lá.
 */
export async function sendEmails(messages: readonly EmailMessage[]): Promise<ProviderResult[]> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) return messages.map(() => ({ ok: false, error: "E-mail não configurado" }));
  const out: ProviderResult[] = [];
  for (let i = 0; i < messages.length; i += BATCH_SIZE) {
    const part = messages.slice(i, i + BATCH_SIZE);
    const headers = { authorization: `Bearer ${key}`, "idempotency-key": crypto.randomUUID() };
    const body = part.map((m) => emailBody(from, m));
    const attempt = () => post("https://api.resend.com/emails/batch", headers, body).catch(() => ({ status: 0, json: null }));
    let { status, json } = await attempt();
    if (status === 0 || status === 429 || status >= 500) {
      await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
      ({ status, json } = await attempt());
    }
    const ids = (json as { data?: { id?: string }[] } | null)?.data;
    if (status >= 200 && status < 300 && Array.isArray(ids)) {
      out.push(...part.map((_, n): ProviderResult => (ids[n]?.id ? { ok: true, externalId: ids[n].id } : { ok: false, error: "O provedor de e-mail não confirmou o envio" })));
    } else if ((status === 400 || status === 422) && part.length > 1) {
      for (const m of part) out.push(await sendEmail({ ...m, internal: true }));
    } else {
      const message = (json as { message?: string } | null)?.message;
      console.error(`[email] Resend recusou um lote de ${part.length}: HTTP ${status} ${message ?? "sem detalhe"}`);
      out.push(...part.map((): ProviderResult => ({ ok: false, error: message ?? (status ? `HTTP ${status}` : "Falha de rede ao chamar o provedor de e-mail") })));
    }
  }
  return out;
}

/**
 * Envio pelo Resend. `internal`: e-mail para a equipe (relatórios) — sem o reply-to da Central, para a resposta não virar
 * conversa de cliente.
 */
export async function sendEmail(input: EmailMessage & { inReplyTo?: string; attachments?: EmailAttachment[]; internal?: boolean }): Promise<ProviderResult> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) return { ok: false, error: "E-mail não configurado" };
  // Respostas da Central: o cliente responde para a caixa de entrada (EMAIL_REPLY_TO) e o e-mail cai na mesma conversa.
  const replyTo = input.internal || input.replyTo ? undefined : process.env.EMAIL_REPLY_TO?.trim();
  const attachments = input.attachments?.map((a) => ({ filename: a.filename, content: Buffer.from(a.content).toString("base64") }));
  const headers = input.inReplyTo ? { "In-Reply-To": `<${input.inReplyTo}>`, References: `<${input.inReplyTo}>` } : undefined;
  try {
    const { status, json } = await post(
      "https://api.resend.com/emails",
      { authorization: `Bearer ${key}` },
      { ...emailBody(from, input), ...(replyTo ? { reply_to: replyTo } : {}), ...(headers ? { headers } : {}), ...(attachments?.length ? { attachments } : {}) },
    );
    const id = (json as { id?: string } | null)?.id;
    if (status >= 200 && status < 300 && id) return { ok: true, externalId: id };
    const message = (json as { message?: string } | null)?.message;
    console.error(`[email] Resend respondeu HTTP ${status}: ${message ?? "sem detalhe"}`);
    return { ok: false, error: message ?? `HTTP ${status}` };
  } catch (error) {
    console.error("[email] falha no envio", error);
    return { ok: false, error: "Falha de rede ao chamar o provedor de e-mail" };
  }
}

/**
 * Conteúdo de um e-mail RECEBIDO no Resend (o webhook `email.received` só traz os metadados e o `email_id`).
 * Devolve o objeto cru do Resend (from, to, subject, text, html, headers, message_id…) para normalizeInboundEmail.
 */
export async function getResendReceivedEmail(emailId: string): Promise<{ ok: true; email: Record<string, unknown> } | { ok: false; error: string }> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { ok: false, error: "RESEND_API_KEY não configurada" };
  try {
    const { status, json } = await getJson(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`, { authorization: `Bearer ${key}` });
    const body = json as Record<string, unknown> | null;
    if (status >= 200 && status < 300 && body) return { ok: true, email: body };
    return { ok: false, error: (body?.message as string | undefined) ?? `HTTP ${status}` };
  } catch (error) {
    console.error("[email] falha ao ler e-mail recebido", error);
    return { ok: false, error: "Falha de rede ao chamar o Resend" };
  }
}
