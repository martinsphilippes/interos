"use client";

/** Busca e páginas na URL: a tela volta igual pelo link e pelo botão de voltar. */
import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Pagination } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";

export function UrlSearch({ value, label, className }: { value: string; label: string; className?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const search = (q: string) => {
    const next = new URLSearchParams(params.toString());
    if (q.trim()) next.set("q", q.trim());
    else next.delete("q");
    next.delete("pagina");
    router.replace(`${pathname}?${next}`, { scroll: false });
  };
  return <SearchInput value={value} onChange={search} debounceMs={350} placeholder={label} aria-label={label} maxLength={100} className={className} />;
}

/** `scroll={false}`: a lista é só uma parte da tela, e o resto não pode sair do lugar. */
export function UrlPagination({ page, pageSize, total, scroll, className = "mt-3" }: { page: number; pageSize: number; total: number; scroll?: boolean; className?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = React.useTransition();
  if (total <= pageSize) return null;
  const goTo = (next: number) => {
    const query = new URLSearchParams(params.toString());
    if (next > 1) query.set("pagina", String(next));
    else query.delete("pagina");
    startTransition(() => router.push(`${pathname}?${query}`, { scroll }));
  };
  return <Pagination page={page} pageSize={pageSize} total={total} onPageChange={goTo} busy={pending} className={className} />;
}
