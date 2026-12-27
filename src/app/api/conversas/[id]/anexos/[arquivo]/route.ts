import { requireApiPermission } from "@/server/auth/session";
import { completeAttachment, putAttachmentChunk } from "@/server/conversations/media";
import { assertCanAttach, mediaErrorResponse } from "@/server/conversations/media-access";
import { readBodyLimited } from "@/server/files/http";
import { STORED_FILE_CHUNK_BYTES } from "@/domain/stored-files";

/** Concluir confere o SHA-256 de até 50 MB (partes lidas do banco uma a uma). */
export const maxDuration = 300;

type Params = { params: Promise<{ id: string; arquivo: string }> };

/** Uma parte do anexo (`?parte=N`, corpo binário de até 2 MB). Só quem abriu o envio. */
export async function PUT(request: Request, { params }: Params) {
  const user = await requireApiPermission("comunicacao.central.atender");
  if (user instanceof Response) return user;
  const { id, arquivo } = await params;
  try {
    const c = await assertCanAttach(user, id);
    const part = new URL(request.url).searchParams.get("parte") ?? "";
    if (!/^\d{1,5}$/.test(part)) return Response.json({ ok: false, error: "Parte inválida." }, { status: 400 });
    const bytes = await readBodyLimited(request, STORED_FILE_CHUNK_BYTES);
    if (!bytes) return Response.json({ ok: false, error: "Parte maior que o permitido." }, { status: 413 });
    await putAttachmentChunk(c.id, arquivo, Number(part), bytes, { id: user.id, name: user.name });
    return Response.json({ ok: true, data: { index: Number(part) } });
  } catch (error) {
    return mediaErrorResponse(error, "Não foi possível enviar esta parte do arquivo.");
  }
}

/** Conclui o envio: confere tamanho e SHA-256. Repetir devolve o mesmo arquivo (nada é mandado ao cliente aqui). */
export async function POST(_request: Request, { params }: Params) {
  const user = await requireApiPermission("comunicacao.central.atender");
  if (user instanceof Response) return user;
  const { id, arquivo } = await params;
  try {
    const c = await assertCanAttach(user, id);
    const file = await completeAttachment(c.id, arquivo, { id: user.id, name: user.name });
    return Response.json({ ok: true, data: { id: file.id } });
  } catch (error) {
    return mediaErrorResponse(error, "Não foi possível concluir o envio do arquivo.");
  }
}
