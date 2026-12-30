"use client";

import * as React from "react";
import { Check } from "lucide-react";
import { matchesOption, SEARCH_FROM } from "@/lib/option-search";
import { cn } from "@/lib/utils";
import { Input } from "./input";
import { Popover, PopoverAnchor, PopoverContent } from "./popover";

/** Linhas desenhadas de uma vez; o resto aparece digitando. */
const MAX_SHOWN = 100;

interface Choice {
  index: number;
  label: string;
  group?: string;
  disabled: boolean;
}

interface Opened {
  initial: string;
  all: Choice[];
  selected: number;
}

function readChoices(select: HTMLSelectElement): Choice[] {
  return Array.from(select.options).flatMap((o) => {
    // "Selecione…" de campo obrigatório: não é uma escolha.
    if (o.hidden || (o.disabled && !o.value)) return [];
    const group = o.parentElement instanceof HTMLOptGroupElement ? o.parentElement : null;
    return [{ index: o.index, label: o.label, group: group?.label, disabled: o.disabled || Boolean(group?.disabled) }];
  });
}

/** No iPhone e no iPad, devolver o foco ao <select> poderia abrir a lista do sistema por cima. */
const isAppleTouch = () => navigator.maxTouchPoints > 1 && /iPhone|iPad|Mac/.test(navigator.userAgent);

/**
 * <select> que vira combobox quando a lista passa de SEARCH_FROM opções: abre com um campo para digitar parte do nome.
 *
 * O <select> continua na tela (valor, rótulo, `required`, `name` no formulário, estilos); só a abertura muda: um botão
 * transparente recebe o toque e as teclas que abririam a lista abrem a busca. A escolha é gravada no próprio <select> e
 * dispara o `change` de sempre, então quem usa não percebe diferença. Sem JavaScript, fica a lista comum.
 *
 * O elemento pai precisa ser `relative` (o botão cobre o pai). Nas telas, prefira `Select`.
 */
export const SearchableSelect = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(({ children, onKeyDown, ...props }, ref) => {
  const selectRef = React.useRef<HTMLSelectElement>(null);
  React.useImperativeHandle(ref, () => selectRef.current!, []);
  // As opções são lidas do DOM: chegam por `options`, por filhos, em grupos ou de outros componentes.
  const subscribe = React.useCallback((notify: () => void) => {
    const observer = new MutationObserver(notify);
    if (selectRef.current) observer.observe(selectRef.current, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  const searchable = React.useSyncExternalStore(
    subscribe,
    () => Array.from(selectRef.current?.options ?? []).filter((o) => o.value).length > SEARCH_FROM,
    () => false,
  );
  // As opções como estavam ao abrir e o texto inicial da busca (a tecla que abriu, ou vazio); null = fechado.
  const [opened, setOpened] = React.useState<Opened | null>(null);
  const open = (initial: string) => {
    const select = selectRef.current;
    if (select) setOpened({ initial, all: readChoices(select), selected: select.selectedIndex });
  };

  const pick = (index: number) => {
    setOpened(null);
    const select = selectRef.current;
    if (!select || select.selectedIndex === index) return;
    select.selectedIndex = index;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  };

  return (
    <>
      <select
        ref={selectRef}
        {...props}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          if (!searchable || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
          const typed = e.key.length === 1 && e.key !== " ";
          if (!typed && ![" ", "Enter", "ArrowDown", "ArrowUp"].includes(e.key)) return;
          e.preventDefault();
          open(typed ? e.key : "");
        }}
      >
        {children}
      </select>
      {searchable ? (
        <>
          <button type="button" tabIndex={-1} aria-hidden disabled={props.disabled} onClick={() => open("")} className="absolute inset-0 z-[1] cursor-pointer rounded-lg disabled:cursor-not-allowed" />
          {/* `modal`: dentro de uma janela, sem isso a lista não rola. */}
          <Popover modal open={opened !== null} onOpenChange={(next) => !next && setOpened(null)}>
            <PopoverAnchor virtualRef={selectRef as React.RefObject<HTMLSelectElement>} />
            <PopoverContent
              align="start"
              className="w-(--radix-popover-trigger-width) min-w-72 max-w-[calc(100vw-1rem)] p-2"
              onCloseAutoFocus={(e) => {
                e.preventDefault();
                if (!isAppleTouch()) selectRef.current?.focus();
              }}
            >
              {opened ? <Choices {...opened} onPick={pick} /> : null}
            </PopoverContent>
          </Popover>
        </>
      ) : null}
    </>
  );
});
SearchableSelect.displayName = "SearchableSelect";

function Choices({ all, selected, initial, onPick }: Opened & { onPick: (index: number) => void }) {
  const listId = React.useId();
  const [query, setQuery] = React.useState(initial);
  const [active, setActive] = React.useState(() => (initial ? 0 : Math.max(0, all.slice(0, MAX_SHOWN).findIndex((c) => c.index === selected))));
  const found = all.filter((c) => matchesOption(c.label, query));
  const shown = found.slice(0, MAX_SHOWN);

  React.useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
    // Só ao abrir: mostra a escolha atual.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const move = (step: 1 | -1) => {
    let next = active + step;
    while (shown[next]?.disabled) next += step;
    if (!shown[next]) return;
    setActive(next);
    document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: "nearest" });
  };
  const choose = (choice: Choice | undefined) => {
    if (choice && !choice.disabled) onPick(choice.index);
  };
  // No React, eventos do popover sobem até o formulário e o <label> de quem usa o seletor: param aqui.
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  return (
    <div onClick={stop} onChange={stop} onKeyDown={stop}>
      <Input
        role="combobox"
        aria-label="Buscar na lista"
        aria-expanded
        aria-controls={listId}
        aria-activedescendant={shown[active] ? `${listId}-${active}` : undefined}
        autoComplete="off"
        autoFocus
        value={query}
        maxLength={100}
        placeholder="Digite para buscar"
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") move(1);
          else if (e.key === "ArrowUp") move(-1);
          else if (e.key === "Enter") choose(shown[active]);
          else return;
          e.preventDefault();
        }}
      />
      <ul id={listId} role="listbox" aria-label="Opções" className="mt-2 max-h-64 overflow-y-auto scrollbar-thin">
        {shown.map((c, i) => (
          <React.Fragment key={c.index}>
            {c.group && c.group !== shown[i - 1]?.group ? (
              <li role="presentation" className="px-2 pb-1 pt-2 text-xs font-semibold text-muted">
                {c.group}
              </li>
            ) : null}
            <li
              id={`${listId}-${i}`}
              role="option"
              aria-selected={c.index === selected}
              aria-disabled={c.disabled || undefined}
              onClick={() => choose(c)}
              onMouseMove={() => i !== active && !c.disabled && setActive(i)}
              className={cn("flex min-h-11 items-center gap-2 rounded-md px-2 py-1.5 text-sm md:min-h-8", c.disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer", i === active && !c.disabled && "bg-surface-hover")}
            >
              <span className="min-w-0 flex-1 break-words text-foreground">{c.label}</span>
              {c.index === selected ? <Check className="size-4 shrink-0 text-brand" aria-hidden /> : null}
            </li>
          </React.Fragment>
        ))}
        {shown.length === 0 ? <li className="px-2 py-3 text-sm text-muted">Nada encontrado.</li> : null}
        {found.length > shown.length ? <li className="px-2 py-2 text-xs text-muted">Digite para achar os outros {found.length - shown.length}.</li> : null}
      </ul>
    </div>
  );
}
