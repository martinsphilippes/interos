import type { Metadata } from "next";
import Link from "next/link";
import { ShoppingCart } from "lucide-react";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { SALE_STAGES, SALE_STAGE_LABELS, getErpSaleOptions, getOfficeSales, type SaleStage } from "@/server/accountant-portal/sales";
import { sellErpPackageAction } from "@/server/accountant-portal/sale-actions";
import { scopeOf } from "@/server/accountant-portal/scope";
import { formatCurrency, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ErpSaleDialog } from "@/components/portal-contador/erp-sales";

export const metadata: Metadata = { title: "Venda de sistemas" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const isStage = (v: unknown): v is SaleStage => typeof v === "string" && (SALE_STAGES as readonly string[]).includes(v);

const TONE: Record<SaleStage, "info" | "warning" | "brand" | "success" | "muted"> = {
  preparacao: "info",
  assinatura: "warning",
  pagamento: "brand",
  implantacao: "success",
  cancelada: "muted",
};

/**
 * Venda de sistemas (seção 7.9; D9): os contratos que o escritório vendeu pelo portal, pela etapa (na URL, `?etapa=`), e
 * a venda de um pacote do ERP liberado pela Intercert. Vender: responsável e operador.
 */
export default async function PortalContadorVendas({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requirePortalScreen("contador.vendas");
  const sp = await searchParams;
  const raw = one(sp.etapa);
  const filter = isStage(raw) ? raw : undefined;
  const scope = scopeOf(ctx);
  const canSell = canPortal(ctx, "contador.vendas.vender");
  const [{ rows, summary, monthlyTotal }, options] = await Promise.all([getOfficeSales(scope), canSell ? getErpSaleOptions(scope) : Promise.resolve(null)]);
  const visible = filter ? rows.filter((r) => r.stage === filter) : rows;

  return (
    <PageContainer>
      <PageHeader
        title="Venda de sistemas"
        description={`Pacotes do ERP Intercert vendidos pelo escritório. O contrato vai para a assinatura do cliente; a Intercert cobra e implanta. Mensalidade das vendas ativas: ${formatCurrency(monthlyTotal)}.`}
        actions={canSell && options ? <ErpSaleDialog officeId={ctx.office.id} options={options} action={sellErpPackageAction} /> : null}
      />
      {canSell && options && options.packages.length === 0 ? (
        <p className="mb-4 rounded-lg border border-border bg-surface-muted px-4 py-3 text-sm text-muted">Nenhum pacote liberado para venda pelo portal no momento. Fale com a Intercert.</p>
      ) : null}
      {/* 6 por linha só no computador (no iPad deitado os rótulos quebravam em 3 linhas); o número fica no pé do
          cartão, na mesma altura em toda a linha, por mais linhas que o rótulo tenha. */}
      <nav aria-label="Etapa das vendas" className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        <Link href="/portal-contador/vendas" aria-current={!filter ? "page" : undefined} className={cn("flex flex-col justify-between gap-1 rounded-lg border px-3 py-2 text-sm", !filter ? "border-brand bg-brand-soft" : "border-border hover:bg-surface-hover")}>
          <span className="text-muted">Todas</span>
          <span className="text-lg font-semibold tabular-nums text-foreground">{rows.length}</span>
        </Link>
        {SALE_STAGES.map((s) => (
          <Link
            key={s}
            href={`/portal-contador/vendas?etapa=${s}`}
            aria-current={filter === s ? "page" : undefined}
            className={cn("flex flex-col justify-between gap-1 rounded-lg border px-3 py-2 text-sm", filter === s ? "border-brand bg-brand-soft" : "border-border hover:bg-surface-hover")}
          >
            <span className="text-muted">{SALE_STAGE_LABELS[s]}</span>
            <span className="text-lg font-semibold tabular-nums text-foreground">{summary[s]}</span>
          </Link>
        ))}
      </nav>
      {visible.length === 0 ? (
        <Card>
          <EmptyState
            icon={<ShoppingCart />}
            title={rows.length === 0 ? "Nenhuma venda ainda" : "Nenhuma venda nesta etapa"}
            description={rows.length === 0 ? "As vendas de sistema do escritório aparecem aqui, com a situação do contrato." : "Escolha outra etapa nos cartões acima."}
          />
        </Card>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
          {visible.map((r) => (
            <li key={r.id} className="flex flex-col gap-1 p-3">
              <p className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                <span className="truncate">{r.clientName}</span>
                <Badge size="sm" variant={TONE[r.stage]}>
                  {r.stageLabel}
                </Badge>
              </p>
              <p className="text-xs text-muted">
                {r.packageName} · {formatCurrency(r.monthly)}/mês{r.setup > 0 ? ` · implantação ${formatCurrency(r.setup)}` : ""}
                {r.discountPct > 0 ? ` (desconto ${String(r.discountPct).replace(".", ",")}%)` : ""} · {r.termMonths} meses
              </p>
              {r.modules.length > 0 ? (
                <p className="text-xs text-muted">
                  Módulos: {r.modules.slice(0, 6).join(", ")}
                  {r.modules.length > 6 ? ` e mais ${r.modules.length - 6}` : ""}
                </p>
              ) : null}
              <p className="text-xs text-muted">
                Contrato {r.number} · vendido em {formatDate(r.createdAt)}
                {r.soldBy ? ` por ${r.soldBy}` : ""}
              </p>
            </li>
          ))}
        </ul>
      )}
    </PageContainer>
  );
}
