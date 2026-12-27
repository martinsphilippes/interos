import { requireAppRequest } from "@/server/auth/app-session";
import { appFileError, cancelAppUpload, finishAppUpload, isRefusal, receiveAppPart, refuse, sendAppFile } from "@/server/client-app/http";

/** A função fica viva enquanto o arquivo desce, e concluir relê o arquivo inteiro para conferir. */
export const maxDuration = 300;

type Params = { params: Promise<{ office: string; id: string }> };

/** Abre ou baixa (`?download=1`) um documento do app. */
export async function GET(request: Request, { params }: Params) {
  const { office, id } = await params;
  const ctx = await requireAppRequest(office, "ler");
  return isRefusal(ctx) ? appFileError(office, request, ctx.status, ctx.error) : sendAppFile(ctx, request, id);
}

/** Uma parte do arquivo (`?parte=N`, corpo binário). Só quem abriu o envio. */
export async function PUT(request: Request, { params }: Params) {
  const { office, id } = await params;
  const ctx = await requireAppRequest(office, "gravar");
  return isRefusal(ctx) ? refuse(ctx.error, ctx.status) : receiveAppPart(ctx, request, id);
}

/** Conclui o envio: o servidor confere o conteúdo, guarda no lugar certo e responde o pedido. */
export async function POST(request: Request, { params }: Params) {
  const { office, id } = await params;
  const ctx = await requireAppRequest(office, "gravar");
  return isRefusal(ctx) ? refuse(ctx.error, ctx.status) : finishAppUpload(ctx, request, id);
}

/** Cancela o próprio envio e devolve o espaço. */
export async function DELETE(_request: Request, { params }: Params) {
  const { office, id } = await params;
  const ctx = await requireAppRequest(office, "gravar");
  return isRefusal(ctx) ? refuse(ctx.error, ctx.status) : cancelAppUpload(ctx, id);
}
