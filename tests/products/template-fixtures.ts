/**
 * Cadastro de exemplo para o modelo de planilha com o cadastro atual: um pouco de tudo o que a planilha precisa trazer
 * de volta igual (e do que ela avisa que não traz). Usado por template.test.ts.
 */
import type { CommercialModule, PackageVersion, PriceVersion, ProductPackage } from "@/domain/products/commercial";
import { compareCodes } from "@/domain/erp/catalog";
import type { ImplementationTemplate, Product, StockItem } from "@/domain/types";
import { quoteUnitsOf, referenceCatalogIndex } from "@/server/products/catalog";
import type { ExportVisibility } from "@/server/products/import/export";
import type { ImportState } from "@/server/products/import/plan";

export const TODAY = "2026-12-15";
export const index = referenceCatalogIndex();
export const UNITS = quoteUnitsOf(index);
export const CATALOG = { version: index.catalog.catalogVersion, source: "referencia" as const, index };
export const ACTOR = { id: "u1", name: "Ana" };
export const ALL: ExportVisibility = { equipment: true, implementation: true, fiscal: true, modules: true, packages: true };
export const NONE: ExportVisibility = { equipment: false, implementation: false, fiscal: false, modules: false, packages: false };
export const GENERATED_AT = "15/12/2026 09:30";

export const sellable = [...UNITS.values()].filter((u) => u.sellable && u.requires.length === 0).map((u) => u.code);
export const notSellable = [...UNITS.values()].find((u) => !u.sellable)!.code;
export const [C1, C2, C3, C4] = sellable;

// ---------------------------------------------------------------------------
// Cadastro de exemplo (um pouco de tudo o que a planilha precisa trazer de volta igual)
// ---------------------------------------------------------------------------

function product(id: string, overrides: Partial<Product>): Product {
  return {
    id,
    name: id,
    category: "outro",
    setupPrice: 0,
    monthlyPrice: 0,
    hardwarePrice: 0,
    billingType: "unico",
    commission: { setupPct: 0, recurringPct: 0, hardwarePct: 0, recurringReleaseInstallment: 1 },
    active: true,
    order: 1,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  } as Product;
}

function price(overrides: Partial<PriceVersion>): PriceVersion {
  return { version: 1, model: "fixo", monthly: 0, unitPrice: 0, includedQuantity: 0, unitLabel: null, tiers: [], setup: 0, validFrom: "2026-01-01", validTo: null, reason: "inicial", createdAt: "", createdBy: ACTOR, ...overrides };
}

function commercialModule(code: string, overrides: Partial<CommercialModule>): CommercialModule {
  return { id: code, code, name: UNITS.get(code)!.name, summary: null, status: "rascunho", segments: [], requiresCommercial: [], notes: null, prices: [], createdAt: "", updatedAt: "", updatedBy: ACTOR, ...overrides };
}

function packageVersion(overrides: Partial<PackageVersion>): PackageVersion {
  return { version: 1, units: [], monthly: 0, setup: 0, validFrom: "2026-01-01", validTo: null, reason: "inicial", createdAt: "", createdBy: ACTOR, ...overrides };
}

function productPackage(id: string, overrides: Partial<ProductPackage>): ProductPackage {
  return { id, name: id, segment: "varejo", description: null, status: "rascunho", basedOn: null, versions: [], createdAt: "", updatedAt: "", updatedBy: ACTOR, ...overrides } as ProductPackage;
}

export function richState(): ImportState {
  const products = [
    product("p1", {
      code: "ERP-WEB",
      name: "ERP Web",
      category: "erp",
      description: "Gestão completa: vendas, estoque e financeiro",
      setupPrice: 1500,
      monthlyPrice: 349.9,
      billingType: "ambos",
      commission: { setupPct: 12.5, recurringPct: 7.3, hardwarePct: 0, recurringReleaseInstallment: 2 },
      implementationTemplateId: "t1",
      implementationDays: 20,
      partnerSale: { enabled: true, maxDiscountPct: 10 },
      fiscal: { nature: "software", serviceCode: "1.05", issRate: 2.5, invoiceDescription: "Licença de uso do ERP Web", updatedAt: "", updatedBy: "u0" },
      order: 1,
    }),
    product("p2", {
      code: "PDV-TOUCH",
      name: "PDV Touch",
      hardwarePrice: 1890.9,
      commission: { setupPct: 0, recurringPct: 0, hardwarePct: 3, recurringReleaseInstallment: 1 },
      fiscal: { nature: "equipamento", ncm: "84715010", cfop: "5102", updatedAt: "", updatedBy: "u0" },
      order: 2,
    }),
    // Produto antigo, sem código: recebe uma sugestão a partir do nome.
    product("p3", { name: "Certificado Digital A1", category: "certificado", setupPrice: 180, certificate: { validityMonths: 12, media: "arquivo", holder: "cnpj" }, order: 3 }),
    product("p4", { code: "CONSULTORIA", name: "Consultoria avulsa", category: "consultoria", setupPrice: 250, active: false, order: 4, fiscal: { nature: "servico", serviceCode: "17.01", issRate: 5, updatedAt: "", updatedBy: "u0" } }),
  ];
  const templates = [
    {
      id: "t1",
      name: "Implantação ERP",
      // Diferente do prazo do produto (20): o roteiro já cadastrado mantém o seu.
      totalDays: 30,
      active: true,
      phases: [
        { key: "kickoff", name: "Kickoff", order: 1, tasks: [{ title: "Reunião de início", description: "Apresentar o cronograma e os responsáveis", dueInDays: 1, required: true, role: "implantacao" }], checklist: [{ label: "Contrato assinado", required: false }] },
        // Fase vazia: a planilha não a representa, e ela continua no roteiro.
        { key: "treinamento", name: "Treinamento da equipe", order: 3, tasks: [], checklist: [] },
        {
          key: "configuracao",
          name: "Configuração do sistema",
          order: 2,
          tasks: [
            { title: "Cadastrar produtos", dueInDays: 3, required: true },
            { title: "Configurar impressoras", dueInDays: 2, required: false, role: "suporte" },
          ],
          checklist: [],
        },
      ],
      createdAt: "",
      updatedAt: "",
    },
    { id: "t2", name: "Roteiro antigo", totalDays: 10, active: false, phases: [{ key: "kickoff", name: "Kickoff", order: 1, tasks: [{ title: "Ligar para o cliente", dueInDays: 1, required: true }], checklist: [] }], createdAt: "", updatedAt: "" },
    { id: "t3", name: "Roteiro em branco", totalDays: 5, active: true, phases: [{ key: "kickoff", name: "Kickoff", order: 1, tasks: [], checklist: [] }], createdAt: "", updatedAt: "" },
  ] as unknown as ImplementationTemplate[];
  const stockItems = [
    {
      id: "s1",
      name: "Impressora térmica",
      sku: "IMP-01",
      manufacturer: "Elgin",
      model: "i9",
      unit: "un",
      serialControlled: true,
      origin: "estoque",
      minQuantity: 2,
      location: "Depósito A",
      notes: "Bobina de 80 mm",
      // O nome guardado no vínculo está desatualizado: não conta como mudança.
      products: [
        { productId: "p2", productName: "PDV Touch", units: 1 },
        { productId: "p1", productName: "ERP (nome antigo)", units: 2 },
      ],
      onHand: 3,
      reserved: 0,
      active: true,
    },
    { id: "s2", name: "Leitor de código de barras", unit: "un", serialControlled: false, origin: "estoque_ou_compra", minQuantity: 0, products: [], onHand: 0, reserved: 0, active: true },
    { id: "s3", name: "Gaveta de dinheiro", sku: "GAV-01", unit: "un", serialControlled: false, origin: "estoque", minQuantity: 0, products: [{ productId: "p2", productName: "PDV Touch", units: 1 }], onHand: 0, reserved: 0, active: false },
    { id: "s4", name: "Etiqueta adesiva", unit: "", serialControlled: false, origin: "sob_demanda", minQuantity: 0, products: [{ productId: "p2", productName: "PDV Touch", units: 10 }], onHand: 0, reserved: 0, active: true },
  ] as unknown as StockItem[];
  const modules = [
    commercialModule(C1, { name: "PDV Plus", summary: "Frente de caixa completa", status: "a_venda", segments: ["escritorio_contabil", "varejo"], requiresCommercial: [C2], notes: "Só com treinamento", prices: [price({ monthly: 49.9 })] }),
    // Preço novo agendado (vale a partir de 2027): é o que a planilha traz, com a data.
    commercialModule(C2, { status: "sob_consulta", prices: [price({ monthly: 30 }), price({ version: 2, model: "por_quantidade", monthly: 100, includedQuantity: 3, unitPrice: 25, unitLabel: "usuário", validFrom: "2027-01-01" })] }),
    commercialModule(C3, { prices: [price({ model: "por_faixa", unitLabel: "loja", setup: 500, tiers: [{ upTo: 5, monthly: 100 }, { upTo: 10, monthly: 180 }, { upTo: null, monthly: 250 }] })] }),
    // Mais faixas do que a planilha comporta: o preço fica de fora (e continua valendo).
    commercialModule(C4, { status: "a_venda", prices: [price({ model: "por_faixa", unitLabel: "filial", tiers: [...[1, 2, 3, 4].map((n) => ({ upTo: n as number | null, monthly: n * 10 })), { upTo: null, monthly: 50 }] })] }),
    // À venda sem o ERP vender: a importação recusaria a ficha como está, então a linha vem sem ela.
    commercialModule(notSellable, { status: "a_venda", prices: [price({ monthly: 10 })] }),
  ];
  const packages = [
    productPackage("k1", {
      name: "Varejo essencial",
      description: "Cadastros, PDV e caixa",
      status: "a_venda",
      basedOn: "varejo_essencial",
      versions: [packageVersion({ units: [C1, C2].sort(compareCodes), monthly: 299, setup: 990 })],
      partnerSale: { enabled: true, contractProductId: "p1", maxDiscountPct: 15 },
    }),
    // Sem venda pelo portal, mas com o produto do contrato guardado; versão agendada.
    productPackage("k2", { name: "Escritório básico", segment: "escritorio_contabil", versions: [packageVersion({ units: [C3], monthly: 149, validFrom: "2027-02-01" })], partnerSale: { enabled: false, contractProductId: "p1", maxDiscountPct: 0 } }),
    productPackage("k3", { name: "Pacote legado", status: "descontinuado", versions: [packageVersion({ units: [C1, "99.99"], monthly: 99 })] }),
    productPackage("k4", { name: "Pacote cancelado", versions: [packageVersion({ units: [C1], monthly: 50, cancelledAt: "2026-02-01T00:00:00Z" })] }),
  ];
  return {
    today: TODAY,
    catalogVersion: CATALOG.version,
    products,
    templates,
    stockItems,
    modules,
    packages,
    units: UNITS,
    unitKinds: new Map(index.units.map((u) => [u.code, u.kinds])),
  };
}

export function emptyState(): ImportState {
  return { ...richState(), products: [], templates: [], stockItems: [], modules: [], packages: [] };
}
