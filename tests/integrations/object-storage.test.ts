/** Armazenamento de arquivos no protocolo S3 (src/server/files/object-storage.ts): assinatura, novas tentativas e listagem. */
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ObjectStorageError, canonicalQuery, checkObjectStorage, createObjectStorage, objectStorageConfig, signRequest } from "@/server/files/object-storage";

/** Credenciais públicas de exemplo da documentação da AWS (não são de ninguém). */
const EXAMPLE = { region: "us-east-1", accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" };
const EMPTY = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const signatureOf = (authorization: string) => authorization.split("Signature=")[1];

describe("assinatura SigV4", () => {
  const headers = { host: "examplebucket.s3.amazonaws.com", "x-amz-content-sha256": EMPTY, "x-amz-date": "20130524T000000Z" };
  it("bate com os exemplos publicados pela AWS", () => {
    const get = signRequest({ method: "GET", path: "/test.txt", headers: { ...headers, range: "bytes=0-9" }, payloadHash: EMPTY, timestamp: "20130524T000000Z" }, EXAMPLE);
    expect(get).toContain("SignedHeaders=host;range;x-amz-content-sha256;x-amz-date");
    expect(signatureOf(get)).toBe("f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41");
    const list = signRequest({ method: "GET", path: "/", query: { prefix: "J", "max-keys": "2" }, headers, payloadHash: EMPTY, timestamp: "20130524T000000Z" }, EXAMPLE);
    expect(signatureOf(list)).toBe("34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7");
  });
  it("ordena e codifica a consulta", () => {
    expect(canonicalQuery({ prefix: "a b/ç(1)", "list-type": "2" })).toBe("list-type=2&prefix=a%20b%2F%C3%A7%281%29");
    expect(canonicalQuery()).toBe("");
  });
});

describe("configuração", () => {
  const env = { FILES_S3_ENDPOINT: "https://x", FILES_S3_REGION: "sa-east-1", FILES_S3_BUCKET: "arquivos", FILES_S3_ACCESS_KEY_ID: "id", FILES_S3_SECRET_ACCESS_KEY: " chave " };
  it("só liga com as cinco variáveis", () => {
    expect(objectStorageConfig(env)).toEqual({ endpoint: "https://x", region: "sa-east-1", bucket: "arquivos", accessKeyId: "id", secretAccessKey: "chave" });
    for (const name of Object.keys(env)) expect(objectStorageConfig({ ...env, [name]: " " })).toBeNull();
  });
});

describe("gravar, ler, apagar e listar", () => {
  const objects = new Map<string, Buffer>();
  /** Respostas forçadas para as próximas chamadas (testa as novas tentativas). */
  let forced: number[] = [];
  let calls: string[] = [];
  /** Bucket público: abre sem credencial. */
  let open = false;
  let server: Server;
  let base = "";

  const bodyOf = async (req: IncomingMessage) => {
    const parts: Buffer[] = [];
    for await (const chunk of req) parts.push(chunk as Buffer);
    return Buffer.concat(parts);
  };

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://x");
      const body = await bodyOf(req);
      calls.push(`${req.method} ${url.pathname}`);
      const status = forced.shift();
      if (status) return void res.writeHead(status, { "content-type": "application/xml" }).end("<Error><Code>Forcado</Code></Error>");
      // Assinatura refeita com o que chegou: caminho, consulta e corpo têm de ser os assinados.
      const [hash, date] = [String(req.headers["x-amz-content-sha256"]), String(req.headers["x-amz-date"])];
      const expected = signRequest(
        { method: req.method ?? "", path: url.pathname, query: Object.fromEntries(url.searchParams), headers: { host: String(req.headers.host), "x-amz-content-sha256": hash, "x-amz-date": date }, payloadHash: hash, timestamp: date },
        EXAMPLE,
      );
      if (open && !req.headers.authorization) return void res.writeHead(200).end(objects.get(decodeURIComponent(url.pathname.replace("/s3/arquivos/", ""))));
      if (!url.pathname.startsWith("/s3/arquivos")) return void res.writeHead(404).end("<Error><Code>NoSuchBucket</Code></Error>");
      if (req.headers.authorization !== expected) return void res.writeHead(403).end("<Error><Code>SignatureDoesNotMatch</Code></Error>");
      const key = decodeURIComponent(url.pathname.replace(/^\/s3\/arquivos\/?/, ""));
      if (req.method === "PUT") {
        objects.set(key, body);
        return void res.writeHead(200).end();
      }
      if (req.method === "DELETE") return void res.writeHead(objects.delete(key) ? 204 : 404).end();
      if (key) {
        const found = objects.get(key);
        return void (found ? res.writeHead(200).end(found) : res.writeHead(404).end("<Error><Code>NoSuchKey</Code></Error>"));
      }
      // Duas chaves por página, para exercitar a continuação.
      const keys = [...objects.keys()].filter((k) => k.startsWith(url.searchParams.get("prefix") ?? "")).sort();
      const from = Number(url.searchParams.get("continuation-token")?.replace("&", "") ?? 0);
      const page = keys.slice(from, from + 2).map((k) => `<Contents><Key>${k.replace(/&/g, "&amp;")}</Key><Size>1</Size></Contents>`);
      const more = from + 2 < keys.length;
      res.writeHead(200).end(`<ListBucketResult><Name>arquivos</Name><IsTruncated>${more}</IsTruncated>${page.join("")}${more ? `<NextContinuationToken>&amp;${from + 2}</NextContinuationToken>` : ""}</ListBucketResult>`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/s3/`;
  });
  afterAll(() => new Promise((resolve) => server.close(resolve)));
  afterEach(() => {
    vi.restoreAllMocks();
    forced = [];
    calls = [];
    open = false;
    objects.clear();
  });
  const storage = () => createObjectStorage({ ...EXAMPLE, endpoint: base, bucket: "arquivos" }, { retryWaitMs: 1 });

  it("grava e lê os mesmos bytes; o que não existe é null; apagar de novo não é erro", async () => {
    const bytes = new Uint8Array([0, 1, 2, 253, 254, 255]);
    await storage().put("org/esc a(1)/f&b/0-x", bytes);
    expect(await storage().get("org/esc a(1)/f&b/0-x")).toEqual(bytes);
    expect(await storage().get("org/nada")).toBeNull();
    await storage().remove("org/esc a(1)/f&b/0-x");
    await storage().remove("org/esc a(1)/f&b/0-x");
    expect(objects.size).toBe(0);
  });
  it("lista todas as páginas do prefixo", async () => {
    for (const k of ["a/1", "a/2", "a/3&4", "a/5", "a/6", "b/1"]) await storage().put(k, new Uint8Array([1]));
    expect(await storage().list("a/")).toEqual(["a/1", "a/2", "a/3&4", "a/5", "a/6"]);
    expect(await storage().list("z/")).toEqual([]);
  });
  it("tenta de novo quando o servidor falha, até três vezes", async () => {
    forced = [503, 429];
    await storage().put("a/1", new Uint8Array([1]));
    expect(calls).toHaveLength(3);
    expect(objects.has("a/1")).toBe(true);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    forced = [500, 502, 503];
    await expect(storage().get("a/1")).rejects.toThrow("O armazenamento de arquivos não respondeu");
  });
  it("credencial recusada não é repetida, e o motivo fica só no registro do servidor", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    forced = [403];
    const error = await storage()
      .put("a/1", new Uint8Array([1]))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ObjectStorageError);
    expect((error as Error).message).not.toContain("403");
    expect(calls).toHaveLength(1);
    expect(log.mock.calls[0][0]).toContain("403 (Forcado)");
    expect(log.mock.calls[0][0]).not.toContain(EXAMPLE.secretAccessKey);
  });
  it("servidor fora do ar vira erro com mensagem clara", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const off = createObjectStorage({ ...EXAMPLE, endpoint: "http://127.0.0.1:1", bucket: "arquivos" }, { retryWaitMs: 1, timeoutMs: 500 });
    await expect(off.get("x")).rejects.toBeInstanceOf(ObjectStorageError);
  });

  describe("testar conexão", () => {
    const check = (config: Partial<Parameters<typeof checkObjectStorage>[0]> = {}) => checkObjectStorage({ ...EXAMPLE, endpoint: base, bucket: "arquivos", ...config }, { retryWaitMs: 1, timeoutMs: 1000 });

    it("grava, lê, lista e apaga um arquivo de teste, e não deixa nada para trás", async () => {
      expect(await check()).toEqual({ ok: true, message: expect.stringContaining("O bucket é privado") });
      expect(calls.map((c) => c.split(" ")[0])).toEqual(["PUT", "GET", "GET", "GET", "DELETE"]);
      expect(objects.size).toBe(0);
    });
    it("bucket público não passa, e o arquivo de teste sai mesmo assim", async () => {
      open = true;
      expect(await check()).toEqual({ ok: false, message: expect.stringContaining("bucket está público") });
      expect(objects.size).toBe(0);
    });
    it("diz qual variável conferir, sem mostrar o valor", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const secretAccessKey = "chave-errada";
      const wrongKey = await check({ secretAccessKey });
      expect(wrongKey).toEqual({ ok: false, message: expect.stringContaining("FILES_S3_SECRET_ACCESS_KEY") });
      expect(wrongKey.message).not.toContain(secretAccessKey);
      expect(await check({ bucket: "outro" })).toEqual({ ok: false, message: expect.stringContaining("FILES_S3_BUCKET") });
      expect(await check({ endpoint: "http://127.0.0.1:1" })).toEqual({ ok: false, message: expect.stringContaining("FILES_S3_ENDPOINT") });
      expect(await check({ endpoint: "sem endereço" })).toEqual({ ok: false, message: expect.stringContaining("não é válido") });
      forced = [402];
      expect((await check()).message).toContain("limite de uso da conta");
      forced = [400];
      expect((await check()).message).toContain("400 (Forcado)");
    });
  });
});
