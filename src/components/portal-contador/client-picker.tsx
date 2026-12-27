"use client";

import * as React from "react";
import { NO_REGIME, TAX_REGIMES, TAX_REGIME_LABELS, plain, type TaxRegime } from "@/domain/partners/office-clients";
import { formatNumber } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";

export interface PickerClient {
  id: string;
  name: string;
  taxRegime?: TaxRegime;
}

/** Linhas desenhadas de uma vez: com mais que isso, a busca é mais rápida que rolar. */
const MAX_SHOWN = 200;

/** Escolha de vários clientes: busca, regime e "marcar todos" do que está filtrado. */
export function ClientPicker({ clients, selected, onChange, hintOf }: { clients: readonly PickerClient[]; selected: ReadonlySet<string>; onChange: (next: Set<string>) => void; hintOf?: (client: PickerClient) => string | undefined }) {
  const [q, setQ] = React.useState("");
  const [regime, setRegime] = React.useState("");
  const found = React.useMemo(() => {
    const text = plain(q);
    return clients.filter((c) => (!text || plain(c.name).includes(text)) && (!regime || (regime === NO_REGIME ? !c.taxRegime : c.taxRegime === regime)));
  }, [clients, q, regime]);
  const marked = found.filter((c) => selected.has(c.id)).length;
  const setAll = (on: boolean) => {
    const next = new Set(selected);
    for (const c of found) next[on ? "add" : "delete"](c.id);
    onChange(next);
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-2 sm:flex-row">
        <SearchInput value={q} onChange={setQ} placeholder="Buscar cliente" aria-label="Buscar cliente" maxLength={100} />
        <Select value={regime} onChange={(e) => setRegime(e.target.value)} aria-label="Regime tributário" className="shrink-0 sm:w-52" options={[{ value: "", label: "Todos os regimes" }, ...TAX_REGIMES.map((r) => ({ value: r, label: TAX_REGIME_LABELS[r] })), { value: NO_REGIME, label: "Sem regime" }]} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
        <span aria-live="polite">{selected.size === 1 ? "1 cliente marcado" : `${formatNumber(selected.size)} clientes marcados`}</span>
        {found.length ? (
          <Button type="button" size="sm" variant="ghost" onClick={() => setAll(marked < found.length)}>
            {marked < found.length ? `Marcar ${found.length === clients.length ? "todos" : "os filtrados"} (${formatNumber(found.length)})` : "Desmarcar"}
          </Button>
        ) : null}
      </div>
      <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-surface scrollbar-thin" aria-label="Clientes">
        {found.slice(0, MAX_SHOWN).map((c) => (
          <li key={c.id} className="px-3 md:py-2">
            <Checkbox
              checked={selected.has(c.id)}
              onCheckedChange={(on) => {
                const next = new Set(selected);
                next[on === true ? "add" : "delete"](c.id);
                onChange(next);
              }}
              label={c.name}
              description={hintOf?.(c) ?? (c.taxRegime ? TAX_REGIME_LABELS[c.taxRegime] : "Regime não informado")}
            />
          </li>
        ))}
        {found.length === 0 ? <li className="p-4 text-center text-sm text-muted">Nenhum cliente encontrado.</li> : null}
      </ul>
      {found.length > MAX_SHOWN ? <p className="text-xs text-muted">Mostrando {MAX_SHOWN} de {formatNumber(found.length)}. Use a busca para achar os outros.</p> : null}
    </div>
  );
}
