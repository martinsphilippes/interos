"use client";

import * as React from "react";
import Link from "next/link";
import { Check, Clock, Minus, Plus, Target } from "lucide-react";
import type { UpsellMatrix as Matrix } from "@/server/cs/queries";
import { generateUpsell } from "@/server/cs/actions";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Pagination } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { HealthIndicator } from "./cs-bits";
import { useCsAction, useCsUrl } from "./use-cs";

const LEGEND = [
  { icon: <Check className="size-3.5 text-success" />, label: "Contratado" },
  { icon: <Clock className="size-3.5 text-warning" />, label: "Em implantação" },
  { icon: <Target className="size-3.5 text-info" />, label: "Oportunidade aberta" },
  { icon: <Plus className="size-3.5 text-muted" />, label: "Disponível: gerar oportunidade" },
];
const LEGEND_READ_ONLY = [...LEGEND.slice(0, 3), { icon: <Minus className="size-3.5 text-muted" />, label: "Disponível (não contratado)" }];

/**
 * Bordas da matriz que rola de lado: `data-more` quando há colunas de produto escondidas à direita (a borda direita
 * esmaece) e `data-scrolled` depois de rolar (a coluna fixa do cliente ganha sombra). Atributos próprios, e não os
 * da Table, porque o esmaecimento da esquerda apagaria a coluna fixa. Escrito direto no elemento: rolar não
 * re-renderiza a matriz.
 */
function useMatrixEdges(ref: React.RefObject<HTMLDivElement | null>, active: boolean) {
  React.useEffect(() => {
    const el = ref.current;
    if (!el || !active) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const max = el.scrollWidth - el.clientWidth;
        el.toggleAttribute("data-more", max > 1 && el.scrollLeft < max - 1);
        el.toggleAttribute("data-scrolled", max > 1 && el.scrollLeft > 1);
      });
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const resize = new ResizeObserver(update);
    resize.observe(el);
    if (el.firstElementChild) resize.observe(el.firstElementChild);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", update);
      resize.disconnect();
    };
  }, [ref, active]);
}

/** Sombra da coluna fixa do cliente quando há produtos rolados por baixo dela. */
const stickyShadow = "group-data-[scrolled]/matrix:shadow-[12px_0_12px_-10px_rgb(0_0_0/0.65)]";

/**
 * Matriz cliente × produto da carteira; células disponíveis geram oportunidade de upsell/cross-sell. Sem
 * `canGenerate` (capacidade do servidor) a matriz é somente leitura: a célula disponível só indica o produto.
 *
 * Os nomes dos produtos aparecem inteiros (quebram entre palavras, em até duas ou três linhas); quando a tela não
 * comporta todas as colunas, a matriz rola de lado com o cliente fixo à esquerda e a borda direita esmaecida.
 *
 * O servidor manda uma página de clientes por vez; a busca e o filtro de produto (uma coluna só) ficam na URL.
 */
export function UpsellMatrixView({ data, canGenerate = true, clientLink = true }: { data: Pick<Matrix, "products" | "rows" | "catalog" | "filters" | "page" | "pageSize" | "total">; canGenerate?: boolean; clientLink?: boolean }) {
  const { pending, run } = useCsAction();
  const { navigate } = useCsUrl();
  const [selected, setSelected] = React.useState<{ clientId: string; tradeName: string; productId: string; productName: string; monthly: number; setup: number; missingPrice: boolean } | null>(null);
  const [need, setNeed] = React.useState("");
  const id = React.useId();
  const scroller = React.useRef<HTMLDivElement>(null);
  useMatrixEdges(scroller, data.rows.length > 0);

  const filters = (
    <div className="flex flex-col gap-2 px-4 pt-3 sm:flex-row">
      <SearchInput size="sm" value={data.filters.q ?? ""} onChange={(q) => navigate({ q, pagina: null }, { replace: true })} debounceMs={400} placeholder="Buscar cliente…" aria-label="Buscar cliente" className="sm:w-56" />
      <Select
        aria-label="Produto"
        size="sm"
        className="sm:w-72"
        value={data.filters.productId ?? ""}
        onChange={(e) => navigate({ produto: e.target.value, pagina: null })}
        options={[{ value: "", label: "Produto: todos" }, ...data.catalog.map((p) => ({ value: p.id, label: p.name }))]}
      />
    </div>
  );

  if (data.rows.length === 0)
    return (
      <>
        {data.filters.q ? filters : null}
        <p className="p-6 text-center text-sm text-muted">{data.filters.q ? "Nenhum cliente encontrado." : "Nenhum cliente na carteira selecionada."}</p>
      </>
    );

  return (
    <>
      {filters}
      <div className="flex flex-wrap gap-x-4 gap-y-1 px-4 pt-3 text-xs text-muted">
        {(canGenerate ? LEGEND : LEGEND_READ_ONLY).map((l) => (
          <span key={l.label} className="inline-flex items-center gap-1">
            {l.icon} {l.label}
          </span>
        ))}
      </div>
      <div
        ref={scroller}
        className="group/matrix relative mt-2 w-full overflow-x-auto overscroll-x-contain scrollbar-thin data-[more]:[mask-image:linear-gradient(to_right,#000_calc(100%-2.5rem),transparent)]"
      >
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th scope="col" className={cn("sticky left-0 z-10 min-w-[9rem] border-b border-border bg-surface-muted px-4 py-2 text-left align-bottom text-xs font-semibold uppercase tracking-wide text-muted", stickyShadow)}>
                Cliente
              </th>
              {data.products.map((p) => (
                <th key={p.id} scope="col" title={p.name} className="min-w-[3rem] border-b border-border bg-surface-muted px-1 py-2 text-center align-bottom text-[11px] font-semibold leading-tight text-muted">
                  {p.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.clientId} className="hover:bg-surface-muted/60">
                <th scope="row" className={cn("sticky left-0 z-10 min-w-[9rem] border-b border-border bg-surface px-4 py-1.5 text-left font-normal", stickyShadow)}>
                  {clientLink ? (
                    <Link href={`/clientes/${r.clientId}?aba=produtos`} className="line-clamp-2 break-words font-medium leading-snug hover:underline" title={r.tradeName}>
                      {r.tradeName}
                    </Link>
                  ) : (
                    <span className="line-clamp-2 break-words font-medium leading-snug" title={r.tradeName}>
                      {r.tradeName}
                    </span>
                  )}
                  <HealthIndicator score={r.healthScore} level={r.healthLevel} className="text-xs" />
                </th>
                {data.products.map((p) => {
                  const state = r.cells[p.id];
                  return (
                    <td key={p.id} className="border-b border-border px-0.5 py-1 text-center">
                      {state === "contratado" ? (
                        <Check className="mx-auto size-4 text-success" aria-label="Contratado" />
                      ) : state === "em_implantacao" ? (
                        <Clock className="mx-auto size-4 text-warning" aria-label="Em implantação" />
                      ) : state === "oportunidade" ? (
                        <Target className="mx-auto size-4 text-info" aria-label="Oportunidade aberta" />
                      ) : !canGenerate ? (
                        <Minus className="mx-auto size-4 text-muted-light" aria-label="Disponível (não contratado)" />
                      ) : (
                        <button
                          type="button"
                          className={cn("mx-auto inline-flex size-9 items-center justify-center rounded-md text-muted-light transition-colors hover:bg-brand-soft hover:text-brand-fg md:size-7")}
                          aria-label={`Gerar oportunidade de ${p.name} para ${r.tradeName}`}
                          title={`Gerar oportunidade de ${p.name}`}
                          onClick={() => setSelected({ clientId: r.clientId, tradeName: r.tradeName, productId: p.id, productName: p.name, monthly: p.monthlyPrice, setup: p.setupPrice, missingPrice: p.missingPrice })}
                        >
                          <Plus className="size-4" />
                        </button>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.total > data.pageSize ? (
        <Pagination className="px-4 py-3" page={data.page} pageSize={data.pageSize} total={data.total} onPageChange={(page) => navigate({ pagina: page > 1 ? String(page) : null })} />
      ) : null}

      <Dialog open={Boolean(selected)} onOpenChange={(o) => !pending && !o && setSelected(null)}>
        <DialogContent size="sm">
          {selected ? (
            <form
              className="contents"
              onSubmit={async (e) => {
                e.preventDefault();
                const ok = await run(() => generateUpsell({ clientId: selected.clientId, productId: selected.productId, need }), (d) => `Oportunidade de ${d.kind === "upsell" ? "upsell" : "cross-sell"} criada e enviada ao vendedor`);
                if (ok) {
                  setNeed("");
                  setSelected(null);
                }
              }}
            >
              <DialogHeader>
                <DialogTitle>Gerar oportunidade</DialogTitle>
                <DialogDescription>
                  {selected.productName} para {selected.tradeName} · {selected.missingPrice ? "sem preço no cadastro" : `tabela ${formatCurrency(selected.monthly)}/mês`}{selected.setup > 0 ? ` + adesão ${formatCurrency(selected.setup)}` : ""}. O vendedor responsável é notificado.
                </DialogDescription>
              </DialogHeader>
              <DialogBody>
                <FormField label="Necessidade identificada" htmlFor={`${id}-need`} hint="O que o cliente precisa e como o produto ajuda (vai para a oportunidade).">
                  <Textarea id={`${id}-need`} value={need} onChange={(e) => setNeed(e.target.value)} className="min-h-[72px]" />
                </FormField>
              </DialogBody>
              <DialogFooter>
                <Button variant="outline" onClick={() => setSelected(null)} disabled={pending}>
                  Cancelar
                </Button>
                <Button type="submit" loading={pending}>
                  Gerar oportunidade
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
