import { PageContainer } from "@/components/layout/page-container";
import { KpiStrip, type KpiStripProps } from "@/components/ui/kpi-strip";
import { Skeleton, SkeletonRows } from "@/components/ui/skeleton";

/**
 * Esqueleto das telas de Performance: cabeçalho com filtros, linha de indicadores (mesma KpiStrip da página, com
 * `cards` = quantidade de indicadores, 2 a 6) e blocos.
 */
export function PerformanceSkeleton({ cards = 4, blocks = 2 }: { cards?: 0 | NonNullable<KpiStripProps["columns"]>; blocks?: number }) {
  return (
    <PageContainer aria-busy>
      <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-9 w-52" />
          <Skeleton className="h-9 w-44" />
        </div>
      </div>
      {cards !== 0 ? (
        <KpiStrip columns={cards} className="mb-6">
          {Array.from({ length: cards }).map((_, i) => (
            <Skeleton key={i} className="h-[104px]" />
          ))}
        </KpiStrip>
      ) : null}
      <div className="flex flex-col gap-4">
        {Array.from({ length: blocks }).map((_, i) => (
          <div key={i} className="rounded-lg border border-border bg-surface p-5">
            <Skeleton className="mb-4 h-5 w-56" />
            <SkeletonRows rows={5} />
          </div>
        ))}
      </div>
    </PageContainer>
  );
}
