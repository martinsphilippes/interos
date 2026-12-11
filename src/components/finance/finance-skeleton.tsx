import { PageContainer } from "@/components/layout/page-container";
import { KpiStrip, type KpiStripProps } from "@/components/ui/kpi-strip";
import { Skeleton, SkeletonRows } from "@/components/ui/skeleton";

/**
 * Esqueleto das telas do Financeiro (usado pelos loading.tsx das rotas). `cards` = quantidade de indicadores da tela:
 * a linha usa o mesmo KpiStrip da página (8 cards = duas linhas de 4), para nada pular ao carregar.
 */
export function FinanceSkeleton({ cards = 8, variant = "list" }: { cards?: number; variant?: "list" | "detail" | "charts" }) {
  const columns = (cards > 6 ? 4 : Math.max(2, cards)) as NonNullable<KpiStripProps["columns"]>;
  return (
    <PageContainer aria-busy>
      <div className="mb-5 flex flex-col gap-2">
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-7 w-60" />
        <Skeleton className="h-4 w-72" />
      </div>
      {cards > 0 ? (
        <KpiStrip columns={columns} className="mb-6">
          {Array.from({ length: cards }).map((_, i) => (
            <Skeleton key={i} className="h-[88px]" />
          ))}
        </KpiStrip>
      ) : null}
      {variant === "detail" ? (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="flex flex-col gap-4 lg:col-span-2">
            <Skeleton className="h-[260px]" />
            <Skeleton className="h-[200px]" />
            <Skeleton className="h-[260px]" />
          </div>
          <div className="flex flex-col gap-4">
            <Skeleton className="h-[220px]" />
            <Skeleton className="h-[260px]" />
            <Skeleton className="h-[160px]" />
          </div>
        </div>
      ) : variant === "charts" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-[300px]" />
          <Skeleton className="h-[300px]" />
          <div className="rounded-lg border border-border bg-surface p-5 lg:col-span-2">
            <SkeletonRows rows={6} />
          </div>
        </div>
      ) : (
        <div className="rounded-lg border border-border bg-surface p-5">
          <Skeleton className="mb-4 h-9 w-full max-w-2xl" />
          <SkeletonRows rows={8} />
        </div>
      )}
    </PageContainer>
  );
}
