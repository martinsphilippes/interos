/**
 * Portal do Contador — DriveInter: envio e download (seção 8.4). As rotas (src/app/api/portal-contador/documentos) só
 * conferem a permissão e chamam daqui.
 *
 * O arquivo sobe em partes (limite de ~4,5 MB por pedido na Vercel) e desce em stream (a resposta não tem esse limite).
 */
import { z } from "zod";
import { DRIVE_MAX_SELECTION, DRIVE_ZIP_MAX_BYTES, opensInBrowser } from "@/domain/partners/office-drive";
import { formatBytes } from "@/domain/stored-files";
import { dateKey } from "@/lib/format";
import { isUserFacingError } from "../auth/errors";
import { OFFICE_CHANGED, canPortal, type PartnerContext } from "../auth/partner-session";
import { htmlErrorPage, readBodyLimited, wantsHtml } from "../files/http";
import { DRIVE_MAX_PART_BYTES, cancelUpload, completeUpload, putPart, startUpload } from "../partners/drive";
import { fileResponse, zipResponse } from "../partners/drive-content";
import type { PartnerActor } from "../partners/service";
import { driveAccess, openableFiles, placeNames, taskFiles } from "./drive";
import { scopeOf } from "./scope";

const actorOf = (ctx: PartnerContext): PartnerActor => ({ kind: "parceiro", id: ctx.user.id, name: ctx.user.name });
const refuse = (error: string, status = 400) => Response.json({ ok: false, error }, { status });

async function answer(fallback: string, run: () => Promise<unknown>): Promise<Response> {
  try {
    return Response.json({ ok: true, data: (await run()) ?? null });
  } catch (error) {
    if (isUserFacingError(error)) return refuse(error.message);
    console.error(`[driveinter] ${fallback}`, error);
    return refuse(fallback, 500);
  }
}

const id = z.string().trim().min(1).max(300);
const startSchema = z.object({
  /** Escritório que a tela mostrava: nada vai para outro, se ele mudou em outra aba. */
  officeId: id,
  name: z.string().min(1).max(300),
  size: z.number().int().positive(),
  sha256: z.string().max(80),
  clientId: id.nullable(),
  folder: id,
  competence: z.string().max(10).nullable(),
  taskId: id.optional(),
});

export async function openDriveUpload(ctx: PartnerContext, request: Request): Promise<Response> {
  const body = startSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return refuse("Dados do arquivo inválidos.");
  const { officeId, ...input } = body.data;
  if (officeId !== ctx.office.id) return refuse(OFFICE_CHANGED, 409);
  return answer("Não foi possível começar o envio.", () => startUpload(ctx.office.id, input, actorOf(ctx), driveAccess(scopeOf(ctx))));
}

export async function receiveDrivePart(ctx: PartnerContext, request: Request, fileId: string): Promise<Response> {
  const part = new URL(request.url).searchParams.get("parte") ?? "";
  if (!/^\d{1,3}$/.test(part)) return refuse("Parte do arquivo inválida.");
  const bytes = await readBodyLimited(request, DRIVE_MAX_PART_BYTES);
  if (!bytes) return refuse("Parte do arquivo maior que o permitido.", 413);
  return answer("Não foi possível guardar esta parte do arquivo.", () => putPart(ctx.office.id, fileId, Number(part), bytes, actorOf(ctx)));
}

export const finishDriveUpload = (ctx: PartnerContext, fileId: string): Promise<Response> =>
  answer("Não foi possível concluir o envio.", () => completeUpload(ctx.office.id, fileId, actorOf(ctx), driveAccess(scopeOf(ctx))));

export const cancelDriveUpload = (ctx: PartnerContext, fileId: string): Promise<Response> => answer("Não foi possível cancelar o envio.", () => cancelUpload(ctx.office.id, fileId, actorOf(ctx)));

export async function listTaskFiles(ctx: PartnerContext, request: Request): Promise<Response> {
  const taskId = id.safeParse(new URL(request.url).searchParams.get("tarefa"));
  if (!taskId.success) return refuse("Tarefa não informada.");
  return answer("Não foi possível carregar os arquivos.", () => taskFiles(scopeOf(ctx), taskId.data));
}

const BACK = { href: "/portal-contador/documentos", label: "Voltar aos documentos" };

/** Erro de quem abriu um endereço de arquivo: página legível na aba nova, JSON quando foi a tela que chamou. */
export function driveError(request: Request, status: number, message: string): Response {
  return wantsHtml(request) ? htmlErrorPage(status, message, status === 401 ? { href: "/login", label: "Entrar" } : BACK) : refuse(message, status);
}

/** Falha ao entregar: com o motivo, quando ele é para a pessoa. */
function deliveryFailed(request: Request, error: unknown, fallback: string): Response {
  console.error(`[driveinter] ${fallback}`, error);
  return isUserFacingError(error) ? driveError(request, 503, error.message) : driveError(request, 500, fallback);
}

/** Abre no navegador o que ele mostra (PDF, imagem, texto); o resto, e `?download=1`, baixa. */
export async function sendDriveFile(ctx: PartnerContext, request: Request, fileId: string): Promise<Response> {
  try {
    const [file] = await openableFiles(scopeOf(ctx), [fileId], { trash: canPortal(ctx, "contador.documentos.lixeira.ver") });
    if (!file) return driveError(request, 404, "Arquivo não encontrado: ele pode ter sido excluído.");
    return await fileResponse(file, new URL(request.url).searchParams.get("download") === "1" || !opensInBrowser(file.mimeType));
  } catch (error) {
    return deliveryFailed(request, error, "Não foi possível abrir o arquivo. Tente de novo.");
  }
}

/** Vários arquivos num .zip, em pastas por cliente. */
export async function sendDriveZip(ctx: PartnerContext, request: Request): Promise<Response> {
  const ids = [...new Set((new URL(request.url).searchParams.get("ids") ?? "").split(",").filter(Boolean))];
  if (!ids.length || ids.length > DRIVE_MAX_SELECTION) return driveError(request, 400, `Escolha de 1 a ${DRIVE_MAX_SELECTION} arquivos.`);
  try {
    const scope = scopeOf(ctx);
    const files = await openableFiles(scope, ids, { trash: false });
    if (files.length !== ids.length) return driveError(request, 404, "Um dos arquivos não está mais disponível. Recarregue a página.");
    const total = files.reduce((sum, f) => sum + f.size, 0);
    if (total > DRIVE_ZIP_MAX_BYTES) return driveError(request, 400, `Os arquivos somam ${formatBytes(total)}; o limite por download é ${formatBytes(DRIVE_ZIP_MAX_BYTES)}. Escolha menos arquivos.`);
    return await zipResponse(`documentos-${dateKey(new Date())}.zip`, files, await placeNames(scope, files));
  } catch (error) {
    return deliveryFailed(request, error, "Não foi possível montar o arquivo. Tente de novo.");
  }
}
