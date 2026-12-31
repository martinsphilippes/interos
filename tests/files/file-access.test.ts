/**
 * Abrir o endereço de um arquivo (boleto, carnê, contrato, nota) sem sessão leva à tela de entrar e volta ao arquivo;
 * os outros erros são página legível. A chamada feita pela tela continua recebendo JSON.
 */
import { describe, expect, it } from "vitest";
import { fileDenied, fileProblem } from "@/server/files/http";

const URL_FILE = "https://interos.test/api/financeiro/contratos/c1/carne?carne=x&download=1";
const opened = (cookie = "") => new Request(URL_FILE, { headers: { accept: "text/html,*/*;q=0.8", ...(cookie ? { cookie } : {}) } });
const called = () => new Request(URL_FILE, { headers: { accept: "*/*" } });
const denied = (status: number, error: string) => Response.json({ ok: false, error }, { status });

describe("arquivo aberto pelo endereço", () => {
  it("sem sessão: tela de entrar com o caminho do arquivo; cookie recusado vai marcado para ser apagado", async () => {
    const none = await fileDenied(opened(), denied(401, "Sessão ausente ou expirada."));
    expect(none.status).toBe(303);
    const back = new URL(none.headers.get("location")!, URL_FILE);
    expect(back.pathname).toBe("/login");
    expect(back.searchParams.get("next")).toBe("/api/financeiro/contratos/c1/carne?carne=x&download=1");
    expect(back.searchParams.has("sessao")).toBe(false);
    const refused = await fileDenied(opened("a=1; interos_session=velho"), denied(401, "x"));
    expect(new URL(refused.headers.get("location")!, URL_FILE).searchParams.get("sessao")).toBe("expirada");
  });

  it("sem permissão ou com problema: página em português, com acentos e caminho de volta", async () => {
    for (const response of [await fileDenied(opened(), denied(403, "Você não tem permissão.")), fileProblem(opened(), 409, "Este carnê não tem mais boletos a pagar.")]) {
      expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(await response.text()).toMatch(/(não tem permissão|não tem mais boletos)[\s\S]*Voltar ao INTEROS/);
    }
  });

  it("chamada da tela: JSON, como antes", async () => {
    const response = await fileDenied(called(), denied(401, "Sessão ausente ou expirada."));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ ok: false, error: "Sessão ausente ou expirada." });
    expect(await fileProblem(called(), 404, "Contrato não encontrado.").json()).toEqual({ ok: false, error: "Contrato não encontrado." });
  });
});
