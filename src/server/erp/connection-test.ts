import "server-only";
/**
 * "Testar conexão" de Administração › Integrações: prova, sem gravar nada, que as três credenciais do ERP (licenças,
 * provisionamento e Torre) são aceitas pelo ERP configurado. Chama `GET /api/interos/v1/status` com cada uma — a rota
 * só identifica a credencial (id, família, escopos, alcance) e não lê nem altera empresa.
 *
 * Por que existe: os blocos "Leitura e envio" da tela só dizem que a variável está preenchida. Sem este teste, um token
 * errado de provisionamento ou da Torre só apareceria como 401 no primeiro cliente real.
 * O que NÃO prova: o segredo de assinatura das licenças (só a primeira gravação prova) e o segredo dos eventos (só o
 * primeiro evento recebido prova). A tela diz isso junto do resultado.
 */
import type { ErpEnvironment } from "@/domain/erp/types";
import { baseUrlFor, getErpConfig, type ErpApi } from "./config";
import { ErpError } from "./errors";
import { erpRequest } from "./http";

const STATUS_PATH = "/api/interos/v1/status";
const APIS: readonly ErpApi[] = ["licencas", "provisionamento", "torre"];

interface StatusBody {
  situacao?: string;
  cliente?: { id?: unknown; familia?: unknown; escopos?: unknown; empresas?: unknown; assinaturaExigida?: unknown };
}

export interface ErpConnectionCheck {
  api: ErpApi;
  ok: boolean;
  /** Host chamado (uma família pode ter origem própria). */
  host: string | null;
  /** Identificador público da credencial reconhecida pelo ERP (a parte antes do ponto; não é segredo). */
  credentialId: string | null;
  scopes: string[];
  /** null = sem lista: alcança as empresas vinculadas ao INTEROS; número = lista fechada com N empresas. */
  companies: number | null;
  /** O ERP exige assinatura nas gravações desta credencial (esperado só em licenças). */
  signatureRequired: boolean | null;
  /** Explicação em português quando não passou. */
  message: string | null;
}

export interface ErpConnectionTest {
  environment: ErpEnvironment | null;
  checks: ErpConnectionCheck[];
  /** As três credenciais foram aceitas e cada uma é da família certa. */
  ok: boolean;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

function failureText(error: unknown): string {
  if (!(error instanceof ErpError)) return "Falha inesperada ao testar.";
  // status 0 = nem saiu para a rede (falta a variável aqui); com status, quem respondeu foi o ERP.
  if (error.status === 0 && error.kind === "not_configured") return "Credencial não configurada no INTEROS.";
  if (error.status === 401 || error.status === 403) return "O ERP recusou a credencial (confira se o token é o deste ambiente).";
  if (error.status === 503 || error.kind === "not_configured") return "O ERP respondeu que a integração com o INTEROS não está configurada do lado dele.";
  if (error.code === "timeout") return "O ERP não respondeu no tempo limite.";
  if (error.code === "network") return "Não foi possível falar com o ERP (endereço ou rede).";
  return `O ERP respondeu ${error.status || "com erro"}${error.code ? ` (${error.code})` : ""}.`;
}

async function checkOne(api: ErpApi): Promise<ErpConnectionCheck> {
  const config = getErpConfig();
  const base: ErpConnectionCheck = { api, ok: false, host: config ? hostOf(baseUrlFor(config, api)) : null, credentialId: null, scopes: [], companies: null, signatureRequired: null, message: null };
  try {
    const res = await erpRequest<StatusBody | null>({ api, method: "GET", path: STATUS_PATH, retries: 0, timeoutMs: 8000 });
    const client = res.data?.cliente ?? {};
    const family = typeof client.familia === "string" ? client.familia : null;
    const check: ErpConnectionCheck = {
      ...base,
      credentialId: typeof client.id === "string" ? client.id.slice(0, 80) : null,
      scopes: Array.isArray(client.escopos) ? client.escopos.filter((s): s is string => typeof s === "string").slice(0, 20) : [],
      companies: Array.isArray(client.empresas) ? client.empresas.length : null,
      signatureRequired: typeof client.assinaturaExigida === "boolean" ? client.assinaturaExigida : null,
    };
    // Credencial válida mas de outra função (ex.: o token da Torre colado na variável do provisionamento).
    if (family !== api) return { ...check, message: `O ERP aceitou a credencial, mas ela é de outra função (${family ?? "não informada"}): confira a variável.` };
    if (api === "licencas" && check.signatureRequired === false) return { ...check, message: "O ERP aceitou a credencial, mas ela está sem assinatura configurada: gravar licença vai falhar." };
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
