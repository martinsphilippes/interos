import { requirePortalApiPermission } from "@/server/auth/partner-session";
import { driveError, sendDriveZip } from "@/server/accountant-portal/drive-http";

/** O .zip é montado enquanto desce. */
export const maxDuration = 300;

/** Baixa vários arquivos num .zip (`?ids=a,b,c`). */
export async function GET(request: Request) {
  const ctx = await requirePortalApiPermission("contador.documentos.ver");
  if (ctx instanceof Response) return ctx.status === 401 ? driveError(request, 401, "Sua sessão expirou. Entre e baixe de novo.") : driveError(request, ctx.status, "Você não tem acesso aos documentos deste escritório.");
  return sendDriveZip(ctx, request);
}
