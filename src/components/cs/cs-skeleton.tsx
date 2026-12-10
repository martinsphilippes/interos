import { PageContainer } from "@/components/layout/page-container";
import { KpiStrip, type KpiStripProps } from "@/components/ui/kpi-strip";
import { Skeleton, SkeletonRows } from "@/components/ui/skeleton";

type KpiCount = NonNullable<KpiStripProps["columns"]>;

/**
 * Esqueleto das telas de CS (loading.tsx de cada rota). `cards` imita as linhas de indicadores da tela: um número
 * por linha de KpiStrip (ex.: [5, 4] na Carteira); 0 ou vazio quando a tela não tem indicadores.
 */
export function CsSkeleton({ cards = 4 }: { cards?: KpiCount | 0 | KpiCount[] }) {
  const rows = (Array.isArray(cards) ? cards : [cards]).filter((n): n is KpiCount => n > 0);
  return (
    <PageContainer aria-busy>
      <div className="mb-5 flex flex-col gap-2">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-7 w-56" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      {rows.map((count, row) => (
        <KpiStrip key={row} columns={count} className={row < rows.length - 1 ? "mb-3 md:mb-4" : undefined}>
          {Array.from({ length: count }).map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </KpiStrip>
      ))}
      <div className="rounded-lg border border-border bg-surface p-5">
        <SkeletonRows rows={6} />
      </div>
    </PageContainer>
  );
}
