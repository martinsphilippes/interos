import { PageContainer } from "@/components/layout/page-container";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { Skeleton, SkeletonRows } from "@/components/ui/skeleton";

export default function ClienteLoading() {
  return (
    <PageContainer size="full" aria-busy>
      <div className="mb-4 flex flex-col gap-3">
        <Skeleton className="h-3 w-56" />
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div className="flex flex-col gap-2">
            <Skeleton className="h-7 w-64" />
            <Skeleton className="h-4 w-96 max-w-full" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-9 w-28" />
            <Skeleton className="h-9 w-24" />
            <Skeleton className="h-9 w-40" />
          </div>
        </div>
      </div>
      <div className="rounded-lg border border-border bg-surface p-5">
        <div className="grid gap-4 sm:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="flex flex-col gap-2">
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-5 w-24 max-w-full" />
            </div>
          ))}
        </div>
        <div className="mt-5 grid grid-cols-3 gap-x-1 gap-y-2 sm:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-1.5" />
          ))}
        </div>
      </div>
      {/* Indicadores do cliente (KpiStrip de 4 cards compactos). */}
      <KpiStrip columns={4} className="mt-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-[104px]" />
        ))}
      </KpiStrip>
      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div>
          <div className="flex gap-4 overflow-hidden border-b border-border pb-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-5 w-20 shrink-0" />
            ))}
          </div>
          <div className="mt-4 rounded-lg border border-border bg-surface p-5">
            <SkeletonRows rows={6} />
          </div>
        </div>
        <div className="rounded-lg border border-border bg-surface p-5">
          <SkeletonRows rows={3} />
        </div>
      </div>
    </PageContainer>
  );
}
