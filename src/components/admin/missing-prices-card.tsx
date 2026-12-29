"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { TriangleAlert } from "lucide-react";
import { paidTodayText } from "@/domain/products/price";
import type { ProductRow } from "@/server/admin/queries";
import { setProductPrices } from "@/server/admin/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { numberToInput, parseNumber } from "./admin-model";
import { FormError } from "./form-error";

interface Typed {
  monthly?: string;
  setup?: string;
}

const COLUMNS = "md:grid md:grid-cols-[minmax(0,1fr)_9rem_9rem] md:items-center md:gap-x-3";

/**
 * Aviso dos produtos à venda sem preço, com os campos para digitar ali mesmo: mensalidade e adesão de um ou de vários
 * produtos, salvos de uma vez. O produto sai da lista quando ganha preço; sem pendência, o aviso não aparece.
 */
export function MissingPricesCard({ products, onOpen }: { products: ProductRow[]; onOpen: (id: string) => void }) {
  const router = useRouter();
  const [typed, setTyped] = React.useState<Record<string, Typed>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const touched = products.filter((p) => typed[p.id]?.monthly?.trim() || typed[p.id]?.setup?.trim());

  const change = (id: string, patch: Typed) => {
    setError(null);
    setTyped((current) => ({ ...current, [id]: { ...current[id], ...patch } }));
  };

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    const items: { id: string; setupPrice: number; monthlyPrice: number }[] = [];
    for (const p of touched) {
      const monthlyPrice = parseNumber(typed[p.id]?.monthly ?? "");
      const setupText = typed[p.id]?.setup?.trim();
      const setupPrice = setupText ? parseNumber(setupText) : p.setupPrice;
      if (!(monthlyPrice > 0)) return setError(`Digite a mensalidade de ${p.name}`);
      if (Number.isNaN(setupPrice)) return setError(`Confira a adesão de ${p.name}`);
      items.push({ id: p.id, setupPrice, monthlyPrice });
    }
    if (items.length === 0) return;
    startTransition(async () => {
      const result = await setProductPrices({ items });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      toast.success(result.data.saved === 1 ? "Preço salvo" : `${result.data.saved} preços salvos`);
      setTyped({});
      router.refresh();
    });
  };

  return (
    <Card className="overflow-hidden border-warning/40">
      <form onSubmit={save} noValidate>
        <div className="flex items-start gap-2.5 bg-warning-soft px-4 py-3 text-warning-fg">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">{products.length === 1 ? "1 produto à venda sem preço" : `${products.length} produtos à venda sem preço`}</h2>
            <p className="text-sm">Vendidos assim, entram a R$ 0,00 na proposta e no contrato. Digite a mensalidade e salve; pode ser um por vez.</p>
          </div>
        </div>
        <div className={`hidden border-b border-border px-4 py-2 text-xs font-medium text-muted ${COLUMNS}`} aria-hidden>
          <span>Produto</span>
          <span>Mensalidade (R$)</span>
          <span>Adesão (R$)</span>
        </div>
        <ul className="max-h-[32rem] divide-y divide-border overflow-y-auto">
          {products.map((p) => (
            <li key={p.id} className={`px-4 py-2.5 ${COLUMNS}`}>
              <div className="min-w-0">
                <button type="button" onClick={() => onOpen(p.id)} className="block max-w-full text-left text-sm font-medium break-words hover:underline">
                  {p.name}
                </button>
                <p className="text-xs text-muted">
                  {p.code ? <span className="font-mono">{p.code} · </span> : null}
                  {paidTodayText(p.paidToday)}
                </p>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 md:mt-0 md:contents">
                <PriceField label="Mensalidade" name={p.name} value={typed[p.id]?.monthly ?? ""} onChange={(monthly) => change(p.id, { monthly })} disabled={pending} />
                <PriceField label="Adesão" name={p.name} value={typed[p.id]?.setup ?? numberToInput(p.setupPrice)} onChange={(setup) => change(p.id, { setup })} disabled={pending} />
              </div>
            </li>
          ))}
        </ul>
        <div className="flex flex-col gap-2 border-t border-border px-4 py-3">
          <FormError message={error} />
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted">Não tem mensalidade? Toque no nome do produto e troque o tipo de cobrança para Único.</p>
            <Button type="submit" loading={pending} disabled={touched.length === 0} className="shrink-0">
              {touched.length > 1 ? `Salvar ${touched.length} preços` : "Salvar preço"}
            </Button>
          </div>
        </div>
      </form>
    </Card>
  );
}

/** Campo de valor: rótulo à vista no celular; no resto, o título da coluna já diz o que é. */
function PriceField({ label, name, value, onChange, disabled }: { label: string; name: string; value: string; onChange: (value: string) => void; disabled: boolean }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-xs text-muted md:sr-only">
        {label} (R$)<span className="sr-only"> de {name}</span>
      </span>
      <Input type="number" inputMode="decimal" min={0} step="0.01" placeholder="0,00" value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} className="h-10 text-right tabular-nums md:h-9" />
    </label>
  );
}
