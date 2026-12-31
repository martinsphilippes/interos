import type { Metadata } from "next";
import { Suspense } from "react";
import { Layers, Package, PackageCheck, Repeat } from "lucide-react";
import { can, requireScreen } from "@/server/auth/session";
import { listProductsForAdmin } from "@/server/admin/queries";
import { loadProductManagement } from "@/server/products/queries";
import { formatCurrency, formatNumber, plural } from "@/lib/format";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { StatCard } from "@/components/ui/stat-card";
import { ProductsWorkspace } from "@/components/admin/products-workspace";
import { ProductsPageTabs } from "@/components/products/products-page-tabs";
import { ModulesWorkspace } from "@/components/products/modules-workspace";
import { PackagesWorkspace } from "@/components/products/packages-workspace";
import { PriceSimulator } from "@/components/products/price-simulator";
import { ImportProductsDialog } from "@/components/products/import-products-dialog";
import { DownloadProductTemplateMenu } from "@/components/products/download-product-template";
import type { ProductTab } from "@/components/products/model";
import { PlansCard } from "@/components/admin/plans-card";
import { listPlans } from "@/server/plans/queries";

export const metadata: Metadata = { title: "Produtos" };

/**
 * A importação da planilha de cadastro (Server Action desta página) grava cada registro pelo serviço da tela, com
 * auditoria: uma planilha cheia (centenas de linhas, vários pacotes e preços) passa do tempo padrão da função.
 */
export const maxDuration = 300;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const DESCRIPTIONS: Record<ProductTab, string> = {
  produtos: "Catálogo usado em propostas, contratos, comissões e projetos de implantação.",
  modulos: "Ficha comercial e preço de cada módulo do ERP: o que é vendido, por quanto e desde quando.",
  pacotes: "Pacotes por segmento com versões: módulos incluídos, mensalidade e implantação a partir de uma data.",
  simulador: "Pacote + módulos avulsos com as quantidades, pelo preço vigente na data e sem cobrança dupla.",
};

/**
 * Produtos (Administração): o catálogo de produtos (aba padrão) e a Gestão de Produtos (fases 7 e 8 da Central de
 * Produtos) nas abas Módulos do ERP, Pacotes e Simulador (?aba=), cada uma pela sua seção do catálogo de acessos.
 */
export default async function ProdutosPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("admin.produtos");
  const sp = await searchParams;
  const requested = typeof sp.aba === "string" ? sp.aba : undefined;
  const visible: ProductTab[] = [
    "produtos",
    ...(can(user, "admin.produtos.modulos.ver") ? (["modulos"] as const) : []),
    ...(can(user, "admin.produtos.pacotes.ver") ? (["pacotes"] as const) : []),
    ...(can(user, "admin.produtos.simulador.ver") ? (["simulador"] as const) : []),
  ];
  const tab: ProductTab = visible.includes(requested as ProductTab) ? (requested as ProductTab) : "produtos";
  const header = (
    <PageHeader
      title="Produtos"
      description={DESCRIPTIONS[tab]}
      breadcrumbs={[{ label: "Administração", href: "/admin" }, { label: "Produtos" }]}
      actions={
        can(user, "admin.produtos.importar") ? (
          <>
            <DownloadProductTemplateMenu />
            <ImportProductsDialog />
          </>
        ) : undefined
      }
    />
  );

  if (tab !== "produtos") {
    const view = await loadProductManagement();
    return (
      <PageContainer size="full">
        {header}
        <ProductsPageTabs current={tab} visible={visible} />
        {tab === "modulos" ? <ModulesWorkspace view={view} permissions={{ edit: can(user, "admin.produtos.modulos.editar"), price: can(user, "admin.produtos.modulos.precificar") }} /> : null}
        {tab === "pacotes" ? <PackagesWorkspace view={view} permissions={{ edit: can(user, "admin.produtos.pacotes.editar") }} /> : null}
        {tab === "simulador" ? <PriceSimulator view={view} /> : null}
      </PageContainer>
    );
  }

  const permissions = { create: can(user, "admin.produtos.criar"), edit: can(user, "admin.produtos.editar"), toggle: can(user, "admin.produtos.ativar") };
  const seePlans = can(user, "admin.produtos.planos.ver");
  const [{ products, templates }, plans] = await Promise.all([listProductsForAdmin({ paidToday: permissions.edit }), seePlans ? listPlans() : Promise.resolve([])]);

  const active = products.filter((p) => p.active);
  const recurring = active.filter((p) => p.billingType !== "unico");
  const categories = new Set(active.map((p) => p.category)).size;
  const withoutTemplate = active.filter((p) => !p.implementationTemplateId).length;
  // Produto sem preço não puxa a média para baixo.
  const priced = recurring.filter((p) => !p.missingPrice);
  const avgMonthly = priced.length > 0 ? priced.reduce((s, p) => s + p.monthlyPrice, 0) / priced.length : 0;

  return (
    <PageContainer size="full">
      {header}
      <ProductsPageTabs current={tab} visible={visible} />

      <KpiStrip columns={4} className="mb-2">
        <StatCard
          label="Produtos ativos"
          value={formatNumber(active.length)}
          icon={<PackageCheck />}
          tone="success"
          href="/admin/produtos?ativo=1"
          hint={`À venda agora · de ${plural(products.length, "produto")} no catálogo`}
          compact
        />
        {/* Sem link: a lista é de produtos, não de categorias. */}
        <StatCard label="Categorias em uso" value={formatNumber(categories)} icon={<Layers />} tone="info" hint="Entre os produtos ativos" compact />
        <StatCard
          label="Ativos recorrentes"
          value={formatNumber(recurring.length)}
          icon={<Repeat />}
          tone="neutral"
          href="/admin/produtos?ativo=1&cobranca=recorrente"
          hint={recurring.length === 0 ? "Nenhum produto ativo com mensalidade" : priced.length > 0 ? `Mensalidade média de ${formatCurrency(avgMonthly)}${priced.length < recurring.length ? " (sem os sem preço)" : ""}` : "Nenhum com preço cadastrado"}
          compact
        />
        <StatCard
          label="Ativos sem modelo de implantação"
          value={formatNumber(withoutTemplate)}
          icon={<Package />}
          tone={withoutTemplate > 0 ? "warning" : "success"}
          href="/admin/produtos?ativo=1&modelo=sem"
          hint={withoutTemplate > 0 ? "A implantação deles nasce sem fases automáticas" : "Todos os ativos têm modelo de implantação"}
          compact
        />
      </KpiStrip>
      <p className="mb-5 text-xs text-muted">Estes números são de todo o catálogo: não mudam com a busca nem com os filtros da lista.</p>

      <Suspense fallback={null}>
        <ProductsWorkspace products={products} templates={templates} permissions={permissions} />
      </Suspense>
      {seePlans ? (
        <PlansCard
          plans={plans}
          products={products.filter((p) => p.active).map((p) => ({ id: p.id, name: p.name }))}
          can={{ create: can(user, "admin.produtos.planos.criar"), edit: can(user, "admin.produtos.planos.editar"), toggle: can(user, "admin.produtos.planos.ativar") }}
        />
      ) : null}
    </PageContainer>
  );
}
