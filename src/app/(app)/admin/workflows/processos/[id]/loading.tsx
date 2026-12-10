import { PageContainer } from "@/components/layout/page-container";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageContainer size="full" aria-busy>
      <div className="mb-4 flex flex-col gap-2">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      {/* Mesmo arranjo do construtor: três colunas no computador; faixa de blocos + canvas no iPad e no celular. */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[192px_minmax(0,1fr)_330px]">
        <Skeleton className="h-24 xl:h-[600px]" />
        <Skeleton className="h-[420px] xl:h-[600px]" />
        <Skeleton className="hidden xl:block xl:h-[600px]" />
      </div>
    </PageContainer>
  );
}
