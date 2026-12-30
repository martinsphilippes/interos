import { requireApiPermission } from "@/server/auth/session";
import { isUserFacingError } from "@/server/auth/errors";
import { mediaErrorResponse, openConversationMedia, regenerateSentBoleto } from "@/server/conversations/media-access";
import { streamFile, streamFileRange } from "@/server/files/store";
import { htmlErrorPage, storedFileHeaders, wantsHtml } from "@/server/files/http";
import { isInlineMedia } from "@/domain/whatsapp-media";
import { parseByteRange } from "@/domain/stored-files";

/** O arquivo desce em stream: 50 MB numa conexão lenta passam de 1 minuto. */
export const maxDuration = 300;

/**
 * Arquivo de uma mensagem da conversa (foto, áudio, vídeo, documento). Conversa no escopo de quem pede. Tipos conhecidos
 * abrem no navegador; os demais (e `?download=1`) baixam. Aceita Range (o Safari só toca áudio e vídeo assim).
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string; mensagem: string }> }) {
  const page = wantsHtml(request);
  const user = await requireApiPermission("comunicacao.central.ver");
  if (user instanceof Response) return page ? htmlErrorPage(user.status, "Entre no INTEROS para abrir o arquivo da conversa.") : user;
  const { id, mensagem } = await params;
  try {
    const wantsDownload = new URL(request.url).searchParams.get("download") === "1";
    const file = await openConversationMedia(user, id, mensagem);
    if (!file) {
      const boleto = await regenerateSentBoleto(user, id, mensagem);
      if (boleto) return new Response(boleto.bytes, { headers: storedFileHeaders({ name: boleto.name, mimeType: "application/pdf", size: boleto.bytes.byteLength }, wantsDownload) });
    }
    if (!file) return page ? htmlErrorPage(404, "Arquivo não encontrado.") : Response.json({ ok: false, error: "Arquivo não encontrado." }, { status: 404 });
    const download = wantsDownload || !isInlineMedia(file.mimeType);
    // O tipo vem da lista do INTEROS (receivedMimeType) e o navegador não adivinha outro: HTML ou SVG recebido só baixa.
    const headers = { ...storedFileHeaders(file, download), "accept-ranges": "bytes" };
    const range = parseByteRange(request.headers.get("range"), file.size);
    if (range === "invalido") return new Response(null, { status: 416, headers: { "content-range": `bytes */${file.size}` } });
    if (!range) return new Response(streamFile(file), { headers });
    return new Response(streamFileRange(file, range), {
      status: 206,
      headers: { ...headers, "content-length": String(range.end - range.start + 1), "content-range": `bytes ${range.start}-${range.end}/${file.size}` },
    });
  } catch (error) {
    if (page && isUserFacingError(error)) return htmlErrorPage(409, error.message);
    return mediaErrorResponse(error, "Não foi possível abrir o arquivo.");
  }
}
