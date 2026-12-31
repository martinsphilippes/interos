/** Portal do Contador — respostas das rotas (src/app/api/portal-contador): JSON para a tela, página legível para quem abriu o endereço. */
import { isUserFacingError } from "../auth/errors";
import type { PartnerContext } from "../auth/partner-session";
import { PARTNER_SESSION_COOKIE } from "../auth/partner-session-token";
import { htmlErrorPage, signInToOpen, wantsHtml } from "../files/http";
import type { PartnerActor } from "../partners/service";

export const actorOf = (ctx: PartnerContext): PartnerActor => ({ kind: "parceiro", id: ctx.user.id, name: ctx.user.name });

export const refuse = (error: string, status = 400): Response => Response.json({ ok: false, error }, { status });

/** Resposta à tela. O motivo só vai quando é para a pessoa; o resto fica no log. */
export async function answer(tag: string, fallback: string, run: () => Promise<unknown>, statusOf: (error: Error) => number = () => 400): Promise<Response> {
  try {
    return Response.json({ ok: true, data: (await run()) ?? null });
  } catch (error) {
    if (isUserFacingError(error)) return refuse(error.message, statusOf(error));
    console.error(`[${tag}] ${fallback}`, error);
    return refuse(fallback, 500);
  }
}

export interface BackLink {
  href: string;
  label: string;
}

/** Erro de quem abriu um endereço de arquivo: a tela de entrar (sem sessão) ou página legível; JSON quando foi a tela que chamou. */
export function fileError(request: Request, status: number, message: string, back: BackLink): Response {
  if (!wantsHtml(request)) return refuse(message, status);
  return status === 401 ? signInToOpen(request, PARTNER_SESSION_COOKIE) : htmlErrorPage(status, message, back);
}

/** Falha ao entregar um arquivo: com o motivo, quando ele é para a pessoa. */
export function deliveryFailed(tag: string, request: Request, error: unknown, fallback: string, back: BackLink): Response {
  console.error(`[${tag}] ${fallback}`, error);
  return isUserFacingError(error) ? fileError(request, 503, error.message, back) : fileError(request, 500, fallback, back);
}
