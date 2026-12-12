/**
 * Importação do catálogo do ERP por versão, no banco (npm run test:db), contra o ERP simulado.
 *
 * Desde o catálogo 2.0.0 (11/12/2026) o ERP fixa o conteúdo pela versão: conteúdo novo sai com versão nova. O caso real
 * que este teste cobre é o da validação: "2.0.0-proposta" virou "2.0.0" com o MESMO conteúdo, e o INTEROS precisa passar
 * a usar a versão nova (o id do registro inclui a versão declarada, não só o hash do conteúdo):
 * - primeira importação grava a versão e aponta para ela; repetir a mesma resposta não grava nada ("sem_mudanca");
 * - mesma lista de itens com versão nova: registro novo e vigente, com o mesmo hash, diferença vazia e a anterior
 *   guardada (o histórico de alterações cita a versão da época);
 * - conteúdo novo na mesma versão (o ERP quebrando a regra): registro próprio e vigente, com a diferença registrada,
 *   para a rotina avisar quem administra a integração. O INTEROS nunca fica parado num conteúdo que o ERP não serve mais.
 *
 * Isolamento: versões com prefixo próprio, apagadas no fim; o ponteiro do ambiente volta a ser o de antes.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { create, getById, remove } from "@/server/db";
import { COLLECTIONS } from "@/domain/types";
import type { ErpCatalogPointer } from "@/domain/erp/types";
import { setErpFetch } from "@/server/erp/http";
import { getCatalogVersion, getCurrentCatalog, importErpCatalog, resetCatalogCache } from "@/server/erp/catalog-store";
import { createFakeErp, fixtureCatalog } from "./fake-erp";

const RUN = `catimp${Date.now().toString(36)}`;
const PROPOSAL = `${RUN}-proposta`;
const PUBLISHED = RUN;
const ADMIN = { id: `${RUN}_admin`, name: "Administrador do Teste" };
const POINTER_ID = "homologacao__atual";
const ENV_KEYS = ["ERP_INTERCERT_URL", "ERP_INTERCERT_AMBIENTE", "ERP_INTERCERT_TOKEN_LICENCAS", "ERP_INTERCERT_SEGREDO_ASSINATURA"] as const;
const savedEnv: Record<string, string | undefined> = {};
let savedPointer: ErpCatalogPointer | null = null;
const createdIds = new Set<string>();

/** Serve no ERP simulado o recorte do catálogo com a versão, a situação e os ajustes pedidos. */
function serveCatalog(version: string, status: string, adjust?: (items: Record<string, unknown>[]) => void): void {
  const catalog = fixtureCatalog();
  catalog.catalogVersion = version;
  catalog.status = status;
  adjust?.(catalog.items);
  setErpFetch(createFakeErp({ catalog }).fetch);
}

async function importNow() {
  const result = await importErpCatalog(ADMIN);
  createdIds.add(result.record.id);
  return result;
}

beforeAll(async () => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  process.env.ERP_INTERCERT_URL = "http://localhost:9";
  process.env.ERP_INTERCERT_AMBIENTE = "homologacao";
  process.env.ERP_INTERCERT_TOKEN_LICENCAS = "token-de-teste";
  process.env.ERP_INTERCERT_SEGREDO_ASSINATURA = "segredo-de-teste-com-mais-de-32-caracteres!";
  savedPointer = await getById<ErpCatalogPointer>(COLLECTIONS.erpCatalogs, POINTER_ID);
  resetCatalogCache();
});

afterAll(async () => {
  for (const id of createdIds) await remove(COLLECTIONS.erpCatalogs, id);
  if (savedPointer) {
    const { id, ...pointer } = savedPointer;
    await create<ErpCatalogPointer>(COLLECTIONS.erpCatalogs, pointer, id);
  } else {
    await remove(COLLECTIONS.erpCatalogs, POINTER_ID);
  }
  setErpFetch(null);
  resetCatalogCache();
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

describe("importação do catálogo por versão", () => {
  let proposalId = "";
  let proposalHash = "";
  let publishedId = "";

  it("primeira importação grava a versão e aponta para ela; a mesma resposta de novo não grava nada", async () => {
    serveCatalog(PROPOSAL, "proposta — aguarda validação do titular");
    const first = await importNow();
    expect(first.status).toBe("nova_versao");
    expect(first.record.catalogVersion).toBe(PROPOSAL);
    expect(first.record.id).toBe(`homologacao__${PROPOSAL}__${first.record.hash.slice(0, 16)}`);
    expect(first.record.importedBy).toEqual(ADMIN);
    proposalId = first.record.id;
    proposalHash = first.record.hash;

    const again = await importNow();
    expect(again.status).toBe("sem_mudanca");
    expect(again.record.id).toBe(proposalId);
    expect((await getCurrentCatalog("homologacao"))?.record.id).toBe(proposalId);
  });

  it("mesmo conteúdo com versão nova (a validação da proposta): registro novo e vigente, diferença vazia", async () => {
    serveCatalog(PUBLISHED, "Validado pelo titular: 67 de 67 unidades comerciais conferidas, sem ajustes");
    const published = await importNow();
    expect(published.status).toBe("nova_versao");
    expect(published.record.catalogVersion).toBe(PUBLISHED);
    expect(published.record.hash).toBe(proposalHash);
    expect(published.record.id).not.toBe(proposalId);
    expect(published.record.previousId).toBe(proposalId);
    expect(published.record.diff).toEqual({ added: [], removed: [], changed: [] });
    publishedId = published.record.id;

    const current = await getCurrentCatalog("homologacao");
    expect(current?.record.id).toBe(publishedId);
    expect(current?.catalog.catalogVersion).toBe(PUBLISHED);
    expect(current?.catalog.status).toMatch(/^Validado/);
    // A versão anterior continua legível: alterações já registradas citam o catálogo da época.
    expect((await getCatalogVersion(proposalId))?.catalog.catalogVersion).toBe(PROPOSAL);

    expect((await importNow()).status).toBe("sem_mudanca");
  });

  it("conteúdo novo na mesma versão: registro próprio e vigente, com a diferença registrada", async () => {
    let renamed = "";
    serveCatalog(PUBLISHED, "Validado pelo titular: 67 de 67 unidades comerciais conferidas, sem ajustes", (items) => {
      const unit = items.find((i) => i.commercialUnit === i.code)!;
      renamed = String(unit.code);
      unit.name = `${String(unit.name)} (nome novo)`;
    });
    const changed = await importNow();
    expect(changed.status).toBe("nova_versao");
    expect(changed.record.catalogVersion).toBe(PUBLISHED);
    expect(changed.record.hash).not.toBe(proposalHash);
    expect(changed.record.id).not.toBe(publishedId);
    expect(changed.record.previousId).toBe(publishedId);
    expect(changed.record.diff.added).toEqual([]);
    expect(changed.record.diff.removed).toEqual([]);
    expect(changed.record.diff.changed).toEqual([{ code: renamed, fields: ["name"] }]);
    expect((await getCurrentCatalog("homologacao"))?.record.id).toBe(changed.record.id);
  });
});
