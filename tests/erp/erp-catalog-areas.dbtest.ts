/**
 * Tabela de áreas do catálogo no banco (npm run test:db), contra o ERP simulado:
 * - versão gravada antes da tabela de áreas (sem o campo): pede conferência em 10 minutos; a conferência grava
 *   `areas: null` quando o ERP não publica a tabela, e a rotina volta ao intervalo normal (sem consultar o ERP de 10 em
 *   10 minutos);
 * - quando o ERP passa a publicar a tabela: versão nova com as áreas, sem itens novos, alterados ou retirados (a rotina
 *   não avisa ninguém de "catálogo mudou").
 *
 * Isolamento: versão declarada própria (registros com prefixo próprio, apagados no fim) e ponteiro do ambiente
 * restaurado.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { docdb } from "@/server/docdb";
import { create, getById } from "@/server/db";
import { COLLECTIONS } from "@/domain/types";
import type { ErpCatalogPointer, ErpCatalogRecord } from "@/domain/erp/types";
import { setErpFetch } from "@/server/erp/http";
import { catalogNeedsRefresh, getCurrentCatalog, importErpCatalog, resetCatalogCache } from "@/server/erp/catalog-store";
import { createFakeErp } from "./fake-erp";

const RUN = `areas${Date.now().toString(36)}`;
const POINTER_ID = "homologacao__atual";
const ENV_KEYS = ["ERP_INTERCERT_URL", "ERP_INTERCERT_AMBIENTE", "ERP_INTERCERT_TOKEN_LICENCAS", "ERP_INTERCERT_SEGREDO_ASSINATURA"] as const;
const savedEnv: Record<string, string | undefined> = {};
let savedPointer: ErpCatalogPointer | null = null;

const BASE = JSON.parse(readFileSync(new URL("./fixtures/catalogo-v2-recorte.json", import.meta.url), "utf8")) as Record<string, unknown>;
const WITHOUT_AREAS = { ...BASE, catalogVersion: RUN };
const WITH_AREAS = {
  ...WITHOUT_AREAS,
  translations: { provisioningModules: { compras: { label: "Compras e recebimento de mercadorias", companyKinds: ["retail"], units: ["05.02", "05.04", "05.05"] } } },
};
const ELEVEN_MINUTES = 11 * 60 * 1000;

async function current() {
  const loaded = await getCurrentCatalog("homologacao");
  if (!loaded) throw new Error("catálogo vigente não encontrado");
  return loaded;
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
  setErpFetch(null);
  resetCatalogCache();
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  const sql = docdb.sql();
  await sql`delete from interos.erp_catalogs where id like ${`homologacao__${RUN}__%`}`;
  if (savedPointer) {
    const { id, ...rest } = savedPointer;
    await create<ErpCatalogPointer>(COLLECTIONS.erpCatalogs, rest, id);
  } else {
    await sql`delete from interos.erp_catalogs where id = ${POINTER_ID}`;
  }
});

describe("tabela de áreas do catálogo", () => {
  let firstId = "";

  it("versão importada sem a tabela grava o campo vazio (null) e segue o intervalo normal", async () => {
    setErpFetch(createFakeErp({ catalog: WITHOUT_AREAS }).fetch);
    const res = await importErpCatalog(null);
    expect(res.status).toBe("nova_versao");
    firstId = res.record.id;
    const stored = await getById<ErpCatalogRecord>(COLLECTIONS.erpCatalogs, firstId);
    expect(stored && "areas" in stored).toBe(true);
    expect(stored?.areas).toBeNull();
    const loaded = await current();
    expect(loaded.areasRead).toBe(true);
    expect(catalogNeedsRefresh(loaded.pointer, Date.parse(loaded.pointer.checkedAt) + ELEVEN_MINUTES, !loaded.areasRead)).toBe(false);
  });

  it("versão gravada antes do campo: confere em 10 minutos e, sem a tabela no ERP, grava null e volta ao normal", async () => {
    // Como as versões gravadas antes desta mudança: sem a chave `areas`.
    const stored = await getById<ErpCatalogRecord>(COLLECTIONS.erpCatalogs, firstId);
    if (!stored) throw new Error("versão não encontrada");
    const { id, ...old } = stored;
    delete old.areas;
    await create<ErpCatalogRecord>(COLLECTIONS.erpCatalogs, old, id);
    resetCatalogCache();
    const before = await current();
    expect(before.areasRead).toBe(false);
    expect(catalogNeedsRefresh(before.pointer, Date.parse(before.pointer.checkedAt) + ELEVEN_MINUTES, !before.areasRead)).toBe(true);

    const res = await importErpCatalog(null);
    expect(res.status).toBe("sem_mudanca");
    expect(res.record.id).toBe(firstId);
    const after = await getById<ErpCatalogRecord>(COLLECTIONS.erpCatalogs, firstId);
    expect(after && "areas" in after).toBe(true);
    expect(after?.areas).toBeNull();
    const loaded = await current();
    expect(loaded.areasRead).toBe(true);
    expect(catalogNeedsRefresh(loaded.pointer, Date.parse(loaded.pointer.checkedAt) + ELEVEN_MINUTES, !loaded.areasRead)).toBe(false);
  });

  it("ERP passa a publicar a tabela: versão nova com as áreas e sem mudança nos itens", async () => {
    setErpFetch(createFakeErp({ catalog: WITH_AREAS }).fetch);
    const res = await importErpCatalog(null);
    expect(res.status).toBe("nova_versao");
    expect(res.record.id).not.toBe(firstId);
    expect(res.record.diff).toMatchObject({ added: [], removed: [], changed: [] });
    const loaded = await current();
    expect(loaded.record.id).toBe(res.record.id);
    expect(loaded.areasRead).toBe(true);
    expect(loaded.catalog.areas).toEqual([{ key: "compras", label: "Compras e recebimento de mercadorias", kinds: ["retail"], units: ["05.02", "05.04", "05.05"] }]);
  });
});
