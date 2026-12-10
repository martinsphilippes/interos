import Link from "next/link";
import { cn } from "@/lib/utils";
import { ScrollRow } from "@/components/ui/scroll-row";

/**
 * Abas da ficha. As chaves são contrato de URL usado por outros módulos (?aba=suporte, ?aba=timeline…);
 * mudam só os rótulos. "visao" é a padrão (sem ?aba).
 */
export const CLIENT_TABS = [
  { key: "visao", label: "Visão geral" },
  { key: "produtos", label: "Produtos contratados" },
  { key: "financeiro", label: "Financeiro" },
  { key: "suporte", label: "Atendimentos" },
  { key: "tarefas", label: "Tarefas" },
  { key: "timeline", label: "Histórico" },
  { key: "documentos", label: "Documentos" },
  { key: "comercial", label: "Comercial" },
  { key: "implantacao", label: "Implantação" },
  { key: "cs", label: "CS" },
  { key: "erp", label: "Módulos ERP" },
] as const;

export type ClientTab = (typeof CLIENT_TABS)[number]["key"];

export function parseClientTab(raw: string | string[] | undefined): ClientTab {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return CLIENT_TABS.some((t) => t.key === value) ? (value as ClientTab) : "visao";
}

export interface ClientTabsProps {
  clientId: string;
  active: ClientTab;
  /** Contadores exibidos ao lado do rótulo (só quando > 0). */
  counts?: Partial<Record<ClientTab, number>>;
  /** Abas visíveis ao usuário (seções liberadas, calculadas no servidor). Ausente = todas. */
  visible?: readonly ClientTab[];
  className?: string;
}

/**
 * Abas da Ficha 360º controladas pela URL (?aba=), para links diretos entre módulos. A faixa rola de lado com a
 * borda esmaecida quando há mais abas (ScrollRow) e a aba atual sempre fica à vista.
 */
export function ClientTabs({ clientId, active, counts = {}, visible, className }: ClientTabsProps) {
  const tabs = visible ? CLIENT_TABS.filter((t) => visible.includes(t.key)) : CLIENT_TABS;
  return (
    <nav aria-label="Seções da ficha do cliente" className={cn("-mx-4 md:mx-0", className)}>
      <ScrollRow className="border-b border-border px-4 md:px-0">
        <ul className="flex min-w-max items-center gap-1">
          {tabs.map((tab) => {
            const isActive = tab.key === active;
            const count = counts[tab.key];
            return (
              <li key={tab.key}>
                <Link
                  href={tab.key === "visao" ? `/clientes/${clientId}` : `/clientes/${clientId}?aba=${tab.key}`}
                  aria-current={isActive ? "page" : undefined}
                  scroll={false}
                  className={cn(
                    "-mb-px inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-[15px] font-medium transition-colors md:min-h-[44px] md:px-4",
                    isActive ? "border-brand text-brand-fg" : "border-transparent text-muted hover:text-foreground",
                  )}
                >
                  {tab.label}
                  {count ? <span className={cn("rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums leading-none", isActive ? "bg-brand-soft text-brand-fg" : "bg-surface-hover text-muted")}>{count}</span> : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </ScrollRow>
    </nav>
  );
}
