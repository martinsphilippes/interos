import "server-only";
/**
 * Chamadas à API Cobrança com QR Code do Bradesco (docs/integracao-bradesco.md, parte 2b): JSON por POST com o
 * certificado no TLS (mTLS) e o token da credencial de Cobrança.
 *
 * Cabeçalho Authorization: o manual não diz o formato e a Collection oficial manda o token puro (sem "Bearer"). O
 * INTEROS manda como a Collection e, se o banco responder 401, repete com "Bearer <token>" (o padrão OAuth) e fica
 * com o que funcionou; ainda com 401, pede um token novo uma vez.
 */
import { buildBoletoPayload, bradescoErrorMessage, COBRANCA_PATHS, parseBoletoRegistration, type BoletoRegistration, type BoletoRequest } from "@/domain/bradesco-cobranca";
import type { BankEnvironment } from "@/domain/banking";
import { mtlsOptions, type CertificateMaterial } from "./certificate";
import { BRADESCO_BASE_URL, BradescoError, explainNetworkError, explainTokenError, mtlsPost } from "./client";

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

/** POST JSON numa operação da API de Cobrança. Lança BradescoError em falha de rede, de certificado ou de token. */
export async function cobrancaRequest(deps: CobrancaDeps, path: string, body: unknown): Promise<CobrancaResponse> {
  const url = new URL(path, deps.baseUrl ?? BRADESCO_BASE_URL[deps.environment]);
  const payload = JSON.stringify(body);
  const tls = { ...mtlsOptions(deps.material), ...(deps.ca ? { ca: deps.ca } : {}) };
  const send = async (token: string, scheme: "bearer" | "raw") => {
    try {
      return await mtlsPost(url, payload, { "Content-Type": "application/json", Accept: "application/json", Authorization: scheme === "bearer" ? `Bearer ${token}` : token }, tls, deps.timeoutMs ?? 20_000);
    } catch (error) {
      throw explainNetworkError(error);
    }
  };
  let token = await deps.getToken(false);
  let response = await send(token, authScheme);
  if (response.status === 401 && !/SSL with client authentication/i.test(response.body) && !isBusinessRefusal(response.body)) {
    const other = authScheme === "bearer" ? "raw" : "bearer";
    const retry = await send(token, other);
    if (retry.status !== 401) {
      authScheme = other;
      response = retry;
    } else {
      token = await deps.getToken(true);
      response = await send(token, authScheme);
    }
  }
  if (response.status === 401) {
    // Recusa de negócio (lista de erros do banco) mostra o motivo dele; o resto é problema de certificado ou token.
    if (isBusinessRefusal(response.body)) throw new BradescoError(bradescoErrorMessage(parseJson(response.body), 401), "resposta", 401);
    throw explainTokenError(401, response.body);
  }
  return { status: response.status, json: parseJson(response.body), text: response.body };
}

/** 401 com a lista de erros da cobrança (ex.: negociação não autorizada): não é formato nem validade do token. */
function isBusinessRefusal(body: string): boolean {
  const json = parseJson(body);
  return Boolean(json && typeof json === "object" && Array.isArray((json as { listaErros?: unknown }).listaErros));
}

/** Registra o boleto com QR Code. Lança BradescoError com a mensagem do banco quando não registra. */
export async function registerBoleto(deps: CobrancaDeps, request: BoletoRequest): Promise<BoletoRegistration> {
  const response = await cobrancaRequest(deps, COBRANCA_PATHS.registrar, buildBoletoPayload(request));
  if (response.status < 200 || response.status >= 300) throw new BradescoError(bradescoErrorMessage(response.json, response.status), "resposta", response.status);
  try {
    return parseBoletoRegistration(response.json);
  } catch (error) {
    throw new BradescoError(error instanceof Error ? error.message : "Resposta do registro sem os dados do boleto", "resposta", response.status);
  }
}
