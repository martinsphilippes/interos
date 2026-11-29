/**
 * "Testar conexão" (src/server/erp/connection-test.ts): confere as três credenciais no ERP sem alterar empresa — uma
 * chamada GET /api/interos/v1/status por credencial, cada uma com o próprio token; credencial recusada, de outra
 * função, sem a permissão que o INTEROS usa, sem assinatura (licenças), com assinatura onde o INTEROS não assina
 * (provisionamento) ou não configurada vira uma linha com a explicação; nenhum segredo no resultado.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setErpFetch } from "@/server/erp/http";
import { testErpConnection } from "@/server/erp/connection-test";

const ENV = {
  ERP_INTERCERT_URL: "https://erp.example",
  ERP_INTERCERT_AMBIENTE: "producao",
  ERP_INTERCERT_TOKEN_LICENCAS: "interos-lic-prd.SEGREDO-LIC",
  ERP_INTERCERT_SEGREDO_ASSINATURA: "segredo-de-assinatura-com-mais-de-32-caracteres",
  ERP_INTERCERT_CREDENCIAL_PROVISIONAMENTO: "interos-prov-prd.SEGREDO-PROV",
  ERP_INTERCERT_CREDENCIAL_TORRE: "interos-torre-prd.SEGREDO-TORRE",
} as const;
const saved: Record<string, string | undefined> = {};

interface Call {
  url: string;
  method: string;
  token: string;
}

/** ERP simulado: identifica a credencial pelo token, como a rota de status do ERP. */
const SCOPES: Record<string, string[]> = {
  licencas: ["erp.license.read", "erp.license.write", "erp.modules.read", "erp.modules.write", "erp.usage.read"],
  provisionamento: ["provisionamento:leitura", "provisionamento:escrita"],
  torre: ["torre:resumo"],
};

interface FakeClient {
  status?: number;
  /** Corpo cru para respostas fora do contrato (página de erro da hospedagem, outro serviço). */
  raw?: string;
  familia?: string;
  escopos?: string[];
  assinaturaExigida?: boolean;
  empresas?: string[] | null;
}

function fakeErp(clients: Record<string, FakeClient | "network">) {
  const calls: Call[] = [];
  setErpFetch(async (url, init) => {
    const token = String((init.headers as Record<string, string>).authorization ?? "").replace(/^Bearer /, "");
    calls.push({ url, method: String(init.method), token });
    const id = token.split(".")[0];
    const client = clients[id];
    if (client === "network") throw new TypeError("fetch failed");
    if (!client) return new Response(JSON.stringify({ erro: { codigo: "credencial_invalida", mensagem: "Credencial inválida." }, requestId: "r" }), { status: 401, headers: { "content-type": "application/json" } });
    if (client.raw !== undefined) return new Response(client.raw, { status: client.status ?? 200, headers: { "content-type": "text/html" } });
    if (client.status && client.status !== 200) return new Response(JSON.stringify({ erro: { codigo: "servico_nao_configurado", mensagem: "Não configurado." }, requestId: "r" }), { status: client.status, headers: { "content-type": "application/json" } });
    return new Response(JSON.stringify({ situacao: "ok", versao: "v1", cliente: { id, nome: id, familia: client.familia, escopos: client.escopos ?? SCOPES[client.familia ?? ""] ?? [], empresas: client.empresas ?? null, assinaturaExigida: client.assinaturaExigida ?? false }, horarioServidor: "2026-11-29T12:00:00.000Z", requestId: "r" }), { status: 200, headers: { "content-type": "application/json" } });
  });
  return calls;
}

const ALL_OK = { "interos-lic-prd": { familia: "licencas", assinaturaExigida: true }, "interos-prov-prd": { familia: "provisionamento" }, "interos-torre-prd": { familia: "torre" } };

beforeEach(() => {
  for (const [k, v] of Object.entries(ENV)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
});
afterEach(() => {
  setErpFetch(null);
  for (const k of Object.keys(ENV)) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("testar conexão com o ERP", () => {
  it("as três credenciais aceitas: uma leitura por credencial, cada uma com o próprio token, e nenhum segredo no resultado", async () => {
    const calls = fakeErp(ALL_OK);
    const res = await testErpConnection();
    expect(res.ok).toBe(true);
    expect(res.environment).toBe("producao");
    expect(res.checks.map((c) => [c.api, c.ok, c.credentialId, c.companies])).toEqual([
      ["licencas", true, "interos-lic-prd", null],
      ["provisionamento", true, "interos-prov-prd", null],
      ["torre", true, "interos-torre-prd", null],
    ]);
    expect(res.checks[0].signatureRequired).toBe(true);
    expect(calls).toHaveLength(3);
    expect(calls.every((c) => c.method === "GET" && c.url === "https://erp.example/api/interos/v1/status")).toBe(true);
    expect(calls.map((c) => c.token).sort()).toEqual([ENV.ERP_INTERCERT_CREDENCIAL_PROVISIONAMENTO, ENV.ERP_INTERCERT_CREDENCIAL_TORRE, ENV.ERP_INTERCERT_TOKEN_LICENCAS].sort());
    const text = JSON.stringify(res);
    for (const secret of ["SEGREDO-LIC", "SEGREDO-PROV", "SEGREDO-TORRE", ENV.ERP_INTERCERT_SEGREDO_ASSINATURA]) expect(text).not.toContain(secret);
  });

  it("credencial recusada pelo ERP aparece só na linha dela", async () => {
    fakeErp({ ...ALL_OK, "interos-torre-prd": undefined as never });
    const res = await testErpConnection();
    expect(res.ok).toBe(false);
    expect(res.checks.map((c) => c.ok)).toEqual([true, true, false]);
    expect(res.checks[2].message).toMatch(/recusou a credencial/);
  });

  it("token de outra função na variável errada é apontado (o ERP aceita, mas não serve)", async () => {
    process.env.ERP_INTERCERT_CREDENCIAL_PROVISIONAMENTO = ENV.ERP_INTERCERT_CREDENCIAL_TORRE;
    fakeErp(ALL_OK);
    const res = await testErpConnection();
    expect(res.ok).toBe(false);
    expect(res.checks[1]).toMatchObject({ api: "provisionamento", ok: false, credentialId: "interos-torre-prd" });
    expect(res.checks[1].message).toMatch(/outra função \(torre\)/);
  });

  it("licenças sem assinatura configurada no ERP não passa (gravar licença falharia)", async () => {
    fakeErp({ ...ALL_OK, "interos-lic-prd": { familia: "licencas", assinaturaExigida: false } });
    const res = await testErpConnection();
    expect(res.checks[0].ok).toBe(false);
    expect(res.checks[0].message).toMatch(/sem assinatura/);
  });

  it("variável faltando no INTEROS não chama a rede; ERP sem a integração e rede fora têm explicação própria", async () => {
    delete process.env.ERP_INTERCERT_CREDENCIAL_TORRE;
    const calls = fakeErp({ "interos-lic-prd": { status: 503 }, "interos-prov-prd": "network" });
    const res = await testErpConnection();
    expect(res.ok).toBe(false);
    expect(calls).toHaveLength(2);
    expect(res.checks[0].message).toMatch(/não está configurada do lado dele/);
    expect(res.checks[1].message).toMatch(/endereço ou rede/);
    expect(res.checks[2].message).toBe("Credencial desta API do ERP não configurada.");
  });

  it("ERP fora do ar (5xx sem o envelope do contrato) não é confundido com 'integração não configurada'", async () => {
    fakeErp({ ...ALL_OK, "interos-lic-prd": { status: 503, raw: "<html>Service Unavailable</html>" } });
    const res = await testErpConnection();
    expect(res.checks[0].ok).toBe(false);
    expect(res.checks[0].message).toMatch(/indisponível agora \(respondeu 503\)/);
    expect(res.checks[0].message).not.toMatch(/não está configurada/);
    expect(res.checks[0].host).toBe("erp.example");
  });

  it("endereço que responde 200 sem ser a rota de status do ERP: ninguém 'aceitou' nada", async () => {
    fakeErp({ ...ALL_OK, "interos-prov-prd": { raw: "<html>outra coisa</html>" }, "interos-torre-prd": { raw: "" } });
    const res = await testErpConnection();
    expect(res.checks.map((c) => c.ok)).toEqual([true, false, false]);
    for (const c of res.checks.slice(1)) {
      expect(c.message).toMatch(/não como a rota de status do ERP/);
      expect(c.credentialId).toBeNull();
    }
  });

  it("credencial aceita mas sem a permissão que o INTEROS usa não passa, e diz qual falta", async () => {
    fakeErp({
      "interos-lic-prd": { familia: "licencas", assinaturaExigida: true, escopos: ["erp.license.read", "erp.modules.read", "erp.usage.read"] },
      "interos-prov-prd": { familia: "provisionamento", escopos: ["provisionamento:leitura"] },
      "interos-torre-prd": { familia: "torre", escopos: ["torre:resumo"] },
    });
    const res = await testErpConnection();
    expect(res.checks.map((c) => c.ok)).toEqual([false, false, true]);
    expect(res.checks[0].message).toMatch(/falta nela a permissão erp\.license\.write/);
    expect(res.checks[1].message).toMatch(/provisionamento:escrita/);
  });

  it("INTEROS só de leitura (sem o segredo de assinatura) não exige a permissão de gravar licença", async () => {
    delete process.env.ERP_INTERCERT_SEGREDO_ASSINATURA;
    fakeErp({ ...ALL_OK, "interos-lic-prd": { familia: "licencas", assinaturaExigida: false, escopos: ["erp.license.read", "erp.modules.read", "erp.usage.read"] } });
    const res = await testErpConnection();
    expect(res.checks[0].ok).toBe(true);
  });

  it("provisionamento com assinatura exigida não passa (o INTEROS não assina criar nem vincular); na Torre não atrapalha", async () => {
    fakeErp({ ...ALL_OK, "interos-prov-prd": { familia: "provisionamento", assinaturaExigida: true }, "interos-torre-prd": { familia: "torre", assinaturaExigida: true } });
    const res = await testErpConnection();
    expect(res.checks.map((c) => c.ok)).toEqual([true, false, true]);
    expect(res.checks[1].message).toMatch(/não assina a criação nem o vínculo/);
  });

  it("token com caractere invisível (copiar e colar) é apontado como configuração, sem chamar a rede", async () => {
    process.env.ERP_INTERCERT_CREDENCIAL_TORRE = "interos-torre-prd.SEGREDO\u200b-TORRE";
    const calls = fakeErp(ALL_OK);
    const res = await testErpConnection();
    expect(res.checks[2].ok).toBe(false);
    expect(res.checks[2].message).toMatch(/espaço ou caractere invisível/);
    expect(calls).toHaveLength(2);
  });

  it("lista fechada de empresas (homologação) aparece como quantidade; origem própria por função é respeitada", async () => {
    process.env.ERP_INTERCERT_URL_TORRE = "https://torre.example";
    try {
      const calls = fakeErp({ ...ALL_OK, "interos-lic-prd": { familia: "licencas", assinaturaExigida: true, empresas: ["a", "b"] } });
      const res = await testErpConnection();
      expect(res.checks[0].companies).toBe(2);
      expect(res.checks[2].host).toBe("torre.example");
      expect(calls.find((c) => c.token === ENV.ERP_INTERCERT_CREDENCIAL_TORRE)?.url).toBe("https://torre.example/api/interos/v1/status");
    } finally {
      delete process.env.ERP_INTERCERT_URL_TORRE;
    }
  });
});
