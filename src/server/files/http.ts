import "server-only";
/**
 * Utilitários HTTP dos arquivos guardados em partes (rotas de envio e download).
 */

import { SESSION_COOKIE } from "../auth/session-token";

/** Lê o corpo binário (de um pedido ou de uma resposta) até `limit` bytes; acima disso para de ler e devolve null. */
export async function readBodyLimited(source: Pick<Request | Response, "headers" | "body">, limit: number): Promise<Uint8Array | null> {
  const declared = Number(source.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) return null;
  if (!source.body) return new Uint8Array(0);
  const reader = source.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    body.set(part, offset);
    offset += part.byteLength;
  }
  return body;
}

/** Abertura direta pelo navegador (aba nova/link), não uma chamada da tela: o erro vira página legível. */
export function wantsHtml(request: Request): boolean {
  if (request.headers.get("sec-fetch-dest") === "document") return true;
  return (request.headers.get("accept") ?? "").includes("text/html");
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch);
}

/** "clara": sem a marca INTEROS, para o app que o cliente do escritório vê (AppInter). */
const ERROR_LOOKS = {
  interos: { title: "INTEROS", body: "background:#0f172a;color:#e2e8f0", link: "#fb923c" },
  clara: { title: "Documento", body: "background:#f8fafc;color:#0f172a", link: "#1d4ed8" },
} as const;

/** Página simples de erro (sem scripts) para quem abriu um arquivo por link: o que houve e o caminho de volta. */
export function htmlErrorPage(status: number, message: string, back: { href: string; label: string } = { href: "/", label: "Voltar ao INTEROS" }, look: keyof typeof ERROR_LOOKS = "interos"): Response {
  const style = ERROR_LOOKS[look];
  const body = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${style.title}</title></head>
<body style="font-family:system-ui,sans-serif;${style.body};padding:32px;line-height:1.5">
<p style="font-size:16px;max-width:560px">${escapeHtml(message)}</p>
<p><a href="${escapeHtml(back.href)}" style="color:${style.link}">${escapeHtml(back.label)}</a></p>
</body></html>`;
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
    },
  });
}

/** Sem sessão ao abrir o endereço de um arquivo: a tela de entrar, que depois volta ao próprio arquivo. */
export function signInToOpen(request: Request, sessionCookie: string): Response {
  const { pathname, search } = new URL(request.url);
  const query = new URLSearchParams();
  // Cookie presente e recusado: `sessao=expirada` manda o proxy apagá-lo (sem isso, o login devolveria para cá em laço).
  if ((request.headers.get("cookie") ?? "").split(";").some((c) => c.trim().startsWith(`${sessionCookie}=`))) query.set("sessao", "expirada");
  query.set("next", `${pathname}${search}`);
  return new Response(null, { status: 303, headers: { location: `/login?${query}`, "cache-control": "private, no-store" } });
}

/** Erro ao entregar um arquivo: página legível para quem abriu o endereço, JSON para a chamada da tela. */
export function fileProblem(request: Request, status: number, message: string, back?: { href: string; label: string }): Response {
  return wantsHtml(request) ? htmlErrorPage(status, message, back) : Response.json({ ok: false, error: message }, { status });
}

/** Recusa de requireApiPermission numa rota de arquivo: sem sessão, a tela de entrar; sem permissão, página legível. */
export async function fileDenied(request: Request, denied: Response, message?: string): Promise<Response> {
  if (!wantsHtml(request)) return denied;
  if (denied.status === 401) return signInToOpen(request, SESSION_COOKIE);
  const body = (await denied.clone().json().catch(() => ({}))) as { error?: string };
  return htmlErrorPage(denied.status, message ?? body.error ?? "Você não tem acesso a este arquivo.");
}

/**
 * Cabeçalhos de um arquivo servido: tipo definido pelo INTEROS (nunca adivinhado pelo navegador), nome em UTF-8
 * (RFC 5987), sem cache em lugar nenhum. `download` força baixar em vez de abrir.
 */
export function storedFileHeaders(file: { name: string; mimeType: string; size: number }, download: boolean): HeadersInit {
  return {
    "content-type": file.mimeType,
    "content-length": String(file.size),
    "content-disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  };
}

/**
 * Responde só depois de ler os `ahead` primeiros pedaços: se o conteúdo não abre, quem chamou ainda pode mostrar uma
 * mensagem, em vez de um download cortado no começo.
 */
export async function streamOf(source: AsyncGenerator<Uint8Array>, ahead: number): Promise<ReadableStream<Uint8Array>> {
  const ready: Uint8Array[] = [];
  for (let n = 0; n < ahead; n++) {
    const { done, value } = await source.next();
    if (done) break;
    ready.push(value);
  }
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const first = ready.shift();
      if (first) return controller.enqueue(first);
      const { done, value } = await source.next();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    async cancel() {
      await source.return(undefined);
    },
  });
}
