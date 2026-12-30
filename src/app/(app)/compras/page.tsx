import type { Metadata } from "next";
import Link from "next/link";
import { ClipboardList, Hourglass, PackageCheck, Settings2, ShoppingCart, Truck } from "lucide-react";
import { can, requireScreen } from "@/server/auth/session";
import { getPurchaseSettings, listPurchasableItems, listPurchaseNeeds, listPurchaseOrders, listPurchaseReceipts } from "@/server/purchases/service";
import { listSuppliers } from "@/server/commissions/suppliers";
import { getPayablesSettings } from "@/server/commissions/payables";
import { inOrderSituation, isOrderSituation, purchaseEstimate, remainingValue } from "@/domain/purchases";
import { formatCurrency, plural } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PageContainer } from "@/components/layout/page-container";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { PageHeader } from "@/components/ui/page-header";
import { ScrollRow } from "@/components/ui/scroll-row";
import { StatCard } from "@/components/ui/stat-card";
import { NeedsList } from "@/components/purchases/needs-list";
import { OrderList } from "@/components/purchases/order-list";
import { ReceiptList } from "@/components/purchases/receipt-list";
import { PurchaseSettingsForm } from "@/components/purchases/settings-form";
import type { PurchaseCan, PurchaseTab } from "@/components/purchases/model";

export const metadata: Metadata = { title: "Compras" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const TABS: { key: PurchaseTab; label: string; icon: React.ReactNode }[] = [
  { key: "necessidades", label: "Necessidades", icon: <ClipboardList /> },
  { key: "pedidos", label: "Pedidos", icon: <ShoppingCart /> },
  { key: "recebimentos", label: "Recebimentos", icon: <PackageCheck /> },
  { key: "configuracao", label: "Configuração", icon: <Settings2 /> },
];

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;

/**
 * Operação › Compras: necessidades (falta dos contratos + mínimo − já pedido), pedidos (enviar, aprovar/devolver,
 * receber, cancelar), recebimentos (entrada no estoque + título a pagar) e configuração (aba = seção
 * operacao.compras.configuracao.ver). Cada botão pela sua chave; as actions revalidam.
 */
export default async function PurchasesPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireScreen("operacao.compras");
  const sp = await searchParams;
  const caps: PurchaseCan = {
    edit: can(user, "operacao.compras.pedidos.editar"),
    approve: can(user, "operacao.compras.aprovar"),
    receive: can(user, "operacao.compras.receber"),
    configEdit: can(user, "operacao.compras.configuracao.editar"),
  };
  const configView = can(user, "operacao.compras.configuracao.ver");
  const visible = TABS.filter((t) => t.key !== "configuracao" || configView);
  const focusOrder = one(sp.pedido);
  // Recorte dos pedidos aberto pelos cartões (?situacao=): a lista soma o número do cartão.
  const requestedSituation = one(sp.situacao);
  const situacao = isOrderSituation(requestedSituation) ? requestedSituation : undefined;
  const requested = (one(sp.aba) ?? (focusOrder ? "pedidos" : undefined)) as PurchaseTab | undefined;
  const tab: PurchaseTab = visible.some((t) => t.key === requested) ? requested! : "necessidades";

  const [settings, needs, orders, items, suppliers, receipts, payables] = await Promise.all([
    getPurchaseSettings(),
    listPurchaseNeeds(),
    listPurchaseOrders(),
    tab === "necessidades" || tab === "pedidos" ? listPurchasableItems() : Promise.resolve([]),
    tab === "necessidades" || tab === "pedidos" ? listSuppliers({ activeOnly: true }) : Promise.resolve([]),
    tab === "recebimentos" ? listPurchaseReceipts() : Promise.resolve([]),
    tab === "configuracao" ? getPayablesSettings() : Promise.resolve(null),
  ]);
  const toBuy = purchaseEstimate(needs);
  const waitingApproval = orders.filter((o) => inOrderSituation(o.status, "aguardando_aprovacao"));
  const waitingValue = waitingApproval.reduce((s, o) => s + o.total, 0);
  const inTransit = orders.filter((o) => inOrderSituation(o.status, "a_chegar"));
  const inTransitValue = Math.round(inTransit.reduce((s, o) => s + remainingValue(o.lines), 0) * 100) / 100;
  const drafts = orders.filter((o) => inOrderSituation(o.status, "rascunho"));
  const draftsValue = drafts.reduce((s, o) => s + o.total, 0);
  const supplierOptions = suppliers.map((s) => ({ id: s.id, name: s.name }));

  return (
    <PageContainer size="full" className="max-w-[1480px]">
      <PageHeader
        title="Compras"
        description={
          settings.approvalEnabled
            ? `O que comprar (falta dos contratos e estoque mínimo), pedidos, aprovação e recebimento. Pedidos acima de ${formatCurrency(settings.approvalThreshold)} esperam aprovação.`
            : "O que comprar (falta dos contratos e estoque mínimo), pedidos e recebimento. Aprovação desligada: todo pedido enviado já fica aprovado."
        }
        breadcrumbs={[{ label: "Operação" }, { label: "Compras" }]}
      />

      {/* Valor e quantidade juntos: o valor em destaque e quantos pedidos (ou itens) formam o valor. */}
      <KpiStrip columns={4} mobileColumns={2}>
        <StatCard
          label="A comprar agora"
          value={formatCurrency(toBuy.value)}
          count={plural(toBuy.items, "item", "itens")}
          icon={<ClipboardList />}
          tone={toBuy.items > 0 ? "warning" : "success"}
          hint={
            toBuy.items === 0
              ? "Nada a comprar: falta dos contratos e mínimo cobertos"
              : toBuy.withoutCost > 0
                ? `Estimativa pelo custo médio; ${plural(toBuy.withoutCost, "item", "itens")} sem custo`
                : "Estimativa pelo custo médio, para cobrir falta e mínimo"
          }
          href="/compras?aba=necessidades"
          compact
        />
        <StatCard
          label="Aguardando aprovação"
          value={formatCurrency(waitingValue)}
          count={plural(waitingApproval.length, "pedido")}
          icon={<Hourglass />}
          tone={waitingApproval.length ? "warning" : "success"}
          hint={waitingApproval.length ? "Pedidos enviados esperando aprovação agora" : settings.approvalEnabled ? "Nenhum pedido esperando aprovação" : "Aprovação desligada: nenhum pedido espera"}
          href="/compras?aba=pedidos&situacao=aguardando_aprovacao"
          compact
        />
        <StatCard
          label="A chegar"
          value={formatCurrency(inTransitValue)}
          count={plural(inTransit.length, "pedido")}
          icon={<Truck />}
          tone={inTransit.length ? "info" : "neutral"}
          hint={inTransit.length ? "Valor do que falta chegar dos pedidos aprovados" : "Nenhuma mercadoria a chegar"}
          href="/compras?aba=pedidos&situacao=a_chegar"
          compact
        />
        <StatCard
          label="Rascunhos"
          value={formatCurrency(draftsValue)}
          count={plural(drafts.length, "pedido")}
          icon={<ShoppingCart />}
          tone="neutral"
          hint={drafts.length ? "Pedidos ainda não enviados" : "Nenhum pedido em rascunho"}
          href="/compras?aba=pedidos&situacao=rascunho"
          compact
        />
      </KpiStrip>

      {/* Abas que rolam de lado no celular, com a borda esmaecida e a aba atual sempre à vista. */}
      <nav aria-label="Compras" className="mb-5">
        <ScrollRow className="max-w-full items-center gap-1 border-b border-border">
          {visible.map((x) => {
            const active = x.key === tab;
            return (
              <Link
                key={x.key}
                href={`/compras?aba=${x.key}`}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "-mb-px inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors md:min-h-[40px] [&_svg]:size-4",
                  active ? "border-brand text-brand-fg" : "border-transparent text-muted hover:text-foreground",
                )}
              >
                {x.icon}
                {x.label}
              </Link>
            );
          })}
        </ScrollRow>
      </nav>

      {tab === "necessidades" ? <NeedsList rows={needs} items={items} suppliers={supplierOptions} can={caps} paymentDays={settings.paymentDays} /> : null}
      {tab === "pedidos" ? <OrderList orders={orders} items={items} suppliers={supplierOptions} can={caps} focusId={focusOrder} situacao={situacao} /> : null}
      {tab === "recebimentos" ? <ReceiptList rows={receipts} canRetry={caps.receive} /> : null}
      {tab === "configuracao" && payables ? <PurchaseSettingsForm settings={settings} categories={payables.categoriasComRotulo} canEdit={caps.configEdit} /> : null}
    </PageContainer>
  );
}
