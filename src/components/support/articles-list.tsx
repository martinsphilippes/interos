"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { BookOpen, Eye, KeyRound, ThumbsUp, X } from "lucide-react";
import type { ArticleRow } from "@/server/support/queries";
import { rankArticles } from "@/server/support/knowledge-search";
import { formatNumber, plural } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { FilterBar, FilterField } from "@/components/ui/filter-bar";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { RelativeTime } from "@/components/ui/relative-time";
import { articleTags } from "./format";
import { filtersQuery, followUrl, matchesArticleSituation, type UrlBacked } from "./filters";

export interface ArticleFilters {
  q: string;
  produto: string;
  modulo: string;
  categoria: string;
  /** "" (todos), "publicado" ou "rascunho" (os cartões do topo abrem "publicado"). */
  situacao: string;
}

export interface ArticlesListProps {
  articles: ArticleRow[];
  products: { id: string; name: string }[];
  categories: string[];
  modules: string[];
  initial: ArticleFilters;
}

/**
 * Lista da base de conhecimento com filtros por produto, módulo e categoria e busca ponderada (título e problema
 * valem mais que palavras-chave, que valem mais que o conteúdo). Filtros ficam na URL (compartilháveis).
 */
export function ArticlesList({ articles, products, categories, modules, initial }: ArticlesListProps) {
  const router = useRouter();
  const pathname = usePathname();
  // Os filtros moram na URL (situação, busca e os demais): a troca aqui aparece na hora e vai para a URL, e os filtros
  // seguem a URL sempre que ela muda (a própria troca ou o clique num cartão do topo). Antes valiam para a ?situacao= com
  // que foram escolhidos, e o cartão que voltava a essa situação (ou a mantinha, tirando a busca) não mudava nada.
  // Digitar na busca não sofre com a ida ao servidor: a URL que volta traz o que já está na tela.
  const url = filtersQuery(initial);
  const [state, setState] = React.useState<UrlBacked<ArticleFilters>>({ url, value: initial });
  const synced = followUrl(state, url, initial);
  if (synced !== state) setState(synced);
  const filters = synced.value;

  const update = (patch: Partial<ArticleFilters>) => {
    const next = { ...filters, ...patch };
    setState({ url, value: next });
    const qs = filtersQuery(next);
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const filtered = React.useMemo(() => {
    const base = articles.filter(
      (a) =>
        matchesArticleSituation(a, filters.situacao) &&
        (!filters.produto || a.productId === filters.produto) &&
        (!filters.modulo || a.module === filters.modulo) &&
        (!filters.categoria || a.category === filters.categoria),
    );
    return filters.q.trim() ? rankArticles(base, filters.q, { mode: "all" }) : base.map((a) => ({ ...a, score: 0 }));
  }, [articles, filters]);

  const active = Boolean(filters.q || filters.produto || filters.modulo || filters.categoria || filters.situacao);
  // A situação só aparece para quem vê rascunhos (para os demais, tudo na lista está publicado).
  const showSituation = Boolean(filters.situacao) || articles.some((a) => !a.published);

  return (
    <div className="flex flex-col gap-3">
      <FilterBar
        className="mb-0"
        actions={
          active ? (
            <Button variant="ghost" size="sm" onClick={() => update({ q: "", produto: "", modulo: "", categoria: "", situacao: "" })}>
              <X /> Limpar filtros
            </Button>
          ) : null
        }
      >
        <FilterField label="Busca" className="min-w-[240px] flex-[2]">
          <SearchInput value={filters.q} onChange={(q) => update({ q })} debounceMs={200} placeholder="Problema, palavra-chave ou título" />
        </FilterField>
        {/* O rótulo acima já diz o campo: "Todos"/"Todas" cabem inteiros mesmo nos campos de 160px do iPad deitado. */}
        <FilterField label="Produto" className="min-w-[180px] flex-1">
          <Select aria-label="Produto" value={filters.produto} onChange={(e) => update({ produto: e.target.value })} placeholder="Todos" options={products.map((p) => ({ value: p.id, label: p.name }))} />
        </FilterField>
        <FilterField label="Módulo" className="min-w-[160px] flex-1">
          <Select aria-label="Módulo" value={filters.modulo} onChange={(e) => update({ modulo: e.target.value })} placeholder="Todos" options={modules.map((m) => ({ value: m, label: m }))} />
        </FilterField>
        <FilterField label="Categoria" className="min-w-[160px] flex-1">
          <Select aria-label="Categoria" value={filters.categoria} onChange={(e) => update({ categoria: e.target.value })} placeholder="Todas" options={categories.map((c) => ({ value: c, label: c }))} />
        </FilterField>
        {showSituation ? (
          <FilterField label="Situação" className="min-w-[160px] flex-1">
            <Select
              aria-label="Situação"
              value={filters.situacao}
              onChange={(e) => update({ situacao: e.target.value })}
              placeholder="Todas"
              options={[
                { value: "publicado", label: "Publicados" },
                { value: "rascunho", label: "Rascunhos" },
              ]}
            />
          </FilterField>
        ) : null}
      </FilterBar>
      <p className="text-xs text-muted" aria-live="polite">
        {plural(filtered.length, "artigo")}
        {filters.q.trim() ? " · ordenados por relevância" : " · mais consultados primeiro"}
      </p>
      {filtered.length === 0 ? (
        <Card>
          <EmptyState
            icon={<BookOpen />}
            title={articles.length === 0 ? "Base de conhecimento vazia" : "Nenhum artigo encontrado"}
            description={articles.length === 0 ? "Crie o primeiro artigo ou gere um a partir de um chamado resolvido." : "Tente outras palavras ou limpe os filtros."}
          />
        </Card>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {filtered.map((a) => (
            <li key={a.id}>
              <Link href={`/suporte/base-de-conhecimento/${a.id}`} className="flex h-full flex-col gap-2 rounded-xl border border-border bg-surface p-4 shadow-card transition-colors hover:border-border-strong hover:bg-surface-hover/60">
                <div className="flex flex-wrap items-center gap-1.5">
                  {/* Produto, módulo e categoria sem repetir o mesmo nome ("TEF TEF TEF" vira "TEF"). */}
                  {articleTags(a).map((t) => (
                    <Badge key={t.kind} variant={t.variant} size="sm" className="max-w-full">
                      <span className="truncate">{t.label}</span>
                    </Badge>
                  ))}
                  {!a.published ? (
                    <Badge variant="warning" size="sm">
                      Rascunho
                    </Badge>
                  ) : null}
                </div>
                <h3 className="font-semibold leading-snug text-foreground">{a.title}</h3>
                {a.problem ? (
                  <p className="line-clamp-2 text-sm text-foreground/90">
                    <span className="text-muted">Problema: </span>
                    {a.problem}
                  </p>
                ) : (
                  <p className="line-clamp-2 text-sm text-muted">{a.excerpt}</p>
                )}
                {a.keywords.length ? (
                  <p className="flex min-w-0 items-center gap-1 text-xs text-muted">
                    <KeyRound className="size-3.5 shrink-0" aria-hidden /> <span className="min-w-0 truncate">{a.keywords.slice(0, 5).join(", ")}</span>
                  </p>
                ) : null}
                <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-xs text-muted">
                  <span>{a.authorName}</span>
                  <span className="inline-flex items-center gap-1" title="Visualizações">
                    <Eye className="size-3.5" /> {formatNumber(a.views)}
                  </span>
                  {a.helpful + a.notHelpful > 0 ? (
                    <span className="inline-flex items-center gap-1" title={`${a.helpful} acharam útil · ${a.notHelpful} não`}>
                      <ThumbsUp className="size-3.5" /> {Math.round((a.helpful / (a.helpful + a.notHelpful)) * 100)}% útil
                    </span>
                  ) : null}
                  <span>
                    atualizado <RelativeTime value={a.updatedAt} />
                  </span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
