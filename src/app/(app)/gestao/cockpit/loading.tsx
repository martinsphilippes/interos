import { PageContainer } from "@/components/layout/page-container";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageContainer aria-busy>
      <div className="mb-5 flex flex-col gap-3">
        <Skeleton className="h-3 w-48" />
        <div className="flex items-center justify-between gap-3">
          <div className="flex flex-col gap-2">
            <Skeleton className="h-7 w-64" />
            <Skeleton className="h-4 w-80" />
          </div>
          <Skeleton className="h-9 w-72" />
        </div>
      </div>
      {/* Mesma grade dos 5 indicadores do cockpit (KpiStrip). */}
      <KpiStrip columns={5}>
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-[118px]" />
        ))}
      </KpiStrip>
      <div className="mb-6 flex flex-col gap-2 xl:flex-row">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-[320px] flex-1" />
        ))}
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <Skeleton className="h-[320px]" />
        <Skeleton className="h-[320px]" />
      </div>
    </PageContainer>
  );
}
