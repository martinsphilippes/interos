/**
 * Portal do Contador — ConnectInter: a ida à página da Meta e a volta (seção 8.9). A volta só vale no navegador em que o
 * responsável começou e para o escritório em que ele estava: quem confere é o cookie deixado na ida.
 */
import { randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { BusinessError } from "../auth/errors";
import { chatApp } from "../integrations/chat-app";
import { authorizeUrl } from "../integrations/meta-connect";
import { NOT_CONFIGURED, type Authorization } from "../partners/chat/channels";

/** Só vai para a rota que confere a volta. */
const COOKIE = { name: "interos_connectinter", path: "/api/portal-contador/conversas/numeros" };
/** Na página da Meta pode ser preciso criar a conta da empresa e esperar um código: o tempo sobra. */
const MAX_AGE = 3 * 3600;

/** Para onde a Meta devolve o responsável: a tela de ajustes. Precisa estar cadastrada no aplicativo da Meta. */
async function backUrl(): Promise<string> {
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host") ?? ""}/portal-contador/conversas/ajustes`;
}

export async function startAuthorization(officeId: string): Promise<string> {
  const app = chatApp();
  if (!app) throw new BusinessError(NOT_CONFIGURED);
  const state = randomBytes(24).toString("base64url");
  (await cookies()).set({ ...COOKIE, value: `${officeId}.${state}`, httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: MAX_AGE });
  return authorizeUrl(app, await backUrl(), state);
}

/** Confere a volta e a gasta: a mesma não serve duas vezes. */
export async function finishAuthorization(officeId: string, { code, state }: { code: string; state: string }): Promise<Authorization> {
  const jar = await cookies();
  if (jar.get(COOKIE.name)?.value !== `${officeId}.${state}`) throw new BusinessError("A autorização venceu, ou começou em outro navegador ou escritório. Clique em Ligar um número e tente de novo.");
  jar.delete(COOKIE);
  return { code, redirectUri: await backUrl() };
}
