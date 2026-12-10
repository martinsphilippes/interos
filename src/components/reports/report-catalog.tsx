import Link from "next/link";
import { ChevronRight, FileBarChart2, ListOrdered } from "lucide-react";
import { REPORT_GROUP_LABELS, type ReportDefinition, type ReportKey } from "@/server/reports/definitions";
import { ScrollRow } from "@/components/ui/scroll-row";
import { cn } from "@/lib/utils";

/**
 * Catálogo de relatórios acessíveis, agrupado em departamentais e operacionais. Até 1536px ele fica acima do relatório
 * (a prévia ganha a largura toda): no celular e no iPad cada grupo é uma faixa de etiquetas que rola de lado (borda
 * esmaecida e o relatório aberto sempre à vista); no computador as etiquetas quebram linha. Em telas largas vira a
 * coluna lateral com a descrição de cada relatório.
 */
export function ReportCatalog({ reports, selected }: { reports: ReportDefinition[]; selected: ReportKey }) {
  const groups = (["departamental", "operacional"] as const).map((g) => ({ group: g, items: reports.filter((r) => r.group === g) })).filter((g) => g.items.length > 0);
  return (
    <nav aria-label="Catálogo de relatórios" className="flex flex-col gap-3 2xl:gap-4">
      {groups.map(({ group, items }) => (
        <div key={group}>
          <p className="label-caps mb-1.5 flex items-center gap-1.5 [&_svg]:size-3.5">
            {group === "departamental" ? <FileBarChart2 aria-hidden /> : <ListOrdered aria-hidden />} {REPORT_GROUP_LABELS[group]}
          </p>
          <ScrollRow role="list" className="-mx-4 gap-1.5 px-4 md:mx-0 md:px-0 xl:flex-wrap xl:overflow-visible 2xl:flex-col">
            {items.map((r) => {
              const active = r.key === selected;
              return (
                <div role="listitem" key={r.key} className="shrink-0">
                  <Link
                    href={`/gestao/relatorios?tipo=${r.key}`}
                    aria-current={active ? "page" : undefined}
                    title={r.description}
                    className={cn(
                      "flex min-h-[44px] items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm transition-colors xl:min-h-9 xl:py-1.5 2xl:min-h-[44px] 2xl:py-2",
                      active ? "border-brand bg-brand-soft font-medium text-brand-fg" : "border-border bg-surface text-foreground hover:border-border-strong hover:bg-surface-muted",
                    )}
                  >
                    <span className="flex flex-col leading-tight">
                      <span className="whitespace-nowrap 2xl:whitespace-normal">{r.title}</span>
                      <span className="hidden text-xs font-normal text-muted 2xl:mt-0.5 2xl:line-clamp-2">{r.description}</span>
                    </span>
                    <ChevronRight className="hidden size-4 shrink-0 text-muted-light 2xl:block" aria-hidden />
                  </Link>
                </div>
              );
            })}
          </ScrollRow>
        </div>
      ))}
    </nav>
  );
}
