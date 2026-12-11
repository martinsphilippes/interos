"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { CURRENT_WAVE, type NavSection, type ShellLink } from "@/domain/constants";
import { Tooltip } from "@/components/ui/tooltip";
import { NavIcon } from "./nav-icon";
import { InterosLogo } from "./logo";
import { UserMenu, type ShellUser } from "./user-menu";
import { cn } from "@/lib/utils";

export { InterosLogo, InterosMark } from "./logo";

/**
 * Item ativo = o href mais longo que é prefixo do pathname (evita "Visão Geral" /marketing
 * acender junto com /marketing/leads).
 */
export function resolveActiveHref(pathname: string, hrefs: string[]): string | null {
  let best: string | null = null;
  for (const href of hrefs) {
    const match = pathname === href || pathname.startsWith(`${href}/`);
    if (match && (best === null || href.length > best.length)) best = href;
  }
  return best;
}

const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? "0.1.0";

/* Seções recolhidas pelo usuário, em localStorage, expostas como store externa (sem setState em effect). */
const SECTIONS_KEY = "interos.sidebar.sections";
const sectionListeners = new Set<() => void>();
function subscribeSections(listener: () => void) {
  sectionListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    sectionListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
function readSections(): string {
  try {
    return window.localStorage.getItem(SECTIONS_KEY) ?? "";
  } catch {
    return "";
  }
}
function writeSections(keys: string[]) {
  try {
    window.localStorage.setItem(SECTIONS_KEY, keys.join(","));
  } catch {
    /* localStorage indisponível: a preferência não persiste */
  }
  sectionListeners.forEach((listener) => listener());
}

export interface SidebarProps {
  user: ShellUser;
  sections: NavSection[];
  /** Atalhos do menu do usuário (drawer), já filtrados no servidor. */
  userLinks?: ShellLink[];
  /** "desktop": fixa, colapsável · "drawer": conteúdo do menu mobile. */
  variant?: "desktop" | "drawer";
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  /**
   * Antes da hidratação (e sem preferência salva) o servidor não sabe a largura da tela: com `tabletRail`, o CSS já
   * mostra a versão recolhida entre 768 e 1023px (iPad em pé), sem pulo de layout quando o cliente assume.
   */
  tabletRail?: boolean;
  /** Texto do botão de recolher quando ele abre o menu completo por cima (iPad em pé). */
  expandLabel?: string;
  /** Chamado ao clicar em um item (fecha o drawer no mobile). */
  onNavigate?: () => void;
  className?: string;
}

/**
 * Sidebar escura: logo com o botão de recolher (topo; Ctrl+B), seções recolhíveis, item ativo em laranja, marca Intercert e
 * versão no rodapé. A seção do item ativo abre sozinha a cada navegação (o item atual nunca fica escondido sem o
 * usuário pedir), mas também pode ser recolhida pela seta; recolhida, o título fica destacado.
 */
export function Sidebar({ user, sections, userLinks = [], variant = "desktop", collapsed = false, tabletRail = false, expandLabel, onToggleCollapsed, onNavigate, className }: SidebarProps) {
  const pathname = usePathname();
  const isCollapsed = variant === "desktop" && collapsed;
  // Versão recolhida só por CSS no iPad em pé (antes da hidratação): esconde textos e centraliza os ícones.
  const rail = variant === "desktop" && !isCollapsed && tabletRail;
  const toggleLabel = expandLabel ?? (isCollapsed ? "Expandir menu" : "Recolher menu");
  const allHrefs = React.useMemo(() => sections.flatMap((s) => s.items.map((i) => i.href)), [sections]);
  const activeHref = resolveActiveHref(pathname, allHrefs);
  const closedRaw = React.useSyncExternalStore(subscribeSections, readSections, () => "");
  const closed = React.useMemo(() => new Set(closedRaw.split(",").filter(Boolean)), [closedRaw]);

  // Seção do item ativo recolhida pelo usuário NESTA rota: a preferência não vai para o localStorage e se desfaz ao
  // navegar, para a seção da tela atual voltar a abrir sozinha.
  const [activeClosed, setActiveClosed] = React.useState<{ key: string; path: string } | null>(null);
  const isActiveClosed = (key: string) => activeClosed?.key === key && activeClosed.path === pathname;

  const toggleSection = (key: string, hasActive: boolean) => {
    if (hasActive) {
      setActiveClosed(isActiveClosed(key) ? null : { key, path: pathname });
      return;
    }
    const next = new Set(closed);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    writeSections([...next]);
  };

  return (
    <aside
      data-collapsed={isCollapsed || undefined}
      className={cn(
        "flex h-dvh flex-col bg-sidebar text-sidebar-fg",
        variant === "desktop" && "fixed inset-y-0 left-0 z-40 border-r border-sidebar-border transition-[width] duration-200",
        variant === "desktop" && (isCollapsed ? "w-sidebar-collapsed" : rail ? "w-sidebar-collapsed lg:w-sidebar" : "w-sidebar"),
        variant === "drawer" && "w-sidebar",
        className,
      )}
    >
      {/* Cabeçalho: logo e o botão de recolher/expandir o menu (Ctrl+B) */}
      <div
        className={cn(
          "flex h-topbar shrink-0 items-center border-b border-sidebar-border",
          isCollapsed ? "justify-center px-0" : "justify-between gap-2 pl-5 pr-3",
          rail && "max-lg:justify-center max-lg:px-0",
        )}
      >
        {isCollapsed ? null : (
          <Link href="/meu-dia" onClick={onNavigate} className={cn("rounded-md focus-visible:outline-brand", rail && "max-lg:hidden")} aria-label="INTEROS · ir para Meu Dia">
            <InterosLogo collapsed={false} />
          </Link>
        )}
        {variant === "desktop" ? (
          <Tooltip content={expandLabel ?? (isCollapsed ? "Expandir menu (Ctrl+B)" : "Recolher menu (Ctrl+B)")} side="right">
            <button
              type="button"
              onClick={onToggleCollapsed}
              aria-label={toggleLabel}
              aria-expanded={expandLabel ? undefined : !isCollapsed}
              aria-haspopup={expandLabel ? "dialog" : undefined}
              className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-sidebar-muted transition-colors hover:bg-sidebar-hover hover:text-white"
            >
              {isCollapsed ? <PanelLeftOpen className="size-[18px]" /> : <PanelLeftClose className="size-[18px]" />}
            </button>
          </Tooltip>
        ) : null}
      </div>

      {/* Navegação */}
      <nav aria-label="Menu principal" className="flex-1 overflow-y-auto overflow-x-hidden py-3 scrollbar-none">
        {sections.map((section, index) => {
          const hasActive = section.items.some((i) => i.href === activeHref);
          const open = isCollapsed || (hasActive ? !isActiveClosed(section.key) : !closed.has(section.key));
          const listId = `nav-section-${section.key}`;
          return (
            <div key={section.key} className={cn("px-3", index > 0 && "mt-2")}>
              {isCollapsed ? (
                index > 0 ? <div className="mx-2 mb-2 h-px bg-sidebar-border" aria-hidden /> : null
              ) : (
                <button
                  type="button"
                  onClick={() => toggleSection(section.key, hasActive)}
                  aria-expanded={open}
                  aria-controls={listId}
                  className={cn(
                    "flex h-8 w-full items-center justify-between rounded-md px-3 text-[11px] font-semibold uppercase tracking-[0.08em] transition-colors hover:text-sidebar-fg",
                    hasActive && !open ? "text-sidebar-active" : "text-sidebar-muted",
                    rail && "max-lg:hidden",
                  )}
                >
                  {section.label}
                  <ChevronDown className={cn("size-3.5 transition-transform", !open && "-rotate-90")} aria-hidden />
                </button>
              )}
              {open ? (
                <ul id={listId} className="flex flex-col gap-0.5">
                  {section.items.map((item) => {
                    const active = item.href === activeHref;
                    const soon = (item.wave ?? 1) > CURRENT_WAVE;
                    const tooltip = isCollapsed ? (soon ? `${item.label} · em breve (onda ${item.wave})` : item.label) : soon ? `Em breve · onda ${item.wave}` : null;
                    const link = (
                      <Link
                        href={item.href}
                        onClick={onNavigate}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "group/item flex min-h-[44px] items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors md:min-h-10",
                          active ? "bg-sidebar-active text-sidebar-active-fg shadow-brand" : "text-sidebar-fg hover:bg-sidebar-hover hover:text-white",
                          isCollapsed && "justify-center px-0",
                          rail && "max-lg:justify-center max-lg:px-0",
                        )}
                      >
                        <NavIcon name={item.icon} className={cn("size-[18px] shrink-0", active ? "text-white" : "text-sidebar-muted group-hover/item:text-white")} />
                        {isCollapsed ? (
                          <span className="sr-only">{item.label}</span>
                        ) : (
                          <span className={cn("flex-1 truncate", rail && "max-lg:sr-only")}>{item.label}</span>
                        )}
                        {!isCollapsed && soon ? (
                          <span className={cn("size-1.5 shrink-0 rounded-full", active ? "bg-white/70" : "bg-sidebar-muted", rail && "max-lg:hidden")} aria-label={`Em breve (onda ${item.wave})`} />
                        ) : null}
                      </Link>
                    );
                    return (
                      <li key={item.href}>
                        {tooltip ? (
                          <Tooltip content={tooltip} side="right">
                            {link}
                          </Tooltip>
                        ) : (
                          link
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          );
        })}
      </nav>

      {/* Rodapé: marca e versão (desktop expandida) · usuário (drawer mobile) */}
      {isCollapsed ? null : (
      <div className={cn("shrink-0 border-t border-sidebar-border p-3", variant === "drawer" && "pb-[calc(0.75rem+env(safe-area-inset-bottom))]", rail && "max-lg:hidden")}>
        {variant === "drawer" ? <UserMenu user={user} links={userLinks} variant="sidebar" /> : null}
        {variant === "desktop" ? (
          <>
            {!isCollapsed ? (
              <div className="px-3 pt-1">
                <p className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-bold tracking-[0.14em] text-white">
                    INTER<span className="text-brand">CERT</span>
                  </span>
                  <span className="text-[11px] tabular-nums text-sidebar-muted">Versão {APP_VERSION}</span>
                </p>
                <p className="mt-0.5 text-[11px] leading-snug text-sidebar-muted">Sistemas inteligentes para o seu negócio</p>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
      )}
    </aside>
  );
}
