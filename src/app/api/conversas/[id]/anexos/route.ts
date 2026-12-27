import { z } from "zod";
import { requireApiPermission } from "@/server/auth/session";
import { startAttachment } from "@/server/conversations/media";
import { assertCanAttach, mediaErrorResponse } from "@/server/conversations/media-access";
import { SHA256_TAG } from "@/domain/stored-files";

const startSchema = z.object({ name: z.string().trim().min(1).max(300), size: z.number().int().positive(), sha256: z.string().regex(SHA256_TAG) });

/**
 * Abre o envio de um anexo da conversa. O conteúdo sobe em partes de 2 MB pela rota ./[arquivo] (limite de ~4,5 MB por
 * requisição na Vercel). A mensagem só sai depois, por sendConversationMessageAction. Corpo: { name, size, sha256 }.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireApiPermission("comunicacao.central.atender");
  if (user instanceof Response) return user;
  const { id } = await params;
  try {
    const c = await assertCanAttach(user, id);
    const body = startSchema.safeParse(await request.json().catch(() => null));
    if (!body.success) return Response.json({ ok: false, error: "Dados do arquivo inválidos." }, { status: 400 });
    const file = await startAttachment(c.id, body.data, { id: user.id, name: user.name });
    return Response.json({ ok: true, data: { id: file.id, chunkSize: file.chunkSize, chunkCount: file.chunkCount } });
  } catch (error) {
    return mediaErrorResponse(error, "Não foi possível começar o envio do arquivo.");
  }
}
