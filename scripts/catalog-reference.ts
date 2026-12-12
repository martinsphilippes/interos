/**
 * Gera o CATÁLOGO DE REFERÊNCIA embutido (`src/server/products/catalog-reference.json`) a partir do catálogo v2 do ERP
 * (`docs/MODULE_CATALOG/catalogo-modulos-erp-v2.json`, no repositório do ERP; é o mesmo documento que
 * `GET /api/interos/v2/catalog` devolve).
 *
 * Uso: npx tsx scripts/catalog-reference.ts <caminho do catalogo-modulos-erp-v2.json>
 *
 * Cópia enxuta: mantém só o que a Gestão de Produtos usa (hierarquia, nomes, situação técnica e comercial, unidades,
 * dependências, vendável, tipos de empresa e inclusão no pai) e omite rotas, APIs, permissões, descrições e evidências.
 * Nada é inventado: cada campo mantido sai do documento do ERP como está, e campos vazios são omitidos.
 *
 * Quando refazer: a cada versão nova do catálogo do ERP. Desde a 2.0.0 (11/12/2026) a versão fixa o conteúdo, então a
 * cópia leva a mesma `catalogVersion` do ERP e o mesmo conteúdo comercial.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

type Json = Record<string, unknown>;

const OUTPUT = fileURLToPath(new URL("../src/server/products/catalog-reference.json", import.meta.url));

const asRecord = (v: unknown): Json | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null);
const present = (v: unknown): boolean => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0);

/** Campos do item, na ordem em que entram na cópia. */
const ITEM_FIELDS = ["code", "level", "name", "parent", "notes", "devStatus", "availability", "commercialClass", "aliasOf", "reuses", "commercialUnit", "includedIn", "v1Keys"] as const;
/** Campos que só existem nas unidades comerciais (o ERP publica desde o catálogo de 26/11/2026). */
const UNIT_FIELDS = ["sellable", "includedInParent", "companyKinds"] as const;
const DEPENDENCY_FIELDS = ["required", "requiredAnyOf", "optional"] as const;

export function slimCatalog(raw: unknown): Json {
  const doc = asRecord(raw);
  if (!doc || !Array.isArray(doc.items)) throw new Error("O arquivo não é o catálogo de módulos v2 do ERP (sem a lista de itens).");
  const items = doc.items.map((entry) => {
    const item = asRecord(entry) ?? {};
    const out: Json = {};
    for (const field of ITEM_FIELDS) if (present(item[field])) out[field] = item[field];
    if (present(item.commercialUnit) && item.commercialUnit === item.code) {
      for (const field of UNIT_FIELDS) if (present(item[field])) out[field] = item[field];
    }
    const deps = asRecord(item.dependencies);
    const kept: Json = {};
    for (const field of DEPENDENCY_FIELDS) if (deps && present(deps[field])) kept[field] = deps[field];
    if (Object.keys(kept).length) out.dependencies = kept;
    return out;
  });
  const unitsByV1Key = asRecord(asRecord(doc.v1Compatibility)?.unitsByV1Key);
  return {
    catalogVersion: doc.catalogVersion,
    status: doc.status,
    product: doc.product,
    ...(unitsByV1Key ? { v1Compatibility: { unitsByV1Key } } : {}),
    items,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const source = process.argv[2];
  if (!source) {
    console.error("Uso: npx tsx scripts/catalog-reference.ts <caminho do catalogo-modulos-erp-v2.json>");
    process.exit(1);
  }
  const slim = slimCatalog(JSON.parse(readFileSync(source, "utf8")));
  writeFileSync(OUTPUT, `${JSON.stringify(slim)}\n`);
  const units = (slim.items as Json[]).filter((i) => i.commercialUnit === i.code).length;
  console.log(`Catálogo de referência ${String(slim.catalogVersion)}: ${(slim.items as Json[]).length} itens, ${units} unidades comerciais.`);
}
