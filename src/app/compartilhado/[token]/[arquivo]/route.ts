import { SHARE_INVALID_MESSAGE, sharePath } from "@/domain/partners/office-drive";
import { htmlErrorPage } from "@/server/files/http";
import { openSharedFile } from "@/server/partners/drive-shares";

/** A função fica viva enquanto o arquivo desce. */
export const maxDuration = 300;

/** Um arquivo do link, ou "todos" num .zip. Público, pelo token do endereço; qualquer caso inválido dá a mesma resposta. */
export async function GET(request: Request, { params }: { params: Promise<{ token: string; arquivo: string }> }) {
  const { token, arquivo } = await params;
  const back = { href: sharePath(encodeURIComponent(token)), label: "Voltar" };
  try {
    const file = await openSharedFile(token, arquivo, new URL(request.url).searchParams.get("download") === "1");
    return file ?? htmlErrorPage(404, `${SHARE_INVALID_MESSAGE}. Peça um novo ao seu contador.`, back);
  } catch (error) {
    console.error("[driveinter] não foi possível abrir o arquivo do link", error);
    return htmlErrorPage(500, "Não foi possível abrir o arquivo. Tente de novo em alguns minutos.", back);
  }
}
