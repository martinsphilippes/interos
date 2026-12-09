import "server-only";
/**
 * Conexão com o Bradesco (docs/integracao-bradesco.md, parte 2a) conforme o Manual do Desenvolvedor "mTLS" v1.0.0
 * (06/07/2026), enviado pelo titular:
 * - token: POST <host>/auth/server-mtls/v2/token, corpo x-www-form-urlencoded (grant_type=client_credentials,
 *   client_id, client_secret), com o certificado do cliente no TLS (mTLS);
 * - hosts: homologação https://openapisandbox.prebanco.com.br · produção https://openapi.bradesco.com.br;
 * - resposta: { access_token, token_type: "Bearer", expires_in: 3600 }; o token deve ser reaproveitado na hora de
 *   validade (criar tokens demais pode bloquear) — por isso o cache em memória e no cofre;
 * - erros 401 documentados: "SSL with client authentication is required" (certificado diferente do usado na geração
 *   da credencial) e "The given client credentials were not valid" (Client ID/Secret).
 * As chamadas saem do servidor (Vercel); nada aqui loga ou devolve segredo.
 */
import { request as httpsRequest } from "node:https";
import type { BankEnvironment, BankTokenApi } from "@/domain/banking";
import type { BankCallDiagnostic } from "@/domain/bradesco-cobranca";
import { mtlsOptions, type CertificateMaterial } from "./certificate";

export const BRADESCO_BASE_URL: Record<BankEnvironment, string> = {
  homologacao: "https://openapisandbox.prebanco.com.br",
  producao: "https://openapi.bradesco.com.br",
};
export const BRADESCO_TOKEN_PATH = "/auth/server-mtls/v2/token";

/** Credenciais de cada API na Vercel (nomes). */
export const BRADESCO_CREDENTIAL_ENV: Record<BankTokenApi, { clientId: string; clientSecret: string }> = {
  cobranca: { clientId: "BRADESCO_COBRANCA_CLIENT_ID", clientSecret: "BRADESCO_COBRANCA_CLIENT_SECRET" },
  pix: { clientId: "BRADESCO_PIX_CLIENT_ID", clientSecret: "BRADESCO_PIX_CLIENT_SECRET" },
};

/** Falha ao falar com o Bradesco, já com a mensagem para quem opera (sem segredo). */
export class BradescoError extends Error {
  constructor(
    message: string,
    readonly code: "certificado" | "credenciais" | "acesso" | "rede" | "tls_servidor" | "resposta" | "configuracao",
    readonly status?: number,
    /** O que o banco respondeu (sem segredo), quando a chamada chegou a ele. */
    readonly diagnostic?: BankCallDiagnostic,
    /**
     * Falha de rede numa chamada às APIs (não no token): se o pedido pode ter chegado ao banco (a conexão segura chegou
     * a abrir). false = nada foi enviado. Importa nas operações que mudam algo no banco, como o registro do boleto.
     */
    readonly requestSent?: boolean,
  ) {
    super(message);
    this.name = "BradescoError";
  }
}

/**
 * Operação que muda algo no banco (registro do boleto) sem resposta conclusiva: o pedido pode ter sido processado (a
 * conexão caiu depois do envio, o banco respondeu erro 5xx ou respondeu sucesso sem os dados). Quem chama NÃO repete
 * sem conferir no banco: outra tentativa pode registrar em dobro.
 */
export class BradescoUncertainError extends BradescoError {
  constructor(message: string, code: "rede" | "resposta", status?: number, diagnostic?: BankCallDiagnostic) {
    super(message, code, status, diagnostic, true);
    this.name = "BradescoUncertainError";
  }
}

export interface BradescoToken {
  accessToken: string;
  /** Segundos de validade informados pelo banco. */
  expiresIn: number;
}

export interface TokenRequest {
  environment: BankEnvironment;
  material: CertificateMaterial;
  clientId: string;
  clientSecret: string;
  /** Só para testes: outro endereço e a AC do servidor de teste. */
  baseUrl?: string;
  ca?: string;
  timeoutMs?: number;
}

/** Explica a resposta de erro do token com as mensagens documentadas no manual (sem repetir o corpo inteiro). */
export function explainTokenError(status: number, body: string): BradescoError {
  if (/SSL with client authentication is required/i.test(body)) {
    return new BradescoError(
      "O Bradesco não reconheceu o certificado: ele precisa ser o mesmo com que a credencial (Client ID e Secret) foi gerada no portal. Cadastre a parte pública (.pem) deste certificado ou gere a credencial de novo com ele.",
      "certificado",
      status,
    );
  }
  if (/client credentials were not valid|invalid_client/i.test(body)) {
    return new BradescoError("Client ID ou Client Secret não conferem para este ambiente: confira os valores na Vercel (e se são da homologação ou da produção).", "credenciais", status);
  }
  const short = body.replace(/\s+/g, " ").trim().slice(0, 160);
  return new BradescoError(`O Bradesco respondeu ${status}${short ? `: ${short}` : ""}`, "resposta", status);
}

/**
 * Erro de rede/TLS do Node em mensagem para quem opera. `requestSent` (só nas chamadas às APIs): se o pedido pode ter
 * chegado ao banco — vem de `mtlsPost` (`requestSentOf`).
 */
export function explainNetworkError(error: unknown, requestSent?: boolean): BradescoError {
  const code = (error as { code?: string })?.code ?? "";
  if (["UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "SELF_SIGNED_CERT_IN_CHAIN", "CERT_HAS_EXPIRED", "ERR_TLS_CERT_ALTNAME_INVALID"].includes(code)) {
    return new BradescoError(`O certificado do servidor do Bradesco não pôde ser conferido (${code}). Nada foi enviado.`, "tls_servidor", undefined, undefined, requestSent === undefined ? undefined : false);
  }
  if (code === "ETIMEDOUT" || code === "ESOCKETTIMEDOUT" || code === "ECONNRESET" || code === "ECONNREFUSED" || code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return new BradescoError(`Não foi possível falar com o Bradesco (${code}). Tente de novo em alguns minutos.`, "rede", undefined, undefined, requestSent);
  }
  const message = error instanceof Error ? error.message : String(error);
  return new BradescoError(`Falha na conexão com o Bradesco: ${message.slice(0, 160)}`, "rede", undefined, undefined, requestSent);
}

/** Se a falha de `mtlsPost` aconteceu com a conexão segura já aberta (o pedido pode ter saído). Sem a marca: na dúvida, sim. */
export function requestSentOf(error: unknown): boolean {
  return (error as { requestSent?: unknown } | null)?.requestSent !== false;
}

/** Identificação do INTEROS nas chamadas (o Node não manda User-Agent sozinho). */
export const BRADESCO_USER_AGENT = "INTEROS/1.0";

export interface MtlsResponse {
  status: number;
  body: string;
  headers: Record<string, string | string[] | undefined>;
}

/**
 * POST com mTLS; devolve status, corpo (texto) e cabeçalhos. Usado pelo token e pelas APIs (Cobrança).
 * A falha leva a marca `requestSent` (ver `requestSentOf`): antes de a conexão segura abrir, nada do pedido sai daqui.
 * Por isso cada chamada abre a própria conexão (`agent: false`): uma conexão reaproveitada já estaria aberta e não
 * daria para saber.
 */
export function mtlsPost(url: URL, body: string, headers: Record<string, string>, tls: { key: string; cert: string; ca?: string }, timeoutMs: number): Promise<MtlsResponse> {
  return new Promise((resolve, reject) => {
    let sent = false;
    const fail = (error: Error) => reject(Object.assign(error, { requestSent: sent }));
    const req = httpsRequest(
      url,
      {
        method: "POST",
        agent: false,
        headers: { "User-Agent": BRADESCO_USER_AGENT, ...headers, "Content-Length": Buffer.byteLength(body).toString() },
        key: tls.key,
        cert: tls.cert,
        ...(tls.ca ? { ca: tls.ca } : {}),
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          // Resposta de token tem poucos KB; mais que 1 MB é erro do outro lado.
          if (size <= 1_048_576) chunks.push(c);
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8"), headers: res.headers }));
        res.on("error", fail);
      },
    );
    req.on("socket", (socket) => socket.once("secureConnect", () => (sent = true)));
    req.on("timeout", () => req.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })));
    req.on("error", fail);
    req.end(body);
  });
}

/** Pede um token novo ao Bradesco (sem cache). */
export async function requestBradescoToken(input: TokenRequest): Promise<BradescoToken> {
  if (!input.clientId || !input.clientSecret) throw new BradescoError("Faltam o Client ID e o Client Secret na Vercel.", "configuracao");
  const url = new URL(BRADESCO_TOKEN_PATH, input.baseUrl ?? BRADESCO_BASE_URL[input.environment]);
  const form = new URLSearchParams({ grant_type: "client_credentials", client_id: input.clientId, client_secret: input.clientSecret }).toString();
  let response: MtlsResponse;
  try {
    response = await mtlsPost(url, form, { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, { ...mtlsOptions(input.material), ...(input.ca ? { ca: input.ca } : {}) }, input.timeoutMs ?? 15_000);
  } catch (error) {
    throw explainNetworkError(error);
  }
  if (response.status < 200 || response.status >= 300) throw explainTokenError(response.status, response.body);
  let json: { access_token?: unknown; expires_in?: unknown; token_type?: unknown };
  try {
    json = JSON.parse(response.body) as typeof json;
  } catch {
    throw new BradescoError("O Bradesco respondeu o token num formato inesperado.", "resposta", response.status);
  }
  if (typeof json.access_token !== "string" || !json.access_token) throw new BradescoError("O Bradesco não devolveu o token.", "resposta", response.status);
  const expiresIn = Number(json.expires_in);
  return { accessToken: json.access_token, expiresIn: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600 };
}

/** Folga antes do vencimento do token em cache (renova antes de o banco recusar). */
export const TOKEN_REFRESH_MARGIN_MS = 2 * 60_000;

/** O token em cache ainda serve (mesmo certificado e longe do vencimento). */
export function tokenStillValid(cached: { expiresAt: string; fingerprint256: string } | undefined, fingerprint256: string, now: Date): boolean {
  return Boolean(cached && cached.fingerprint256 === fingerprint256 && Date.parse(cached.expiresAt) - TOKEN_REFRESH_MARGIN_MS > now.getTime());
}
