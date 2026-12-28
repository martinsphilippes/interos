import { requirePortalApiPermission } from "@/server/auth/partner-session";
import { cancelDriveUpload, driveError, finishDriveUpload, receiveDrivePart, sendDriveFile } from "@/server/accountant-portal/drive-http";

/** A função fica viva enquanto o arquivo desce, e concluir relê o arquivo inteiro para conferir. */
export const maxDuration = 300;

type Params = { params: Promise<{ arquivo: string }> };

/** Abre ou baixa (`?download=1`) o arquivo. */
export async function GET(request: Request, { params }: Params) {
  const ctx = await requirePortalApiPermission("contador.documentos.ver");
  if (ctx instanceof Response) return ctx.status === 401 ? driveError(request, 401, "Sua sessão expirou. Entre e abra o arquivo de novo.") : driveError(request, ctx.status, "Você não tem acesso aos documentos deste escritório.");
  return sendDriveFile(ctx, request, (await params).arquivo);
}

/** Uma parte do arquivo (`?parte=N`, corpo binário). Só quem abriu o envio. */
export async function PUT(request: Request, { params }: Params) {
  const ctx = await requirePortalApiPermission("contador.documentos.organizar");
  return ctx instanceof Response ? ctx : receiveDrivePart(ctx, request, (await params).arquivo);
}

/** Conclui o envio: o servidor confere o conteúdo e publica. */
export async function POST(_request: Request, { params }: Params) {
  const ctx = await requirePortalApiPermission("contador.documentos.organizar");
  return ctx instanceof Response ? ctx : finishDriveUpload(ctx, (await params).arquivo);
}

/** Cancela o próprio envio e devolve o espaço. */
export async function DELETE(_request: Request, { params }: Params) {
  const ctx = await requirePortalApiPermission("contador.documentos.organizar");
  return ctx instanceof Response ? ctx : cancelDriveUpload(ctx, (await params).arquivo);
}
