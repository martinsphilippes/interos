/**
 * Portal do Cliente (D31, etapa 6B) — regras puras do link (formato do token, validade, revogação, um evento de
 * acesso por dia). Sem dependências de servidor: usado pelo serviço, pela página pública, pelo seed e pelos testes.
 *
 * Desenho: o token são 32 bytes aleatórios em base64url (43 caracteres), exibido UMA vez; o documento em
 * `portal_links` tem id = sha256(token) em hex e nunca guarda o token (nem em claro, nem cifrado).
 */
import type { PortalLink } from "./types";

/** Validade padrão de um link gerado pela tela (dias; configurável no diálogo). */
export const PORTAL_DEFAULT_DAYS = 90;
/** Validade de um link gerado automaticamente no envio de uma mensagem com `{linkPortal}` (dias). */
export const PORTAL_MESSAGE_DAYS = 30;
export const PORTAL_MIN_DAYS = 1;
export const PORTAL_MAX_DAYS = 365;

/** Mensagem ÚNICA para link inexistente, revogado, expirado ou malformado (não revela se o link existiu). */
export const PORTAL_INVALID_MESSAGE = "Link inválido ou expirado";

/** 32 bytes em base64url sem padding = 43 caracteres. */
export const PORTAL_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
/** Id do documento: sha256 do token em hex. */
export const PORTAL_LINK_ID_PATTERN = /^[0-9a-f]{64}$/;

export type PortalLinkOrigin = PortalLink["origin"];
export const PORTAL_ORIGIN_LABELS: Record<PortalLinkOrigin, string> = { manual: "Gerado na tela", mensagem: "Enviado em mensagem" };

export type PortalLinkState = "ativo" | "revogado" | "expirado";
export const PORTAL_LINK_STATE_LABELS: Record<PortalLinkState, string> = { ativo: "Ativo", revogado: "Revogado", expirado: "Expirado" };

const DAY_MS = 24 * 60 * 60 * 1000;

/** O texto tem o formato de um token do portal (descarta lixo antes de qualquer leitura no banco). */
export function isPortalTokenFormat(token: string | undefined | null): token is string {
  return typeof token === "string" && PORTAL_TOKEN_PATTERN.test(token);
}

export function isPortalLinkId(id: string | undefined | null): id is string {
  return typeof id === "string" && PORTAL_LINK_ID_PATTERN.test(id);
}

/** Validade em dias limitada ao intervalo aceito (inteiro). */
export function clampPortalDays(days: number | undefined, fallback = PORTAL_DEFAULT_DAYS): number {
  const n = Number.isFinite(days) ? Math.round(days as number) : fallback;
  return Math.min(PORTAL_MAX_DAYS, Math.max(PORTAL_MIN_DAYS, n));
}

/** Data de expiração (ISO) a partir de agora. */
export function portalExpiresAt(days: number, now: Date = new Date()): string {
  return new Date(now.getTime() + clampPortalDays(days) * DAY_MS).toISOString();
}

/** Situação do link: revogado vence expirado (a revogação é uma decisão registrada). */
export function portalLinkState(link: Pick<PortalLink, "expiresAt" | "revokedAt">, now: Date = new Date()): PortalLinkState {
  if (link.revokedAt) return "revogado";
  if (!link.expiresAt || link.expiresAt <= now.toISOString()) return "expirado";
  return "ativo";
}

export function isPortalLinkUsable(link: Pick<PortalLink, "expiresAt" | "revokedAt"> | null | undefined, now: Date = new Date()): boolean {
  return Boolean(link) && portalLinkState(link!, now) === "ativo";
}

/**
 * O acesso de agora deve gerar o evento `portal.accessed`? No máximo um por dia (chave AAAA-MM-DD de São Paulo) por
 * link; `lastAccessEventDay` é gravado na mesma transação que conta o acesso.
 */
export function shouldEmitPortalAccess(link: Pick<PortalLink, "lastAccessEventDay">, todayKey: string): boolean {
  return link.lastAccessEventDay !== todayKey;
}

/** O texto de uma mensagem pede o link do portal (gera-se um link novo SÓ nesse caso). */
export function templateUsesPortalLink(text: string | undefined | null): boolean {
  return typeof text === "string" && text.includes("{linkPortal}");
}

/** Caminho público do portal para um token. */
export function portalPath(token: string): string {
  return `/portal/${token}`;
}

/** Nosso número do boleto do Bradesco na rota do PDF do portal: 11 dígitos, o mesmo impresso no boleto. */
export const PORTAL_BOLETO_REF_PATTERN = /^\d{11}$/;

/**
 * Caminho público do PDF do boleto emitido pelo INTEROS, pelo nosso número. Ao contrário da chave posicional (b1,
 * b2…), não muda quando outras cobranças são pagas: serve também para o link mandado numa mensagem.
 */
export function portalBoletoPath(token: string, nossoNumero: string): string {
  return `${portalPath(encodeURIComponent(token))}/boleto/${encodeURIComponent(nossoNumero)}`;
}

/**
 * Endereço do PDF do boleto a partir do endereço absoluto de um link do portal (`portalUrl`): o que vai na mensagem
 * de cobrança com `{linkBoleto}` (Bradesco 2b-2d-2b). Leva o mesmo token: quem recebe o boleto também abre o portal.
 */
export function portalBoletoUrl(portalLinkUrl: string, nossoNumero: string): string {
  return `${portalLinkUrl.replace(/\/$/, "")}/boleto/${encodeURIComponent(nossoNumero)}`;
}

/** Resposta do PDF do boleto que não pôde ser gerado agora (o link vale; os outros meios de pagamento seguem no portal). */
export const PORTAL_BOLETO_UNAVAILABLE_MESSAGE =
  "Não foi possível abrir o boleto em PDF agora. No portal você encontra a linha digitável e o Pix copia e cola desta cobrança; se precisar, fale com o Financeiro da Intercert.";

/** Linha do link do portal numa mensagem ("" quando não há link). Mesmo formato de {linkBoleto}. */
export function portalLinkLine(url: string | null | undefined): string {
  return url ? `Portal do cliente: ${url}\n` : "";
}

/** Troca `{linkPortal}` pela linha do link (ou remove, sem link) e arruma espaços/quebras como a régua. */
export function fillPortalLink(text: string, url: string | null | undefined): string {
  return fillMarker(text, "{linkPortal}", portalLinkLine(url));
}

/**
 * O texto de uma mensagem pede o link do boleto. No boleto emitido pelo INTEROS o link é o do PDF no portal, gerado
 * no envio (como `{linkPortal}`); nos outros, o PDF anexado ao boleto ou o link de pagamento já gravados.
 */
export function templateUsesBoletoLink(text: string | undefined | null): boolean {
  return typeof text === "string" && text.includes("{linkBoleto}");
}

/** Troca `{linkBoleto}` pela linha já pronta ("Boleto (PDF): …\n", ou "" sem link) e arruma espaços/quebras. */
export function fillBoletoLink(text: string, line: string): string {
  return fillMarker(text, "{linkBoleto}", line);
}

/**
 * Marcador sozinho numa linha: a linha pronta (que já termina em quebra) toma o lugar dela, sem deixar linha em branco
 * — e, sem link, a linha some. No meio do texto (como na régua: "{linhaDigitavel}{linkBoleto}Qualquer dúvida…"), troca
 * só o marcador.
 */
function fillMarker(text: string, marker: string, line: string): string {
  return text
    .replace(new RegExp(`(?<=^|\\n)${escapeRegExp(marker)}\\n`, "g"), () => line)
    .split(marker)
    .join(line)
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Marcador gravado no lugar do link do portal (o link contém o token, que nunca é gravado). */
export const PORTAL_URL_MASK = "[link do portal do cliente — não fica registrado]";
/** Marcador gravado no lugar do link do PDF do boleto no portal (o mesmo token do portal). */
export const PORTAL_BOLETO_URL_MASK = "[link do boleto em PDF — não fica registrado]";

/** O que aparece no chat, no lugar do link, para quem não pode vê-lo (ele abre o portal do cliente sem senha). */
export const PORTAL_URL_HIDDEN = "[link do portal do cliente — seu acesso não mostra o link]";

export function hasPortalMask(text: string): boolean {
  return text.includes(PORTAL_URL_MASK) || text.includes(PORTAL_BOLETO_URL_MASK);
}

/** Troca os marcadores do registro pelo aviso de que o link existe, mas o acesso da pessoa não o mostra. */
export function hidePortalLinks(text: string): string {
  return text.split(PORTAL_BOLETO_URL_MASK).join(PORTAL_URL_HIDDEN).split(PORTAL_URL_MASK).join(PORTAL_URL_HIDDEN);
}

/**
 * Texto gravável: o link do portal sai mascarado de comunicações, eventos e tarefas — o do PDF do boleto
 * (`<link>/boleto/<nosso número>`) com o próprio marcador, antes do link do portal.
 */
export function redactPortalUrl(text: string, url: string | null | undefined): string {
  if (!url) return text;
  return text
    .replace(new RegExp(`${escapeRegExp(url)}/boleto/\\d*`, "g"), () => PORTAL_BOLETO_URL_MASK)
    .split(url)
    .join(PORTAL_URL_MASK);
}
