"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import type { NavItem, NavSection, QuickAction } from "@/domain/constants";
import { AccessProvider } from "@/components/auth/access-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Sidebar } from "./sidebar";
import { TopBar } from "./top-bar";
import { MobileNav } from "./mobile-nav";
import type { ShellLinks, ShellUser } from "./user-menu";
import { cn } from "@/lib/utils";
import { Softphone } from "@/components/telephony/softphone";
import { FocusBar, useFocusMode } from "./focus-mode";
import { NotificationsBell } from "./notifications-bell";
import { PresenceSelect } from "./presence-select";

export type { ShellLinks, ShellUser } from "./user-menu";

const COLLAPSED_KEY = "interos.sidebar.collapsed";

/* Preferência "sidebar recolhida" em localStorage, exposta como store externa (sem setState em effect). */
const collapsedListeners = new Set<() => void>();
function subscribeCollapsed(listener: () => void) {
  collapsedListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    collapsedListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}
function writeCollapsed(value: boolean) {
  try {
    window.localStorage.setItem(COLLAPSED_KEY, value ? "1" : "0");
  } catch {
    /* localStorage indisponível: a preferência não persiste */
  }
  collapsedListeners.forEach((listener) => listener());
}

/*
 * iPad em pé e telas médias (768–1023px): o menu lateral fica sempre recolhido (só ícones, 72px) para o conteúdo
 * ganhar ~190px; o botão do menu abre o menu completo por cima da página. O CSS (classes lg:) já aplica a largura
 * recolhida antes da hidratação, sem pulo de layout.
 */
// Em rem, como os breakpoints md (48rem) e lg (64rem) do Tailwind: com a fonte do navegador fora do padrão (ex.: 20px),
// uma consulta em px discordaria do CSS e o menu largo ficaria por cima do conteúdo. Mesma forma das media queries que o
// Tailwind gera para md:max-lg: ("width < 64rem"), sem faixa morta em larguras fracionárias (zoom).
const TABLET_QUERY = "(width >= 48rem) and (width < 64rem)";
function subscribeTablet(listener: () => void) {
  const query = window.matchMedia(TABLET_QUERY);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}
function readTablet(): boolean {
  return window.matchMedia(TABLET_QUERY).matches;
}

export interface AppShellProps {
  user: ShellUser;
  /** Seções de NAVIGATION já filtradas por permissão no servidor. */
  sections: NavSection[];
  /** Itens da barra inferior do celular já filtrados no servidor. */
  mobileNav?: NavItem[];
  /** Links fixos (busca, ajuda, menu do usuário) já filtrados no servidor. */
  links?: ShellLinks;
  unreadCount: number;
  /** Ações rápidas do "+" mobile, filtradas pelas permissões efetivas no servidor. */
  quickActions?: QuickAction[];
  /** Mostra o seletor de presença na top bar. */
  showPresence?: boolean;
  /** Telefonia configurada e permissão de ligar: mostra o softphone. */
  softphone?: boolean;
  children: React.ReactNode;
}

/**
 * Shell autenticado: sidebar fixa (desktop, colapsável), barra inferior com ações rápidas (mobile),
 * top bar com busca/presença/ajuda/notificações/usuário. O conteúdo da página usa PageContainer + PageHeader.
 */
export function AppShell({ user, sections, mobileNav = [], links, unreadCount, quickActions = [], showPresence = false, softphone = false, children }: AppShellProps) {
  const pathname = usePathname();
  // No servidor (e na hidratação) a sidebar começa expandida; o cliente aplica a preferência salva.
  const collapsed = React.useSyncExternalStore(subscribeCollapsed, readCollapsed, () => false);
  const tablet = React.useSyncExternalStore(subscribeTablet, readTablet, () => false);
  const [mobileOpen, setMobileOpen] = React.useState(false);
  // Espelho do estado para o atalho de teclado (o efeito do atalho não depende de mobileOpen).
  const mobileOpenRef = React.useRef(mobileOpen);
  React.useEffect(() => {
    mobileOpenRef.current = mobileOpen;
  }, [mobileOpen]);
  const [prevPathname, setPrevPathname] = React.useState(pathname);

  const toggleCollapsed = React.useCallback(() => writeCollapsed(!readCollapsed()), []);
  const focus = useFocusMode();
  // Quem abriu o menu completo por cima (iPad em pé): o foco volta para ele ao fechar.
  const menuOpenerRef = React.useRef<HTMLElement | null>(null);
  const openTabletMenu = React.useCallback(() => {
    menuOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setMobileOpen(true);
  }, []);

  // Ctrl+B (⌘B no Mac): recolhe/expande o menu lateral de qualquer tela. No iPad em pé (menu sempre recolhido) abre e
  // fecha o menu completo por cima, sem mexer na preferência salva.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "b") return;
      e.preventDefault();
      if (readTablet()) {
        if (!mobileOpenRef.current) menuOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setMobileOpen((open) => !open);
      } else toggleCollapsed();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleCollapsed]);

  // Fecha o drawer ao navegar (ajuste de estado durante a renderização).
  if (pathname !== prevPathname) {
    setPrevPathname(pathname);
    setMobileOpen(false);
  }
  // O menu completo por cima só existe no iPad em pé: ao alargar a janela ele fecha.
  if (mobileOpen && !tablet) setMobileOpen(false);

  return (
    <AccessProvider access={user.access}>
    <TooltipProvider delayDuration={300}>
      <div className="min-h-dvh bg-canvas">
        <Sidebar
          user={user}
          sections={sections}
          variant="desktop"
          collapsed={collapsed || tablet}
          tabletRail={!tablet}
          onToggleCollapsed={tablet ? openTabletMenu : toggleCollapsed}
          expandLabel={tablet ? "Abrir o menu completo" : undefined}
          className={focus ? "hidden" : "hidden md:flex"}
        />

        {/* Menu mobile (drawer à esquerda) */}
        <DialogPrimitive.Root open={mobileOpen} onOpenChange={setMobileOpen}>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-overlay backdrop-blur-[3px] animate-fade-in lg:hidden" />
            <DialogPrimitive.Content
              className="fixed inset-y-0 left-0 z-50 w-sidebar max-w-[85vw] shadow-drawer animate-slide-in-left focus:outline-none lg:hidden"
              onCloseAutoFocus={(e) => {
                // Sem DialogPrimitive.Trigger o Radix mandaria o foco para o body; devolve a quem abriu o menu.
                const opener = menuOpenerRef.current;
                menuOpenerRef.current = null;
                if (opener?.isConnected) {
                  e.preventDefault();
                  opener.focus();
                }
              }}
            >
              <DialogPrimitive.Title className="sr-only">Menu</DialogPrimitive.Title>
              <DialogPrimitive.Description className="sr-only">Navegação principal do INTEROS.</DialogPrimitive.Description>
              <Sidebar user={user} sections={sections} userLinks={links?.userMenu} variant="drawer" onNavigate={() => setMobileOpen(false)} className="w-full" />
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>

        <div className={cn("flex min-h-dvh flex-col transition-[padding] duration-200", focus ? "md:pl-0" : collapsed ? "md:pl-sidebar-collapsed" : "md:pl-sidebar-collapsed lg:pl-sidebar")}>
          <TopBar user={user} unreadCount={unreadCount} onOpenMenu={() => setMobileOpen(true)} sections={sections} mobileNav={mobileNav} links={links} showPresence={showPresence} className={focus ? "md:hidden" : undefined} />
          {focus ? (
            <FocusBar>
              {showPresence ? <PresenceSelect value={user.presence} pauseReasonKey={user.pauseReasonKey} pauseReasons={user.pauseReasons} /> : null}
              <NotificationsBell unreadCount={unreadCount} />
            </FocusBar>
          ) : null}
          <main id="conteudo" className="flex flex-1 flex-col pb-[calc(var(--spacing-mobile-nav)+env(safe-area-inset-bottom)+12px)] md:pb-0">
            {children}
          </main>
        </div>

        <MobileNav items={mobileNav} quickActions={quickActions} />
        {softphone ? <Softphone /> : null}
      </div>
    </TooltipProvider>
    </AccessProvider>
  );
}
