import { requireAppRequest } from "@/server/auth/app-session";
import { isRefusal, openAppUpload, refuse } from "@/server/client-app/http";

/** Abre o envio de um arquivo do cliente; o conteúdo sobe em partes por ./[id]. */
export async function POST(request: Request, { params }: { params: Promise<{ office: string }> }) {
  const ctx = await requireAppRequest((await params).office, "gravar");
  return isRefusal(ctx) ? refuse(ctx.error, ctx.status) : openAppUpload(ctx, request);
}
