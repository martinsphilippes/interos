"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Check, ChevronDown } from "lucide-react";
import { plain } from "@/domain/partners/office-clients";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export interface ClientSelectOption {
  id: string;
  name: string;
  /** Só números: a busca também acha pelo CNPJ ou CPF. */
  document?: string;
  inactive?: boolean;
}

export interface ClientSelectProps {
  clients: readonly ClientSelectOption[];
  value: string;
  onChange: (id: string) => void;
  /** Nome do campo para leitor de tela. */
  label: string;
  /** O que aparece sem nada escolhido. */
  placeholder: string;
  /** Dica do campo de busca; troque quando a lista não traz o CNPJ. */
  searchPlaceholder?: string;
  /** Opções antes dos clientes (ex.: "Do escritório", "Todos os clientes"). */
  extra?: readonly ClientSelectOption[];
  invalid?: boolean;
  disabled?: boolean;
  className?: string;
}

/** Linhas desenhadas: com mais que isso, digitar é mais rápido que rolar. */
const MAX_SHOWN = 50;

/** Escolha de um cliente digitando parte do nome ou do CNPJ: serve para bases de milhares. */
export function ClientSelect({ clients, value, onChange, label, placeholder, searchPlaceholder = "Nome ou CNPJ", extra = [], invalid, disabled, className }: ClientSelectProps) {
  const [open, setOpen] = React.useState(false);
  const chosen = [...extra, ...clients].find((c) => c.id === value);
  return (
    // `modal`: dentro de uma janela, sem isso a lista não rola.
    <Popover modal open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={`${label}: ${chosen?.name ?? placeholder}`}
          className={cn(
            "flex h-11 w-full min-w-0 items-center justify-between gap-2 rounded-lg border bg-surface-muted pl-3 pr-2.5 text-left text-sm transition-colors hover:border-muted-light/60 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25 disabled:cursor-not-allowed disabled:opacity-70 md:h-9",
            invalid ? "border-danger" : "border-border-strong",
            className,
          )}
        >
          <span className={cn("truncate", chosen ? "text-foreground" : "text-muted")}>{chosen?.name ?? placeholder}</span>
          <ChevronDown className="size-4 shrink-0 text-muted" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-72 p-2">
        <Options
          clients={clients}
          extra={extra}
          value={value}
          label={label}
          searchPlaceholder={searchPlaceholder}
          onPick={(id) => {
            setOpen(false);
            if (id !== value) onChange(id);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function Options({ clients, extra, value, label, searchPlaceholder, onPick }: { clients: readonly ClientSelectOption[]; extra: readonly ClientSelectOption[]; value: string; label: string; searchPlaceholder: string; onPick: (id: string) => void }) {
  const [q, setQ] = React.useState("");
  const [active, setActive] = React.useState(0);
  const listId = React.useId();
  const found = React.useMemo(() => {
    const text = plain(q);
    const digits = q.replace(/\D/g, "");
    if (!text) return [...extra, ...clients];
    return [...extra, ...clients].filter((c) => plain(c.name).includes(text) || (digits.length >= 3 && c.document?.includes(digits)));
  }, [q, clients, extra]);
  const shown = found.slice(0, MAX_SHOWN);
  const move = (to: number) => {
    const next = Math.max(0, Math.min(shown.length - 1, to));
    setActive(next);
    document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: "nearest" });
  };
  return (
    <>
      <Input
        role="combobox"
        aria-label={`Buscar: ${label}`}
        aria-expanded
        aria-controls={listId}
        aria-activedescendant={shown[active] ? `${listId}-${active}` : undefined}
        autoComplete="off"
        autoFocus
        value={q}
        maxLength={100}
        placeholder={searchPlaceholder}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") move(active + 1);
          else if (e.key === "ArrowUp") move(active - 1);
          else if (e.key === "Enter") {
            if (shown[active]) onPick(shown[active].id);
          } else return;
          e.preventDefault();
        }}
      />
      <ul id={listId} role="listbox" aria-label={label} className="mt-2 max-h-64 overflow-y-auto scrollbar-thin">
        {shown.map((c, i) => (
          <li
            key={c.id}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={c.id === value}
            onClick={() => onPick(c.id)}
            onMouseMove={() => i !== active && setActive(i)}
            className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm md:min-h-8", i === active && "bg-surface-hover")}
          >
            <span className="min-w-0 flex-1 truncate text-foreground">{c.name}</span>
            {c.inactive ? <span className="text-xs text-muted">inativo</span> : null}
            {c.id === value ? <Check className="size-4 shrink-0 text-brand" aria-hidden /> : null}
          </li>
        ))}
        {shown.length === 0 ? <li className="px-2 py-3 text-sm text-muted">Nenhum cliente encontrado.</li> : null}
        {found.length > shown.length ? <li className="px-2 py-2 text-xs text-muted">Digite para achar os outros {found.length - shown.length}.</li> : null}
      </ul>
    </>
  );
}

/** O mesmo, como filtro da tela: a escolha vai para a URL. */
export function UrlClientSelect({ param, clear = [], ...props }: Omit<ClientSelectProps, "onChange"> & { param: string; clear?: readonly string[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return (
    <ClientSelect
      {...props}
      onChange={(id) => {
        const next = new URLSearchParams(params.toString());
        if (id) next.set(param, id);
        else next.delete(param);
        for (const c of clear) next.delete(c);
        const query = next.toString();
        router.push(query ? `${pathname}?${query}` : pathname);
      }}
    />
  );
}
