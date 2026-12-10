import { PageContainer } from "@/components/layout/page-container";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { Skeleton, SkeletonRows } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageContainer aria-busy>
      <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-7 w-56" />
          <Skeleton className="h-4 w-72" />
          <Skeleton className="h-4 w-64" />
        </div>
        <Skeleton className="h-10 w-48" />
      </div>
      {/* Mesma grade dos indicadores do Meu Dia (KpiStrip de 4 cards). */}
      <KpiStrip columns={4} className="mb-6">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-[104px]" />
        ))}
      </KpiStrip>
      <div className="mb-3 flex items-end justify-between gap-3">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-9 w-80 max-w-full" />
      </div>
      <div className="mb-6 rounded-lg border border-border bg-surface p-5">
        <SkeletonRows rows={6} />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="rounded-lg border border-border bg-surface p-5">
            <Skeleton className="mb-4 h-5 w-40" />
            <SkeletonRows rows={3} />
          </div>
        ))}
      </div>
    </PageContainer>
  );
}
