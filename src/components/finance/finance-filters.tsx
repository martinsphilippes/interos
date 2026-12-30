"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, FilterX, SlidersHorizontal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ClientSelect } from "@/components/portal-contador/client-select";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";

export interface FilterField {
  /** Nome do parâmetro na URL (em português, ex.: "status", "cliente"). */
  param: string;
  label: string;
  options: { value: string; label: string }[];
  /** Rótulo da opção vazia (ex.: "Todos os status"). */
  allLabel: string;
  /** Lista de clientes, que cresce com o uso: vira combobox (digitar parte do nome) no lugar da lista comum. */
  clientSearch?: boolean;
}

export interface FinanceFiltersProps {
  fields: FilterField[];
  /** Parâmetro de busca livre (omitido = sem campo de busca). */
  searchParam?: string;
  searchPlaceholder?: string;
  className?: string;
}

/**
 * Barra de filtros das telas do Financeiro. O estado vive na URL: cada mudança navega (replace) e o
 * servidor recalcula a lista, então links com filtros (drill-down dos cards) funcionam direto.
 * No celular os campos ficam recolhidos atrás do botão "Filtros" (com a contagem dos ativos): empilhados em largura
 * total eles ocupavam a primeira tela e a lista só começava no rodapé. Abertos, cada campo usa a largura toda (o valor
 * escolhido não é cortado). A partir do iPad, todos em linha como antes.
 */
export function FinanceFilters({ fields, searchParam, searchPlaceholder = "Buscar…", className }: FinanceFiltersProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = React.useTransition();
  const [open, setOpen] = React.useState(false);
  const panelId = React.useId();

  const apply = (patch: Record<string, string>) => {
    const next = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const qs = next.toString();
    startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };

  const activeFields = fields.filter((f) => searchParams.get(f.param)).length;
  const active = activeFields > 0 || (searchParam ? Boolean(searchParams.get(searchParam)) : false);
  const clear = () => apply(Object.fromEntries([...fields.map((f) => [f.param, ""]), ...(searchParam ? [[searchParam, ""]] : [])]));

  return (
    <div className={cn("flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center", pending && "opacity-70", className)} aria-busy={pending || undefined}>
      {searchParam ? (
        <SearchInput
          value={searchParams.get(searchParam) ?? ""}
          onChange={(value) => apply({ [searchParam]: value })}
          debounceMs={350}
          placeholder={searchPlaceholder}
          className="md:max-w-[260px]"
          aria-label={searchPlaceholder}
        />
      ) : null}
      {fields.length > 0 ? (
        <div className="flex gap-2 md:hidden">
          <Button variant="outline" className="h-11 flex-1 justify-between" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((o) => !o)}>
            <span className="inline-flex items-center gap-2">
              <SlidersHorizontal /> Filtros
              {activeFields > 0 ? (
                <Badge variant="brand" size="sm">
                  {activeFields}
                  <span className="sr-only"> ativo(s)</span>
                </Badge>
              ) : null}
            </span>
            <ChevronDown className={cn("text-muted transition-transform", open && "rotate-180")} aria-hidden />
          </Button>
          {active ? (
            <Button variant="ghost" className="h-11" onClick={clear}>
              <FilterX /> Limpar
            </Button>
          ) : null}
        </div>
      ) : null}
      {/* No celular, painel recolhível; a partir do iPad o invólucro some (contents) e os campos entram na linha. */}
      <div id={panelId} className={cn("flex-col gap-2 md:contents", open ? "flex" : "hidden")}>
        {fields.map((f) => f.clientSearch ? (
          <ClientSelect
            key={f.param}
            label={f.label}
            placeholder={f.allLabel}
            searchPlaceholder="Digite parte do nome"
            extra={[{ id: "", name: f.allLabel }]}
            // Nome de MEI começa pela raiz do CNPJ ("50.251.389 CAMILA…"): só com os números também acha.
            clients={f.options.map((o) => ({ id: o.value, name: o.label, document: o.label.replace(/\D/g, "") }))}
            value={searchParams.get(f.param) ?? ""}
            onChange={(id) => apply({ [f.param]: id })}
            className="md:max-w-[220px]"
          />
        ) : (
          <Select
            key={f.param}
            aria-label={f.label}
            value={searchParams.get(f.param) ?? ""}
            onChange={(e) => apply({ [f.param]: e.target.value })}
            className="h-11 md:h-auto md:max-w-[220px] [&_select]:h-11 md:[&_select]:h-9"
          >
            <option value="">{f.allLabel}</option>
            {f.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        ))}
      </div>
      {active ? (
        <Button variant="ghost" size="sm" className={cn("h-11 md:h-8", fields.length > 0 && "max-md:hidden")} onClick={clear}>
          <FilterX /> Limpar filtros
        </Button>
      ) : null}
    </div>
  );
}
