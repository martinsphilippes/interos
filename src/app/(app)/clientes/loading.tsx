import { PageContainer } from "@/components/layout/page-container";
import { KpiStrip } from "@/components/ui/kpi-strip";
import { Skeleton, SkeletonRows } from "@/components/ui/skeleton";

export default function ClientesLoading() {
  return (
    <PageContainer size="full" aria-busy>
      <div className="mb-5 flex items-start justify-between gap-3">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-7 w-44" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <Skeleton className="h-9 w-32" />
      </div>
      <KpiStrip columns={5}>
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-[100px]" />
        ))}
      </KpiStrip>
      <div className="mb-4 flex flex-col gap-2 md:flex-row">
        <Skeleton className="h-9 w-full md:max-w-md" />
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-8 w-32" />
      </div>
      <div className="rounded-lg border border-border bg-surface p-5">
        <SkeletonRows rows={8} />
      </div>
    </PageContainer>
  );
}
