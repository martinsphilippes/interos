import { portalBoletoPdf, type PortalBoletoResult } from "@/server/portal/service";
import { PORTAL_BOLETO_UNAVAILABLE_MESSAGE, PORTAL_INVALID_MESSAGE, portalPath } from "@/domain/portal";

/** Nada em cache, nada indexado e o token (que está na URL) nunca vai no Referer. */
const PRIVATE_HEADERS = { "cache-control": "private, no-store", "x-robots-tag": "noindex", "referrer-policy": "no-referrer" };

function text(body: string, status: number): Response {
  return new Response(body, { status, headers: { ...PRIVATE_HEADERS, "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff" } });
}

/**
 * Portal do Cliente: PDF do boleto emitido pelo INTEROS no Bradesco (parte 2b-2d-2a), pelo nosso número impresso no
 * boleto. Público, protegido pelo token do portal (mesma regra da página); só o boleto da própria cobrança em aberto do
 * cliente dono do link, gerado na hora. Link inválido = mesma resposta genérica; boleto que não está mais disponível
 * (pago, cancelado, substituído, baixado pelo banco) leva à página do portal, que mostra a situação atual.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string; nossoNumero: string }> }) {
  const { token, nossoNumero } = await params;
  let result: PortalBoletoResult | null;
  try {
    result = await portalBoletoPdf(token, nossoNumero);
  } catch (error) {
    console.error("[portal] falha ao entregar o boleto", error);
    return text(PORTAL_BOLETO_UNAVAILABLE_MESSAGE, 503);
  }
  if (!result) return text(PORTAL_INVALID_MESSAGE, 404);
  if (result.kind === "unavailable") return text(PORTAL_BOLETO_UNAVAILABLE_MESSAGE, 503);
  if (result.kind === "portal") {
    // O token já foi validado (formato base64url). Endereço relativo: vale no mesmo domínio em que o link foi aberto.
    return new Response(null, { status: 303, headers: { ...PRIVATE_HEADERS, location: portalPath(token) } });
  }
  return new Response(new Uint8Array(result.buffer), {
    headers: {
      ...PRIVATE_HEADERS,
      "content-type": "application/pdf",
      "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(result.fileName)}`,
      "x-content-type-options": "nosniff",
    },
  });
}
