import { PageContainer } from "@/components/layout/page-container";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageContainer size="full" aria-busy>
      <div className="mb-5 flex flex-col gap-3">
        <Skeleton className="h-7 w-52" />
        <Skeleton className="h-9 w-full max-w-2xl" />
      </div>
      {/* Mesma regra da agenda: lista por dia abaixo de 64rem de largura útil, 7 colunas acima. */}
      <div className="@container">
        <div className="flex flex-col gap-2 @min-[64rem]:grid @min-[64rem]:grid-cols-7">
          {Array.from({ length: 7 }).map((_, i) => (
            <Skeleton key={i} className="h-10 @min-[64rem]:h-[220px]" />
          ))}
        </div>
      </div>
    </PageContainer>
  );
}
