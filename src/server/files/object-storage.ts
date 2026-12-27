import "server-only";
/**
 * Armazenamento de arquivos por objetos, no protocolo S3 (docs/portal-contador/05-modulos-de-trabalho.md, seção 8.4).
 * Serve Supabase Storage, Cloudflare R2, AWS S3 e compatíveis: só mudam as variáveis FILES_S3_*.
 *
 * Só o que o DriveInter usa (gravar, ler, apagar e listar), assinado com SigV4 pelo `node:crypto`, sem SDK. O endereço é
 * sempre "endpoint/bucket/chave". As credenciais nunca saem deste módulo e o navegador nunca fala com o armazenamento.
 */
import { createHash, createHmac, randomUUID } from "node:crypto";
import { BusinessError } from "@/server/auth/error-classes";

export interface ObjectStorageConfig {
  /** Ex.: https://<projeto>.storage.supabase.co/storage/v1/s3 */
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface ObjectStorage {
  put(key: string, body: Uint8Array): Promise<void>;
  /** null = não existe. */
  get(key: string): Promise<Uint8Array | null>;
  /** Apagar o que não existe não é erro. */
  remove(key: string): Promise<void>;
  list(prefix: string): Promise<string[]>;
}

/** O armazenamento recusou ou não respondeu. O detalhe vai para o registro; a pessoa vê só que não deu certo. */
export class ObjectStorageError extends BusinessError {
  /** `status` 0 = não houve resposta. */
  constructor(
    readonly detail: string,
    readonly status = 0,
    readonly code = "",
  ) {
    super("O armazenamento de arquivos não respondeu. Tente de novo em instantes.");
    this.name = "ObjectStorageError";
  }
}

const TIMEOUT_MS = 20_000;
const ATTEMPTS = 3;
const RETRY_WAIT_MS = 300;

const sha256Hex = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, data: string) => createHmac("sha256", key).update(data).digest();

/** Codificação da assinatura (RFC 3986): só letras, números e -._~ ficam como estão. */
const encode = (v: string) => encodeURIComponent(v).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const encodePath = (v: string) => v.split("/").map(encode).join("/");

export interface SignInput {
  method: string;
  /** Caminho já codificado. */
  path: string;
  query?: Record<string, string>;
  /** Cabeçalhos assinados, com nomes em minúsculas (inclui host). */
  headers: Record<string, string>;
  payloadHash: string;
  /** aaaammddThhmmssZ */
  timestamp: string;
}

export const canonicalQuery = (query: Record<string, string> = {}): string =>
  Object.entries(query)
    .map(([k, v]) => `${encode(k)}=${encode(v)}`)
    .sort()
    .join("&");

/** Cabeçalho Authorization da AWS Signature Version 4 para o serviço s3. */
export function signRequest(input: SignInput, config: Pick<ObjectStorageConfig, "region" | "accessKeyId" | "secretAccessKey">): string {
  const names = Object.keys(input.headers).sort();
  const signedHeaders = names.join(";");
  const canonical = [input.method, input.path, canonicalQuery(input.query), ...names.map((n) => `${n}:${input.headers[n].trim()}`), "", signedHeaders, input.payloadHash].join("\n");
  const day = input.timestamp.slice(0, 8);
  const scope = `${day}/${config.region}/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", input.timestamp, scope, sha256Hex(canonical)].join("\n");
  const key = [config.region, "s3", "aws4_request"].reduce((k, part) => hmac(k, part), hmac(`AWS4${config.secretAccessKey}`, day));
  return `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${createHmac("sha256", key).update(toSign).digest("hex")}`;
}

const unescapeXml = (v: string) => v.replace(/&(lt|gt|quot|apos|amp);/g, (_, name: string) => ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" })[name] ?? "");
const tags = (xml: string, tag: string) => [...xml.matchAll(new RegExp(`<${tag}>([^<]*)</${tag}>`, "g"))].map((m) => unescapeXml(m[1]));

export function createObjectStorage(config: ObjectStorageConfig, options: { timeoutMs?: number; retryWaitMs?: number } = {}): ObjectStorage {
  const endpoint = new URL(config.endpoint);
  const root = `${endpoint.pathname.replace(/\/+$/, "")}/${encode(config.bucket)}`;
  const retryWaitMs = options.retryWaitMs ?? RETRY_WAIT_MS;

  async function attempt(method: string, key: string, query: Record<string, string> | undefined, body: Uint8Array | undefined, payloadHash: string): Promise<{ status: number; body: Uint8Array }> {
    const path = key ? `${root}/${encodePath(key)}` : root;
    const timestamp = new Date().toISOString().replace(/[-:]|\.\d{3}/g, "");
    const headers: Record<string, string> = { host: endpoint.host, "x-amz-content-sha256": payloadHash, "x-amz-date": timestamp };
    const authorization = signRequest({ method, path, query, headers, payloadHash, timestamp }, config);
    const search = canonicalQuery(query);
    const response = await fetch(`${endpoint.origin}${path}${search ? `?${search}` : ""}`, {
      method,
      headers: { "x-amz-content-sha256": payloadHash, "x-amz-date": timestamp, authorization, ...(body ? { "content-type": "application/octet-stream" } : {}) },
      body: body as BodyInit | undefined,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
    });
    return { status: response.status, body: new Uint8Array(await response.arrayBuffer()) };
  }

  /** Repete quando a rede cai, o tempo acaba ou o servidor pede (429 e 5xx): gravar, ler e apagar são repetíveis. */
  async function call(method: string, key: string, accepted: readonly number[], query?: Record<string, string>, body?: Uint8Array): Promise<{ status: number; body: Uint8Array }> {
    const payloadHash = sha256Hex(body ?? "");
    let failure = new ObjectStorageError("");
    for (let n = 1; n <= ATTEMPTS; n++) {
      if (n > 1) await new Promise((resolve) => setTimeout(resolve, retryWaitMs * 3 ** (n - 2)));
      try {
        const result = await attempt(method, key, query, body, payloadHash);
        if (accepted.includes(result.status)) return result;
        const code = tags(new TextDecoder().decode(result.body.subarray(0, 2000)), "Code")[0];
        failure = new ObjectStorageError(`${method} respondeu ${result.status}${code ? ` (${code})` : ""}`, result.status, code);
        if (result.status !== 429 && result.status < 500) break;
      } catch (error) {
        failure = new ObjectStorageError(`${method}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    console.error(`[arquivos] armazenamento: ${failure.detail}`);
    throw failure;
  }

  return {
    async put(key, body) {
      await call("PUT", key, [200, 201, 204], undefined, body);
    },
    async get(key) {
      const { status, body } = await call("GET", key, [200, 404]);
      return status === 404 ? null : body;
    },
    async remove(key) {
      await call("DELETE", key, [200, 202, 204, 404]);
    },
    async list(prefix) {
      const keys: string[] = [];
      let token: string | undefined;
      do {
        const { body } = await call("GET", "", [200], { "list-type": "2", prefix, ...(token ? { "continuation-token": token } : {}) });
        const xml = new TextDecoder().decode(body);
        keys.push(...tags(xml, "Key"));
        token = tags(xml, "IsTruncated")[0] === "true" ? tags(xml, "NextContinuationToken")[0] : undefined;
      } while (token);
      return keys;
    },
  };
}

/** Configuração do ambiente; null = armazenamento não ligado (ver .env.example e Administração › Integrações). */
export function objectStorageConfig(env: Record<string, string | undefined> = process.env): ObjectStorageConfig | null {
  const read = (name: string) => env[name]?.trim() ?? "";
  const config = { endpoint: read("FILES_S3_ENDPOINT"), region: read("FILES_S3_REGION"), bucket: read("FILES_S3_BUCKET"), accessKeyId: read("FILES_S3_ACCESS_KEY_ID"), secretAccessKey: read("FILES_S3_SECRET_ACCESS_KEY") };
  return Object.values(config).every(Boolean) ? config : null;
}

/** Endereços em que um objeto abriria sem credencial se o bucket fosse público (o Supabase tem um endereço só para isso). */
function publicUrlsOf(config: ObjectStorageConfig, key: string): string[] {
  const endpoint = new URL(config.endpoint);
  const path = `${encode(config.bucket)}/${encodePath(key)}`;
  const project = /^([a-z0-9]+)(\.storage)?\.supabase\.co$/.exec(endpoint.hostname)?.[1];
  return [`${endpoint.origin}${endpoint.pathname.replace(/\/+$/, "")}/${path}`, ...(project ? [`https://${project}.supabase.co/storage/v1/object/public/${path}`] : [])];
}

function explain(error: unknown): string {
  if (!(error instanceof ObjectStorageError)) return "O endereço em FILES_S3_ENDPOINT não é válido.";
  if (error.code === "NoSuchBucket" || error.status === 404) return "O bucket não foi encontrado. Confira FILES_S3_BUCKET e FILES_S3_ENDPOINT.";
  if (error.status === 401 || error.status === 403) return "As chaves foram recusadas. Confira FILES_S3_ACCESS_KEY_ID, FILES_S3_SECRET_ACCESS_KEY e FILES_S3_REGION.";
  if (error.status === 402) return "O provedor bloqueou o armazenamento por limite de uso da conta. No Supabase, confira o consumo e o limite de gastos (Spend Cap).";
  if (!error.status) return "O endereço não respondeu. Confira FILES_S3_ENDPOINT.";
  return `O armazenamento recusou o teste: ${error.detail}.`;
}

export interface StorageCheck {
  ok: boolean;
  message: string;
}

/**
 * Teste de Administração › Integrações: grava, lê, lista e apaga um arquivo de teste, e confere que ele não abre sem
 * credencial. Bucket público deixaria os documentos dos clientes abertos na internet: conta como falha.
 */
export async function checkObjectStorage(config: ObjectStorageConfig, options: { timeoutMs?: number; retryWaitMs?: number } = {}): Promise<StorageCheck> {
  const key = `teste-de-conexao/${randomUUID()}`;
  try {
    const storage = createObjectStorage(config, options);
    const body = new TextEncoder().encode(key);
    await storage.put(key, body);
    try {
      const read = await storage.get(key);
      if (!read || !Buffer.from(read).equals(Buffer.from(body))) return { ok: false, message: "O arquivo de teste foi gravado, mas voltou diferente." };
      if (!(await storage.list("teste-de-conexao/")).includes(key)) return { ok: false, message: "O arquivo de teste foi gravado, mas não aparece na lista do bucket." };
      const open = await Promise.all(publicUrlsOf(config, key).map((url) => fetch(url, { cache: "no-store", signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS) }).then((r) => r.ok, () => false)));
      if (open.includes(true)) return { ok: false, message: "O bucket está público: qualquer pessoa com o endereço abre os arquivos. Torne-o privado antes de usar." };
    } finally {
      await storage.remove(key);
    }
    return { ok: true, message: "Gravou, leu e apagou um arquivo de teste. O bucket é privado." };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}
