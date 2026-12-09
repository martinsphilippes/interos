"use client";

import { isAuthApiError, isAuthRetryableFetchError, type SupabaseClient } from "@supabase/supabase-js";
import { discardSupabaseSession } from "@/lib/supabase/client";

/**
 * Erro com mensagem já pronta para o usuário (resposta do /api/auth/session; `status` 0 = erro montado na própria
 * tela). `retryable`: a sessão do Supabase foi mantida e dá para tentar de novo com ela (erro do servidor, ou token
 * recusado no caminho).
 */
export class SessionError extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
    this.name = "SessionError";
  }
  get retryable(): boolean {
    return this.status >= 500 || this.status === 401;
  }
}

/*
 * Corte pendente: a senha foi trocada pelo link do e-mail, mas a entrada no INTEROS não terminou (ex.: servidor fora
 * do ar e a pessoa saiu da página). A marca fica neste navegador por 24 h, uma por pessoa, com o id dela no Supabase
 * (`sub` do token, nunca o e-mail) no nome; a próxima entrada DELA aqui (senha, Microsoft ou outro link) pede o corte
 * das outras sessões e apaga a marca. Pedir o corte só encerra as sessões da própria pessoa: uma marca a mais nunca
 * abre nada.
 */
const PENDING_CUT_PREFIX = "interos.corte-pendente:";
const PENDING_CUT_TTL_MS = 24 * 60 * 60 * 1000;

/** Id da pessoa no Supabase (claim `sub`) lido do token, sem conferir a assinatura: serve só para comparar marcas. */
export function tokenSubject(accessToken: string): string | null {
  try {
    const part = accessToken.split(".")[1];
    if (!part) return null;
    const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const sub = (JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="))) as { sub?: unknown }).sub;
    return typeof sub === "string" && sub.length > 0 ? sub : null;
  } catch {
    return null;
  }
}

/** Grava a marca do corte pendente (sem armazenamento disponível, ex.: aba privada, fica só o aviso da tela). */
export function markPendingCut(accessToken: string): void {
  const sub = tokenSubject(accessToken);
  if (!sub) return;
  try {
    window.localStorage.setItem(PENDING_CUT_PREFIX + sub, JSON.stringify({ until: Date.now() + PENDING_CUT_TTL_MS }));
  } catch {
    // Armazenamento indisponível: nada a fazer.
  }
}

/** Esta entrada é de uma pessoa com corte pendente neste navegador (dentro do prazo)? */
export function hasPendingCut(accessToken: string): boolean {
  const sub = tokenSubject(accessToken);
  if (!sub) return false;
  try {
    const raw = window.localStorage.getItem(PENDING_CUT_PREFIX + sub);
    if (!raw) return false;
    const mark = JSON.parse(raw) as { until?: unknown };
    if (typeof mark.until === "number" && mark.until >= Date.now()) return true;
    window.localStorage.removeItem(PENDING_CUT_PREFIX + sub);
    return false;
  } catch {
    return false;
  }
}

function clearPendingCut(accessToken: string): void {
  const sub = tokenSubject(accessToken);
  if (!sub) return;
  try {
    window.localStorage.removeItem(PENDING_CUT_PREFIX + sub);
  } catch {
    // Armazenamento indisponível: nada a fazer.
  }
}

/**
 * Troca o access token do Supabase Auth pelo cookie de sessão do INTEROS e descarta a sessão local do Supabase.
 * Lança SessionError com a mensagem do servidor quando o login não está vinculado/ativo.
 * Em erro do servidor (5xx) ou token recusado (401, ex.: venceu no caminho) a sessão do Supabase é mantida: dá para
 * tentar de novo com o mesmo login — getSession() renova o token (na tela de nova senha, o link já foi usado e não
 * serviria uma segunda vez). Nas demais recusas (403, 409…) ela é descartada: tentar de novo não mudaria a resposta.
 * Com corte pendente desta pessoa neste navegador, pede o corte das outras sessões mesmo sem o pedido explícito.
 */
export async function establishSession(accessToken: string, remember = true, options: { revokeOtherSessions?: boolean; next?: string } = {}): Promise<string> {
  const revoke = options.revokeOtherSessions === true || hasPendingCut(accessToken);
  const response = await fetch("/api/auth/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ accessToken, remember, ...(revoke ? { revokeOtherSessions: true } : {}), ...(options.next ? { next: options.next } : {}) }),
  });
  if (response.ok) {
    if (revoke) clearPendingCut(accessToken);
    await discardSupabaseSession();
    // Destino decidido pelo servidor conforme o público de quem entrou (equipe interna ou Portal do Contador).
    const body = (await response.json().catch(() => ({}))) as { redirectTo?: unknown };
    return typeof body.redirectTo === "string" && body.redirectTo.startsWith("/") && !body.redirectTo.startsWith("//") ? body.redirectTo : "/";
  }
  const body = (await response.json().catch(() => ({}))) as { error?: string; code?: string };
  // 409: já existe um corte posterior ao início desta entrada — o pendente está cumprido.
  if (body.code === "sessions_revoked") clearPendingCut(accessToken);
  const error = new SessionError(body.error ?? "Não foi possível entrar. Tente novamente.", response.status);
  if (!error.retryable) await discardSupabaseSession();
  throw error;
}

/** Tokens do fragmento (#access_token=…) do retorno do Supabase Auth (OAuth ou link de recuperação). */
export function readAuthFragment(): { accessToken?: string; refreshToken?: string; type?: string; error?: string } {
  if (typeof window === "undefined") return {};
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const query = new URLSearchParams(window.location.search);
  const error = params.get("error_description") ?? query.get("error_description") ?? undefined;
  return {
    accessToken: params.get("access_token") ?? undefined,
    refreshToken: params.get("refresh_token") ?? undefined,
    type: params.get("type") ?? undefined,
    error: error ?? undefined,
  };
}

const NO_CONNECTION = "Sem conexão com o servidor de autenticação.";
const RATE_LIMITED = "Muitas tentativas. Aguarde alguns minutos e tente novamente.";

/**
 * O Supabase Auth não atendeu: "sem_conexao" quando nenhuma resposta chegou (rede, DNS, bloqueio do navegador) e
 * "servidor" quando ele respondeu com erro do lado dele (5xx — ex.: o provedor de e-mail recusou o login do SMTP). O
 * supabase-js em uso entrega os dois como AuthRetryableFetchError (o 500 inclusive); só o status os separa.
 */
export function authUnavailable(error: unknown): "sem_conexao" | "servidor" | null {
  const e = (error ?? {}) as { status?: number; name?: string };
  if (typeof e.status === "number" && e.status >= 500) return "servidor";
  if (e.status === 0 || e.name === "AuthRetryableFetchError") return "sem_conexao";
  return null;
}

/**
 * Erro a mostrar no pedido do e-mail de senha ("Esqueci minha senha", "Ativar minha conta"); null = resposta neutra
 * (e-mail inexistente e demais). A falha do envio aparece: o Supabase só tenta enviar para e-mail cadastrado, então quem
 * chama a API direto já distingue os dois casos pelo 500 — esconder aqui só deixaria a pessoa esperando um e-mail que
 * não sai.
 */
export function passwordEmailError(error: unknown): string | null {
  const e = (error ?? {}) as { code?: string; status?: number };
  if (e.code === "validation_failed" || e.code === "email_address_invalid") return "Informe um e-mail válido.";
  if (e.code === "over_email_send_rate_limit" || e.code === "over_request_rate_limit" || e.status === 429) return RATE_LIMITED;
  switch (authUnavailable(error)) {
    case "servidor":
      return "Não foi possível enviar o e-mail agora. Tente de novo em alguns minutos; se continuar, avise a Intercert.";
    case "sem_conexao":
      return NO_CONNECTION;
  }
  return null;
}

/** Mensagem amigável para os erros do Supabase Auth (AuthApiError.code / status). */
export function authErrorMessage(error: unknown, fallback = "Não foi possível entrar. Tente novamente."): string {
  if (error instanceof SessionError) return error.message;
  const e = (error ?? {}) as { code?: string; status?: number; name?: string; message?: string };
  switch (e.code) {
    case "invalid_credentials":
      return "E-mail ou senha inválidos.";
    case "user_banned":
      return "Este usuário está desativado. Fale com o administrador.";
    case "email_not_confirmed":
      return "E-mail ainda não confirmado. Fale com o administrador.";
    case "over_request_rate_limit":
    case "over_email_send_rate_limit":
      return RATE_LIMITED;
    case "weak_password":
      return "Senha fraca: use pelo menos 8 caracteres, misturando letras e números.";
    case "same_password":
      return "A nova senha precisa ser diferente da atual.";
    case "validation_failed":
      return "Informe um e-mail válido.";
  }
  switch (authUnavailable(e)) {
    case "servidor":
      return "O servidor de autenticação teve um problema. Tente de novo em alguns minutos.";
    case "sem_conexao":
      return NO_CONNECTION;
  }
  if (e.message?.includes("Configuração do Supabase")) return "Configuração do Supabase ausente neste ambiente.";
  return fallback;
}

export type ResetAuth = Pick<SupabaseClient["auth"], "setSession" | "updateUser" | "getSession" | "refreshSession">;
export type ResetOutcome = "entrou" | "link_invalido" | "senha_salva_sem_sessao";

/** Progresso de "definir nova senha" entre tentativas (guardado pela tela). */
export interface ResetProgress {
  /** A senha já foi gravada: a nova tentativa só refaz a entrada. */
  saved: boolean;
  /** A sessão do link já foi aberta numa tentativa anterior: as seguintes a reaproveitam. */
  opened?: boolean;
  /** A resposta da gravação desta senha se perdeu (rede): ela pode ter sido gravada mesmo assim. */
  uncertainPassword?: string;
  /** O INTEROS recusou o token na última tentativa (401): a próxima força a renovação. */
  tokenRejected?: boolean;
  /** Destino depois de entrar, decidido pelo servidor conforme o público (equipe interna ou Portal do Contador). */
  destination?: string;
}

/** Recusas do Supabase que dizem que a sessão do link acabou (encerrada lá, ou token inválido). */
const LINK_ENDED_CODES = new Set(["session_not_found", "session_expired", "bad_jwt", "refresh_token_not_found"]);
function linkEnded(error: unknown): boolean {
  return isAuthApiError(error) && (error.status === 401 || LINK_ENDED_CODES.has(error.code ?? ""));
}

/**
 * Conclui "definir nova senha" pelo link do e-mail: abre a sessão do link, grava a senha e entra no INTEROS pedindo
 * para encerrar as outras sessões. Regras entre tentativas:
 * - a sessão do link é aberta uma vez; as tentativas seguintes a reaproveitam (o Supabase pode já ter trocado o token
 *   de renovação do link, que não serviria uma segunda vez). Se o Supabase disser que ela acabou, é "link inválido";
 * - a senha é gravada uma vez. Se a resposta da gravação se perdeu, "igual à atual" na nova tentativa COM A MESMA
 *   senha prova que ela foi gravada (com outra senha, por exemplo a antiga, continua sendo recusa);
 * - gravada a senha, fica a marca de corte pendente neste navegador até a entrada terminar (ver markPendingCut);
 * - com a senha gravada, a nova tentativa só refaz a entrada: getSession() (renova só o token vencido, sem ir ao
 *   Supabase quando ele está válido) ou, depois de um token recusado, refreshSession() (o relógio do aparelho pode
 *   estar atrasado).
 * Falta de rede no Supabase vira erro (dá para tentar de novo), nunca "link inválido" nem "sem sessão".
 */
export async function completePasswordReset(auth: ResetAuth, link: { accessToken: string; refreshToken: string }, password: string, state: ResetProgress): Promise<ResetOutcome> {
  let accessToken: string | undefined;
  if (!state.saved) {
    const { data, error } = state.opened ? await auth.getSession() : await auth.setSession({ access_token: link.accessToken, refresh_token: link.refreshToken });
    if (isAuthRetryableFetchError(error)) throw error;
    if (error || !data.session) return "link_invalido";
    state.opened = true;
    const { error: updateError } = await auth.updateUser({ password });
    const alreadySaved = updateError !== null && state.uncertainPassword === password && (updateError as { code?: string }).code === "same_password";
    if (updateError && !alreadySaved) {
      if (linkEnded(updateError)) return "link_invalido";
      if (isAuthRetryableFetchError(updateError)) state.uncertainPassword = password;
      throw updateError;
    }
    state.saved = true;
    accessToken = data.session.access_token;
    markPendingCut(accessToken);
  } else {
    const { data, error } = state.tokenRejected ? await auth.refreshSession() : await auth.getSession();
    accessToken = data.session?.access_token;
    if (!accessToken) {
      // Sem rede para renovar: tentar de novo. Sessão do link encerrada no Supabase: entrar pela tela de login.
      if (isAuthRetryableFetchError(error)) throw error;
      return "senha_salva_sem_sessao";
    }
  }
  try {
    state.destination = await establishSession(accessToken, true, { revokeOtherSessions: true });
  } catch (error) {
    state.tokenRejected = error instanceof SessionError && error.status === 401;
    throw error;
  }
  return "entrou";
}
