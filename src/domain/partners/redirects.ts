/**
 * Portal do Contador — destinos por público (puro). O servidor decide para onde a pessoa vai depois de entrar:
 * o `next` pedido só vale se for do público certo (parceiro: só o portal; interno: nunca o portal). Ver
 * docs/portal-contador/03-especificacao.md, seção 1.3 ("Entrada" e "Destino de acesso negado por público").
 */

export type Audience = "interno" | "parceiro";

/** Início do portal (a Visão geral faz para o parceiro o papel do Meu Dia). */
export const PORTAL_HOME = "/portal-contador";
/**
 * Senha provisória ainda não trocada: toda página do portal manda para cá (requirePortalScreen), e o layout mostra só
 * "Sua senha de acesso" — nenhuma página lê dado antes da troca.
 */
export const PORTAL_CREATE_PASSWORD = `${PORTAL_HOME}/criar-senha`;
/** Destino de acesso negado no portal: a Visão geral nunca é negada a um vínculo ativo, então não há laço. */
export const PORTAL_DENIED_REDIRECT = `${PORTAL_HOME}?erro=sem-permissao`;
/** Início interno (o mesmo de sempre). */
export const INTERNAL_HOME = "/meu-dia";

const MAX_NEXT = 2048;

/** Caminho do portal (a raiz `/portal-contador` ou qualquer coisa abaixo dela). Não confunde com `/portal` (cliente). */
export function isPortalPath(pathname: string): boolean {
  const path = pathname.split(/[?#]/, 1)[0];
  return path === PORTAL_HOME || path.startsWith(`${PORTAL_HOME}/`);
}

/** Arquivo do portal aberto pelo endereço (planilha, XML, documento): depois de entrar, só o parceiro volta a ele. */
const isPortalFilePath = (raw: string): boolean => raw.startsWith("/api/portal-contador/");

/** Caminho interno seguro: começa com uma barra só, sem barra invertida, sem caractere de controle, fora do login. */
function isSafeInternalPath(raw: string): boolean {
  if (!raw.startsWith("/") || raw.startsWith("//")) return false;
  if (raw.includes("\\")) return false;
  if (/[\u0000-\u001f\u007f]/.test(raw)) return false;
  const path = raw.split(/[?#]/, 1)[0];
  if (path === "/login" || path.startsWith("/login/")) return false;
  return true;
}

/**
 * Destino depois da entrada. `raw` é o `next` pedido (vem do navegador, não é confiável). Parceiro só vai a caminho do
 * portal; interno nunca vai ao portal. Fora disso, o início do público.
 */
export function safeNextFor(audience: Audience, raw: unknown): string {
  const home = audience === "parceiro" ? PORTAL_HOME : INTERNAL_HOME;
  if (typeof raw !== "string" || !raw || raw.length > MAX_NEXT || !isSafeInternalPath(raw)) return home;
  const portal = isPortalPath(raw) || isPortalFilePath(raw);
  if (audience === "parceiro") return portal ? raw : home;
  return portal ? home : raw;
}
