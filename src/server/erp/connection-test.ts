import "server-only";
/**
 * "Testar conexão" de Administração › Integrações: prova que as três credenciais do ERP (licenças, provisionamento e
 * Torre) são aceitas pelo ERP configurado e servem para o que o INTEROS faz. Chama `GET /api/interos/v1/status` com
 * cada uma — a rota só identifica a credencial (id, família, escopos, alcance); não lê nem altera empresa (o ERP só
 * conta a consulta na trilha dele).
 *
 * Por que existe: os blocos "Leitura e envio" da tela só dizem que a variável está preenchida. Sem este teste, um token
 * errado, de outra função ou sem a permissão necessária só apareceria como recusa no primeiro cliente real.
 * O que NÃO prova: o segredo de assinatura das licenças (só a primeira gravação prova) e o segredo dos eventos (só o
 * primeiro evento recebido prova). A tela diz isso junto do resultado.
 */
import type { ErpEnvironment } from "@/domain/erp/types";
import { baseUrlFor, getErpConfig, type ErpApi, type ErpConfig } from "./config";
import { ErpError } from "./errors";
import { erpRequest } from "./http";

const STATUS_PATH = "/api/interos/v1/status";
const APIS: readonly ErpApi[] = ["licencas", "provisionamento", "torre"];

/**
 * Permissões (escopos) da credencial que o INTEROS de fato usa em cada função — nada além, para uma credencial enxuta
 * e correta não ser reprovada. A gravação de licença só é exigida quando o INTEROS tem o segredo de assinatura (sem ele
 * a integração é só de leitura, de propósito).
 */
function requiredScopes(api: ErpApi, config: ErpConfig | null): string[] {
  if (api === "licencas") return ["erp.license.read", "erp.modules.read", "erp.usage.read", ...(config?.licenseSigningSecret ? ["erp.license.write"] : [])];
  if (api === "provisionamento") return ["provisionamento:leitura", "provisionamento:escrita"];
  return ["torre:resumo"];
}

export interface ErpConnectionCheck {
  api: ErpApi;
  ok: boolean;
  /** Host chamado (uma função pode ter endereço próprio). */
  host: string | null;
  /** Identificador público da credencial reconhecida pelo ERP (a parte antes do ponto; não é segredo). */
  credentialId: string | null;
  scopes: string[];
  /** null = sem lista: alcança as empresas vinculadas ao INTEROS; número = lista fechada com N empresas. */
  companies: number | null;
  /** O ERP exige assinatura nas gravações desta credencial. */
  signatureRequired: boolean | null;
  /** Explicação em português quando não passou. */
  message: string | null;
}

export interface ErpConnectionTest {
  environment: ErpEnvironment | null;
  checks: ErpConnectionCheck[];
  /** As três credenciais foram aceitas, são da função certa e têm as permissões que o INTEROS usa. */
  ok: boolean;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

const asRecord = (value: unknown): Record<string, unknown> | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

function failureText(error: unknown): string {
  if (!(error instanceof ErpError)) return "Falha inesperada ao testar.";
  // status 0 = nem saiu para a rede: falta (ou está inválida) a variável aqui no INTEROS; a mensagem já diz qual caso.
  if (error.status === 0 && error.kind === "not_configured") return error.message;
  if (error.status === 401 || error.status === 403) return "O ERP recusou a credencial (confira se o token é o deste ambiente).";
  // só quando o ERP diz, no envelope do contrato, que a integração não está configurada do lado dele
  if (error.kind === "not_configured") return "O ERP respondeu que a integração com o INTEROS não está configurada do lado dele.";
  if (error.code === "timeout") return "O ERP não respondeu no tempo limite.";
  if (error.code === "network") return "Não foi possível falar com o ERP (endereço ou rede).";
  if (error.status === 404) return "O endereço respondeu, mas não tem a rota de status do ERP: confira o endereço configurado.";
  if (error.status >= 500) return `O ERP está indisponível agora (respondeu ${error.status}). Tente de novo em instantes.`;
  return `O ERP respondeu ${error.status}${error.code ? ` (${error.code})` : ""}.`;
}

async function checkOne(api: ErpApi): Promise<ErpConnectionCheck> {
  const config = getErpConfig();
  const base: ErpConnectionCheck = { api, ok: false, host: config ? hostOf(baseUrlFor(config, api)) : null, credentialId: null, scopes: [], companies: null, signatureRequired: null, message: null };
  try {
    const res = await erpRequest<unknown>({ api, method: "GET", path: STATUS_PATH, retries: 0, timeoutMs: 8000 });
    const client = asRecord(asRecord(res.data)?.cliente);
    // 200 que não é a rota de status (corpo vazio, página de outro serviço): nenhum ERP aceitou nada.
    if (!client || typeof client.id !== "string") return { ...base, message: "O endereço respondeu, mas não como a rota de status do ERP: confira o endereço configurado." };
    const family = typeof client.familia === "string" ? client.familia : null;
    const check: ErpConnectionCheck = {
      ...base,
      credentialId: client.id.slice(0, 80),
      scopes: Array.isArray(client.escopos) ? client.escopos.filter((s): s is string => typeof s === "string").slice(0, 20) : [],
      companies: Array.isArray(client.empresas) ? client.empresas.length : null,
      signatureRequired: typeof client.assinaturaExigida === "boolean" ? client.assinaturaExigida : null,
    };
    // Credencial válida mas de outra função (ex.: o token da Torre colado na variável do provisionamento).
    if (family !== api) return { ...check, message: `O ERP aceitou a credencial, mas ela é de outra função (${family ?? "não informada"}): confira a variável.` };
    const missing = requiredScopes(api, config).filter((scope) => !check.scopes.includes(scope));
    if (missing.length) return { ...check, message: `O ERP aceitou a credencial, mas falta nela a permissão ${missing.join(", ")}.` };
    if (api === "licencas" && config?.licenseSigningSecret && check.signatureRequired === false) return { ...check, message: "O ERP aceitou a credencial, mas ela está sem assinatura configurada lá: gravar licença vai falhar." };
    // O INTEROS só assina a gravação de licença. (Na Torre são só leituras: assinatura exigida não atrapalha.)
    if (api === "provisionamento" && check.signatureRequired === true) return { ...check, message: "O ERP exige assinatura nesta credencial, e o INTEROS não assina a criação nem o vínculo de empresas: tire a assinatura dela no ERP." };
    return { ...check, ok: true };
  } catch (error) {
    return { ...base, message: failureText(error) };
  }
}

/** Testa as três credenciais em paralelo. Nunca lança: cada falha vira uma linha com a explicação. */
export async function testErpConnection(): Promise<ErpConnectionTest> {
  const checks = await Promise.all(APIS.map((api) => checkOne(api)));
  return { environment: getErpConfig()?.environment ?? null, checks, ok: checks.every((c) => c.ok) };
}
