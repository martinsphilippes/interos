import "server-only";
/**
 * Chamadas à API Cobrança com QR Code do Bradesco (docs/integracao-bradesco.md, parte 2b): JSON por POST com o
 * certificado no TLS (mTLS) e o token da credencial de Cobrança.
 *
 * Cabeçalho Authorization: o manual não diz o formato e a Collection oficial manda o token puro (sem "Bearer"). O
 * INTEROS manda como a Collection e, se o banco recusar o acesso (401 ou 403 sem motivo de negócio), repete com
 * "Bearer <token>" (o padrão OAuth) e fica com o que funcionou; ainda recusado, pede um token novo uma vez. Toda
 * recusa leva o diagnóstico (tentativas, cabeçalhos e começo do corpo da resposta), sem segredo; quando o banco devolve
 * o próprio pedido (eco), o diagnóstico só marca o eco.
 */
import {
  boletoResponseStatus,
  buildBoletoPayload,
  bradescoErrorMessage,
  callDiagnostic,
  COBRANCA_PATHS,
  isEchoOf,
  parseBoletoRegistration,
  type BankCallAttempt,
  type BankCallDiagnostic,
  type BoletoRegistration,
  type BoletoRequest,
} from "@/domain/bradesco-cobranca";
import {
  parsePaidTitlesPage,
  parseTitleConsultation,
  parseTitleWriteOff,
  isEmptyPaidList,
  writeOffConfirmed,
  type PaidTitle,
  type PaidTitlesPage,
  type TitleConsultation,
  type TitleWriteOff,
} from "@/domain/bradesco-titulos";
import type { BankEnvironment } from "@/domain/banking";
import { mtlsOptions, type CertificateMaterial } from "./certificate";
import { BRADESCO_BASE_URL, BradescoError, BradescoUncertainError, explainNetworkError, explainTokenError, mtlsPost, requestSentOf, type MtlsResponse } from "./client";

export interface CobrancaDeps {
  environment: BankEnvironment;
  material: CertificateMaterial;
  /** Token da credencial de Cobrança (com `force`, um novo). */
  getToken: (force: boolean) => Promise<string>;
  /** Só para testes: outro endereço e a AC do servidor de teste. */
  baseUrl?: string;
  ca?: string;
  timeoutMs?: number;
}

export interface CobrancaResponse {
  status: number;
  json: unknown;
  text: string;
  /** Tentativas feitas e o resumo da resposta (para o suporte, sem segredo). */
  diagnostic: BankCallDiagnostic;
}

/** Formato do Authorization que o banco aceitou por último (vale para a instância). */
let authScheme: "bearer" | "raw" = "raw";

/** Só para testes: volta ao formato padrão. */
export function resetAuthSchemeForTests(): void {
  authScheme = "raw";
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** 401/403 com a lista de erros da cobrança (ex.: negociação não autorizada): não é formato nem validade do token. */
function isBusinessRefusal(body: string): boolean {
  const json = parseJson(body);
  return Boolean(json && typeof json === "object" && Array.isArray((json as { listaErros?: unknown }).listaErros));
}

/** Recusa de acesso que vale tentar de novo (outro formato do token, token novo): 401 ou 403 sem motivo de negócio. */
function isAccessRefusal(r: MtlsResponse): boolean {
  return (r.status === 401 || r.status === 403) && !/SSL with client authentication/i.test(r.body) && !isBusinessRefusal(r.body);
}

/** 403 do portão de acesso do banco (antes da cobrança), explicado para quem opera. */
function explainForbidden(response: MtlsResponse, echo: boolean): string {
  const challenge = String(response.headers["www-authenticate"] ?? "");
  if (/insufficient_scope/i.test(challenge)) {
    return "O Bradesco recusou o acesso (403): o token da credencial de Cobrança não tem permissão (escopo) para esta API. No portal Bradesco Developers, confira se a aplicação dessa credencial tem a API «Cobrança com QR Code» liberada neste ambiente.";
  }
  // Sem o desafio de escopo o banco não diz o motivo: a mensagem não afirma a causa, só o que conferir.
  // O eco foi confirmado no sandbox em 07/12/2026: aplicação do portal sem o produto «Cobrança com QR Code», só com a
  // «Cobrança» comum (docs/integracao-bradesco.md, seção 9). A correção é no portal, sem credencial nova.
  if (echo) {
    return "O Bradesco devolveu o próprio pedido (403), sem registrar o boleto e sem mensagem de erro (o token da credencial de Cobrança foi emitido normalmente). Essa resposta aparece quando a aplicação desse Client ID no portal Bradesco Developers não tem o produto «Cobrança com QR Code» (só a «Cobrança» comum). No portal: assine «Cobrança com QR Code» no plano deste ambiente (Sandbox ou Produção), registre nele a aplicação dessa credencial e use a credencial que já existe (uma credencial nova muda o Client ID e o Secret da Vercel). O detalhe técnico mostra o que o banco respondeu.";
  }
  return "O Bradesco recusou o acesso (403) antes de processar o boleto, sem informar o motivo (o token da credencial de Cobrança foi emitido normalmente). Confira no portal Bradesco Developers se a aplicação desse Client ID tem a API «Cobrança com QR Code» liberada neste ambiente. O detalhe técnico mostra o que o banco respondeu.";
}

/**
 * POST JSON numa operação da API de Cobrança, com o corpo já em texto (`payload`): o exemplo do sandbox vai exatamente
 * como na Collection. Recusa de acesso (401/403 sem motivo de negócio): tenta o outro formato do Authorization e, ainda
 * recusado, um token novo, uma vez. Lança BradescoError (com o diagnóstico) em falha de rede, de certificado, de token
 * ou de acesso; as demais respostas voltam para quem chamou.
 */
export async function cobrancaRequest(deps: CobrancaDeps, path: string, payload: string): Promise<CobrancaResponse> {
  const url = new URL(path, deps.baseUrl ?? BRADESCO_BASE_URL[deps.environment]);
  const tls = { ...mtlsOptions(deps.material), ...(deps.ca ? { ca: deps.ca } : {}) };
  const attempts: BankCallAttempt[] = [];
  const send = async (token: string, scheme: "bearer" | "raw", freshToken: boolean) => {
    let r: MtlsResponse;
    try {
      r = await mtlsPost(url, payload, { "Content-Type": "application/json", Accept: "application/json", Authorization: scheme === "bearer" ? `Bearer ${token}` : token }, tls, deps.timeoutMs ?? 20_000);
    } catch (error) {
      throw explainNetworkError(error, requestSentOf(error));
    }
    attempts.push({ scheme, freshToken, status: r.status });
    return r;
  };
  let token = await deps.getToken(false);
  let response = await send(token, authScheme, false);
  if (isAccessRefusal(response)) {
    const other = authScheme === "bearer" ? "raw" : "bearer";
    const retry = await send(token, other, false);
    if (!isAccessRefusal(retry)) {
      authScheme = other;
      response = retry;
    } else {
      token = await deps.getToken(true);
      response = await send(token, authScheme, true);
    }
  }
  const diagnostic = callDiagnostic(url.pathname, response.status, response.headers, response.body, attempts, payload);
  if (response.status === 401) {
    if (isBusinessRefusal(response.body)) throw new BradescoError(bradescoErrorMessage(parseJson(response.body), 401), "resposta", 401, diagnostic);
    const explained = explainTokenError(401, response.body);
    throw new BradescoError(explained.message, explained.code, 401, diagnostic);
  }
  if (response.status === 403 && !isBusinessRefusal(response.body)) throw new BradescoError(explainForbidden(response, isEchoOf(response.body, payload)), "acesso", 403, diagnostic);
  return { status: response.status, json: parseJson(response.body), text: response.body, diagnostic };
}

/** Registra o boleto com QR Code montado pelo INTEROS (layout do manual). */
export async function registerBoleto(deps: CobrancaDeps, request: BoletoRequest): Promise<BoletoRegistration> {
  return registerBoletoPayload(deps, JSON.stringify(buildBoletoPayload(request)));
}

/**
 * Registra o boleto com o corpo já em texto (o exemplo do sandbox vai assim). Lança BradescoError com a mensagem do
 * banco (e o diagnóstico) quando ele recusa (4xx, acesso, certificado, token) ou quando nada chegou a ser enviado; e
 * BradescoUncertainError quando o pedido pode ter sido processado sem o INTEROS saber (a conexão caiu depois do envio,
 * erro 5xx, ou resposta de sucesso sem o boleto) — aí não se repete sem conferir no banco.
 */
export async function registerBoletoPayload(deps: CobrancaDeps, payload: string): Promise<BoletoRegistration> {
  let response: CobrancaResponse;
  try {
    response = await cobrancaRequest(deps, COBRANCA_PATHS.registrar, payload);
  } catch (error) {
    if (error instanceof BradescoError && error.code === "rede" && error.requestSent) throw new BradescoUncertainError("A conexão com o Bradesco caiu depois do envio do pedido, sem resposta.", "rede");
    throw error;
  }
  if (response.status >= 500) throw new BradescoUncertainError(`O Bradesco respondeu com erro (${response.status}) ao pedido de registro.`, "resposta", response.status, response.diagnostic);
  if (response.status < 200 || response.status >= 300) throw new BradescoError(bradescoErrorMessage(response.json, response.status), "resposta", response.status, response.diagnostic);
  try {
    return parseBoletoRegistration(response.json);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Resposta do registro sem os dados do boleto";
    // Recusa declarada no corpo (statusHttp 4xx) não registrou; o resto (sucesso sem o boleto, 5xx no corpo) fica em dúvida.
    const declared = boletoResponseStatus(response.json);
    if (declared >= 400 && declared < 500) throw new BradescoError(message, "resposta", declared, response.diagnostic);
    throw new BradescoUncertainError(message, "resposta", response.status, response.diagnostic);
  }
}

const reasonOf = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

/**
 * Consulta um título pelo nosso número (situação, pagamento e os dados da 2ª via). Só leitura: repetir não tem risco.
 * Lança BradescoError com a mensagem do banco na recusa (ex.: título inexistente para o contrato) e em falha de rede.
 */
export async function consultTitle(deps: CobrancaDeps, payload: string, nossoNumero: string): Promise<TitleConsultation> {
  const response = await cobrancaRequest(deps, COBRANCA_PATHS.consultar, payload);
  if (response.status < 200 || response.status >= 300) throw new BradescoError(bradescoErrorMessage(response.json, response.status), "resposta", response.status, response.diagnostic);
  try {
    return parseTitleConsultation(response.json, nossoNumero);
  } catch (error) {
    throw new BradescoError(reasonOf(error, "Resposta da consulta sem a situação do título"), "resposta", response.status, response.diagnostic);
  }
}

/** Uma página da lista de títulos pagos (até 50). Recusa "não há dados para esta pesquisa" = lista vazia (ver isEmptyPaidList). */
export async function listPaidTitlesPage(deps: CobrancaDeps, payload: string): Promise<PaidTitlesPage> {
  const response = await cobrancaRequest(deps, COBRANCA_PATHS.listarPagos, payload);
  if (response.status < 200 || response.status >= 300) {
    if (response.status < 500 && isEmptyPaidList(response.json, response.status)) return { titles: [], page: 0, more: false };
    throw new BradescoError(bradescoErrorMessage(response.json, response.status), "resposta", response.status, response.diagnostic);
  }
  try {
    return parsePaidTitlesPage(response.json);
  } catch (error) {
    throw new BradescoError(reasonOf(error, "Resposta da lista de pagos ilegível"), "resposta", response.status, response.diagnostic);
  }
}

/**
 * Lista inteira de títulos pagos, página a página (`payloadFor(paginaAnterior)`), até `maxPages`. `complete` = false
 * quando parou antes do fim (limite de páginas, ou o banco não avançou a página): o que veio vale, o resto fica para a
 * próxima conferência.
 */
export async function listPaidTitles(deps: CobrancaDeps, payloadFor: (previousPage: number) => string, maxPages = 40): Promise<{ titles: PaidTitle[]; complete: boolean }> {
  const titles: PaidTitle[] = [];
  let previous = 0;
  for (let i = 0; i < maxPages; i++) {
    const page = await listPaidTitlesPage(deps, payloadFor(previous));
    titles.push(...page.titles);
    if (!page.more) return { titles, complete: true };
    if (!(page.page > previous)) return { titles, complete: false };
    previous = page.page;
  }
  return { titles, complete: false };
}

/**
 * Pede a baixa do título (código 57, «conforme seu pedido»): o banco impede o pagamento na hora. Lança BradescoError na
 * recusa (ex.: título já pago ou já baixado) e BradescoUncertainError quando não dá para saber se baixou (a conexão caiu
 * depois do envio, erro 5xx, resposta sem a confirmação) — quem chama confere pela consulta.
 */
export async function writeOffTitle(deps: CobrancaDeps, payload: string): Promise<TitleWriteOff> {
  let response: CobrancaResponse;
  try {
    response = await cobrancaRequest(deps, COBRANCA_PATHS.baixar, payload);
  } catch (error) {
    if (error instanceof BradescoError && error.code === "rede" && error.requestSent) throw new BradescoUncertainError("A conexão com o Bradesco caiu depois do envio do pedido de baixa, sem resposta.", "rede");
    throw error;
  }
  if (response.status >= 500) throw new BradescoUncertainError(`O Bradesco respondeu com erro (${response.status}) ao pedido de baixa.`, "resposta", response.status, response.diagnostic);
  if (response.status < 200 || response.status >= 300) throw new BradescoError(bradescoErrorMessage(response.json, response.status), "resposta", response.status, response.diagnostic);
  let writeOff: TitleWriteOff;
  try {
    writeOff = parseTitleWriteOff(response.json);
  } catch (error) {
    // Recusa declarada no corpo (4xx): não baixou. 5xx no corpo: não dá para saber.
    const declared = boletoResponseStatus(response.json);
    if (declared >= 400 && declared < 500) throw new BradescoError(reasonOf(error, "O Bradesco recusou a baixa"), "resposta", declared, response.diagnostic);
    throw new BradescoUncertainError(reasonOf(error, "Resposta da baixa ilegível"), "resposta", response.status, response.diagnostic);
  }
  if (!writeOffConfirmed(writeOff)) throw new BradescoUncertainError("O Bradesco respondeu ao pedido de baixa sem confirmá-la.", "resposta", response.status, response.diagnostic);
  return writeOff;
}
