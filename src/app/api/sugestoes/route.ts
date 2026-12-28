import { z } from "zod";
import { AGENT_KINDS } from "@/server/ai/types";
import { failAction, PermissionError, requireApiPermission } from "@/server/auth/session";
import { AGENT_KEY, suggestionsFor } from "@/server/automations/suggestions";

/** A IA tem até 60 s para responder; o resto é folga para montar o contexto. */
export const maxDuration = 90;

const bodySchema = z.object({ kind: z.enum(AGENT_KINDS), subjectId: z.string() });

/**
 * Sugestões das regras mais as da IA, no clique em "Pedir mais à IA" de uma tela interna. Corpo JSON: { kind, subjectId }.
 * É rota, e não action, porque as actions de uma tela rodam uma de cada vez: a espera pela IA seguraria os outros botões.
 */
export async function POST(request: Request) {
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ ok: false, error: "Pedido inválido." }, { status: 400 });
  const { kind, subjectId } = body.data;
  const user = await requireApiPermission(AGENT_KEY[kind]);
  if (user instanceof Response) return user;
  try {
    return Response.json({ ok: true, data: await suggestionsFor(user, kind, subjectId, { useLlm: true }) });
  } catch (error) {
    return Response.json(failAction(error, "Não foi possível pedir à IA", "sugestoes"), { status: error instanceof PermissionError ? 403 : 400 });
  }
}
