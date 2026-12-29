/**
 * Portal do Contador — XMLInter: recebe os lotes da importação e entrega os arquivos (seção 8.8). As rotas
 * (src/app/api/portal-contador/xml) só conferem a permissão e chamam daqui.
 */
import { z } from "zod";
import { MAX_PROBLEMS, unpackXmls } from "@/domain/partners/xml-import";
import { isUserFacingError } from "../auth/errors";
import { OFFICE_CHANGED, type PartnerContext } from "../auth/partner-session";
import { readBodyLimited, storedFileHeaders } from "../files/http";
import { XmlBusyError, finishExport, finishImport, storeXmls } from "../partners/xml";
import { exportResponse, readXmlContent } from "../partners/xml-content";
import { XLSX_TYPE } from "../partners/xml-sheet";
import { actorOf, answer, deliveryFailed, fileError, refuse } from "./http";
import { scopeOf } from "./scope";
import { findXmlFile, getXmlExport, getXmlImportRow, getXmlSheet } from "./xml";

const TAG = "xmlinter";
const BACK = { href: "/portal-contador/xml", label: "Voltar ao XMLInter" };
/** Os XML do lote e o índice deles, abaixo do limite de ~4,5 MB por pedido na Vercel. */
const MAX_BODY_BYTES = 4_000_000;

export const xmlError = (request: Request, status: number, message: string): Response => fileError(request, status, message, BACK);

const attachment = (content: Buffer, name: string, mimeType: string): Response => new Response(new Uint8Array(content), { headers: storedFileHeaders({ name, mimeType, size: content.byteLength }, true) });

/** 503: outra pessoa do escritório está gravando, e o navegador tenta de novo. */
const statusOf = (error: Error) => (error instanceof XmlBusyError ? 503 : 400);

/** Um lote da importação (`?escritorio=&importacao=&lote=`). O navegador repete o que falhar: o mesmo lote não conta duas vezes. */
export async function receiveXmls(ctx: PartnerContext, request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  if (params.get("escritorio") !== ctx.office.id) return refuse(OFFICE_CHANGED, 409);
  const batch = params.get("lote") ?? "";
  const body = await readBodyLimited(request, MAX_BODY_BYTES);
  if (!body) return refuse("O lote passou do tamanho permitido.", 413);
  const files = unpackXmls(body);
  if (!files || !/^\d{1,6}$/.test(batch)) return refuse("O lote chegou incompleto. Recarregue a página e importe de novo.");
  return answer(
    TAG,
    "Não foi possível guardar estes XML.",
    () => storeXmls(ctx.office, { code: params.get("importacao") ?? "", batch: Number(batch), files }, actorOf(ctx)),
    statusOf,
  );
}

const total = z.number().int().min(0).max(10_000_000);
const leftSchema = z.object({
  skipped: total,
  refused: total,
  problems: z.array(z.object({ file: z.string().max(500), reason: z.string().max(500) })).max(MAX_PROBLEMS),
  expected: total.optional(),
});

/** Encerra a importação (`?escritorio=&importacao=`) e devolve o resumo dela. O navegador repete se a resposta não voltar. */
export async function closeXmlImport(ctx: PartnerContext, request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  if (params.get("escritorio") !== ctx.office.id) return refuse(OFFICE_CHANGED, 409);
  const left = leftSchema.safeParse(await request.json().catch(() => null));
  if (!left.success) return refuse("O resumo da importação chegou incompleto.");
  return answer(TAG, "Não foi possível encerrar a importação.", async () => getXmlImportRow(scopeOf(ctx), await finishImport(ctx.office.id, params.get("importacao") ?? "", left.data, actorOf(ctx))), statusOf);
}

/** Um XML, como entrou: o da nota ou, com `?evento=`, o de um evento dela. */
export async function sendXml(ctx: PartnerContext, request: Request, noteId: string): Promise<Response> {
  try {
    const file = await findXmlFile(scopeOf(ctx), noteId, new URL(request.url).searchParams.get("evento"));
    if (!file) return xmlError(request, 404, "XML não encontrado: a nota pode ter sido excluída.");
    return attachment(await readXmlContent(ctx.office.id, file.id, file.content), file.name, "application/xml");
  } catch (error) {
    return deliveryFailed(TAG, request, error, "Não foi possível abrir o XML. Tente de novo.", BACK);
  }
}

/** O arquivo de uma exportação, agora ou de novo. Só quando ele chega inteiro os meses contam como exportados. */
export async function sendXmlExport(ctx: PartnerContext, request: Request, id: string): Promise<Response> {
  try {
    const move = await getXmlExport(scopeOf(ctx), id);
    if (!move) return xmlError(request, 404, "Exportação não encontrada.");
    return await exportResponse(move, () => finishExport(ctx.office.id, move.id, actorOf(ctx)));
  } catch (error) {
    return deliveryFailed(TAG, request, error, "Não foi possível montar o arquivo. Tente de novo.", BACK);
  }
}

/** A planilha das notas da lista, com os filtros da tela. Não marca nada como exportado. */
export async function sendXmlSheet(ctx: PartnerContext, request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams;
    const { name, content } = await getXmlSheet(scopeOf(ctx), (key) => params.get(key) ?? undefined);
    return attachment(content, name, XLSX_TYPE);
  } catch (error) {
    // Notas demais ou nenhuma: quem resolve é a pessoa, nos filtros.
    if (isUserFacingError(error)) return xmlError(request, 400, error.message);
    return deliveryFailed(TAG, request, error, "Não foi possível montar a planilha. Tente de novo.", BACK);
  }
}
