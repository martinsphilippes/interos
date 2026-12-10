import { PageContainer } from "@/components/layout/page-container";
import { Skeleton, SkeletonRows } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageContainer size="full" className="max-w-[1600px]" aria-busy>
      <div className="mb-5 flex flex-col gap-2">
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      {/* Mesma disposição da página: catálogo acima (faixas de etiquetas) e, em telas largas, na coluna lateral. */}
      <div className="grid gap-5 2xl:grid-cols-[260px_minmax(0,1fr)]">
        <div className="flex flex-col gap-3 overflow-hidden">
          {Array.from({ length: 2 }).map((_, row) => (
            <div key={row} className="flex gap-1.5 2xl:flex-col">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-11 w-28 shrink-0 2xl:w-full" />
              ))}
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-5">
          <Skeleton className="h-[180px]" />
          <div className="rounded-lg border border-border bg-surface p-5">
            <SkeletonRows rows={8} />
          </div>
        </div>
      </div>
    </PageContainer>
  );
}
