import "server-only";
/**
 * E-mail pelo Resend (só usado quando `isConnected` confirma as credenciais). O WhatsApp fica em whatsapp-cloud.ts.
 * Sem SDK: fetch com timeout. Erros viram { ok: false } e o chamador registra a comunicação como "falha".
 */
const TIMEOUT_MS = 15_000;

export type ProviderResult = { ok: true; externalId: string } | { ok: false; error: string };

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

/**
 * Envio pelo Resend. `internal`: e-mail para a equipe (relatórios) — sem o reply-to da Central, para a resposta não virar
 * conversa de cliente.
 */
export async function sendEmail(input: { to: string; subject: string; text: string; inReplyTo?: string; attachments?: EmailAttachment[]; internal?: boolean }): Promise<ProviderResult> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) return { ok: false, error: "E-mail não configurado" };
  // Respostas da Central: o cliente responde para a caixa de entrada (EMAIL_REPLY_TO) e o e-mail cai na mesma conversa.
  const replyTo = input.internal ? undefined : process.env.EMAIL_REPLY_TO?.trim();
  const attachments = input.attachments?.map((a) => ({ filename: a.filename, content: Buffer.from(a.content).toString("base64") }));
  const headers = input.inReplyTo ? { "In-Reply-To": `<${input.inReplyTo}>`, References: `<${input.inReplyTo}>` } : undefined;
  try {
    const { status, json } = await post(
      "https://api.resend.com/emails",
      { authorization: `Bearer ${key}` },
      { from, to: [input.to], subject: input.subject, text: input.text, ...(replyTo ? { reply_to: replyTo } : {}), ...(headers ? { headers } : {}), ...(attachments?.length ? { attachments } : {}) },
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
