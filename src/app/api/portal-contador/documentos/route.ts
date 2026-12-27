import { requirePortalApiPermission } from "@/server/auth/partner-session";
import { listTaskFiles, openDriveUpload } from "@/server/accountant-portal/drive-http";

/** Arquivos anexados a uma tarefa (`?tarefa=<id>`). */
export async function GET(request: Request) {
  const ctx = await requirePortalApiPermission("contador.documentos.ver");
  return ctx instanceof Response ? ctx : listTaskFiles(ctx, request);
}

/** Abre o envio de um arquivo e reserva o espaço; o conteúdo sobe em partes por ./[arquivo]. */
export async function POST(request: Request) {
  const ctx = await requirePortalApiPermission("contador.documentos.organizar");
  return ctx instanceof Response ? ctx : openDriveUpload(ctx, request);
}
