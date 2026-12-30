"use client";

/**
 * Shell do Portal do Contador: menu lateral (gaveta no celular), barra superior com o escritório ativo, o sino dos
 * avisos do portal (D-A5, seção 7.5) e o menu da pessoa. Enxuto de propósito: sem busca global, presença, softphone nem
 * notificações internas (docs/portal-contador, 03-especificacao.md, seção 1.3). Só recebe o que o servidor já recortou para a pessoa (menu derivado das permissões
 * efetivas dela no escritório ativo).
 */
import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  BadgeCheck,
  Bell,
  Briefcase,
  Building2,
  ContactRound,
  Check,
  ChevronDown,
  ChevronsUpDown,
  Circle,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  HandCoins,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  LogIn,
  LogOut,
  MailCheck,
  Menu,
  MessagesSquare,
  ReceiptText,
  ShoppingCart,
  Smartphone,
  Sparkles,
  UserCog,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/domain/types";
import { InterosMark } from "@/components/layout/logo";
import { performLogout } from "@/components/auth/logout-button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toast";
import type { PortalNavSection } from "@/domain/partners/navigation";
import type { OfficeOption } from "@/server/accountant-portal/offices";
import type { PortalNoticeView } from "@/server/accountant-portal/notices";
import { leaveWriting } from "./chat-keep";
import { NoticeBell, type MarkNoticesRead } from "./notices";
import { ShellSlot } from "./shell-slot";

const PORTAL_HOME = "/portal-contador";

const ICONS: Record<string, LucideIcon> = {
  Bell,
  LayoutDashboard,
  Briefcase,
  UserCog,
  Users,
  KeyRound,
  HandCoins,
  FileText,
  FileSpreadsheet,
  BadgeCheck,
  ShoppingCart,
  Wallet,
  Sparkles,
  LogIn,
  Building2,
  ContactRound,
  ListChecks,
  MailCheck,
  FolderOpen,
  Smartphone,
  MessagesSquare,
  ReceiptText,
};

function PortalIcon({ name, className }: { name: string; className?: string }) {
  const Icon = ICONS[name] ?? Circle;
  return <Icon aria-hidden className={className} />;
}

export interface PortalShellProps {
  officeId: string;
  officeName: string;
  userName: string;
  userEmail: string;
  roleLabel: string;
  sections: PortalNavSection[];
  /** Escritórios que a pessoa pode abrir (o seletor aparece com mais de um). */
  offices: OfficeOption[];
  switchOffice: (input: { officeId: string }) => Promise<ActionResult<{ officeId: string }>>;
  /** Avisos da pessoa no escritório ativo (o sino); ausente sem a tela de avisos. */
  notices?: { unread: number; items: PortalNoticeView[]; markRead: MarkNoticesRead };
  children: React.ReactNode;
}

function isActive(pathname: string, href: string): boolean {
  if (href === PORTAL_HOME) return pathname === PORTAL_HOME;
  return pathname === href || pathname.startsWith(`${href}/`);
}

function PortalNav({ sections, onNavigate }: { sections: PortalNavSection[]; onNavigate?: () => void }) {
  const pathname = usePathname();
  const [closed, setClosed] = React.useState<Record<string, boolean>>({});
  return (
    <nav aria-label="Menu do Portal do Contador" className="flex-1 overflow-y-auto px-3 py-4">
      {sections.map((section, index) => {
        const open = !closed[section.key];
        const hasActive = section.items.some((i) => isActive(pathname, i.href));
        return (
          <div key={section.key} className="mb-2">
            {index > 0 ? <div className="mx-2 mb-2 h-px bg-sidebar-border" aria-hidden /> : null}
            <button
              type="button"
              onClick={() => setClosed((c) => ({ ...c, [section.key]: open }))}
              aria-expanded={open}
              className={cn(
                "flex h-8 w-full items-center justify-between rounded-md px-3 text-[11px] font-semibold uppercase tracking-[0.08em] transition-colors hover:text-sidebar-fg",
                // Grupo recolhido com a tela atual dentro: o rótulo fica destacado (o item ativo nunca some sem aviso).
                hasActive && !open ? "text-sidebar-active" : "text-sidebar-muted",
              )}
            >
              {section.label}
              <ChevronDown className={cn("size-3.5 transition-transform", open ? "rotate-0" : "-rotate-90")} aria-hidden />
            </button>
            {open ? (
              <ul className="mt-1 space-y-0.5">
                {section.items.map((item) => {
                  const active = isActive(pathname, item.href);
                  return (
                    <li key={item.screen}>
                      <Link
                        href={item.href}
                        onClick={onNavigate}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "group/item flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors",
                          active ? "bg-sidebar-active text-sidebar-active-fg shadow-brand" : "text-sidebar-fg hover:bg-sidebar-hover hover:text-white",
                        )}
                      >
                        <PortalIcon name={item.icon} className={cn("size-[18px] shrink-0", active ? "text-white" : "text-sidebar-muted group-hover/item:text-white")} />
                        <span className="truncate">{item.label}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        );
      })}
    </nav>
  );
}

function SidebarBody({ officeName, roleLabel, sections, onNavigate, onClose }: Pick<PortalShellProps, "officeName" | "roleLabel" | "sections"> & { onNavigate?: () => void; onClose?: () => void }) {
  return (
    <div className="flex h-dvh flex-col bg-sidebar text-sidebar-fg">
      <div className="flex h-topbar shrink-0 items-center justify-between gap-2 border-b border-sidebar-border pl-5 pr-3">
        <Link href={PORTAL_HOME} onClick={onNavigate} className="flex min-w-0 items-center gap-2.5">
          <InterosMark className="size-7" />
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-white">Portal do Contador</span>
            <span className="block truncate text-[11px] text-sidebar-muted">Intercert</span>
          </span>
        </Link>
        {onClose ? (
          <button type="button" onClick={onClose} className="inline-flex size-10 items-center justify-center rounded-lg text-sidebar-muted hover:bg-sidebar-hover hover:text-white" aria-label="Fechar o menu">
            <X className="size-5" aria-hidden />
          </button>
        ) : null}
      </div>
      <div className="shrink-0 border-b border-sidebar-border px-5 py-3">
        <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-sidebar-muted">Escritório</p>
        <p className="mt-0.5 truncate text-sm font-medium text-white" title={officeName}>
          {officeName}
        </p>
        <p className="text-xs text-sidebar-muted">{roleLabel}</p>
      </div>
      <PortalNav sections={sections} onNavigate={onNavigate} />
    </div>
  );
}

/**
 * Troca de escritório (quem tem acesso a mais de um). O servidor reemite o cookie para o escolhido e a página recarrega
 * inteira: nada do escritório anterior fica em cache no navegador.
 */
function OfficeSwitcher({ officeId, officeName, offices, switchOffice }: Pick<PortalShellProps, "officeId" | "officeName" | "offices" | "switchOffice">) {
  const [switching, setSwitching] = React.useState<string | null>(null);
  if (offices.length < 2) {
    return (
      <span className="truncate text-sm font-semibold text-foreground md:text-base" title={officeName}>
        {officeName}
      </span>
    );
  }
  const choose = async (target: OfficeOption) => {
    if (target.id === officeId || switching) return;
    setSwitching(target.id);
    const result = await switchOffice({ officeId: target.id });
    if (!result.ok) {
      setSwitching(null);
      toast.error(result.error);
      return;
    }
    // Carga completa (não navegação do cliente): nada do escritório anterior fica no cache do roteador.
    window.location.replace(new URL(PORTAL_HOME, window.location.origin).href);
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="inline-flex min-h-11 min-w-0 items-center gap-2 rounded-lg px-2 text-left hover:bg-surface-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`Escritório ativo: ${officeName}. Trocar de escritório`}
      >
        <span className="truncate text-sm font-semibold text-foreground md:text-base">{switching ? "Trocando de escritório…" : officeName}</span>
        <ChevronsUpDown className="size-4 shrink-0 text-muted" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuLabel>Seus escritórios</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {offices.map((o) => (
          <DropdownMenuItem
            key={o.id}
            disabled={Boolean(switching)}
            onSelect={(e) => {
              e.preventDefault();
              void choose(o);
            }}
          >
            {o.id === officeId ? <Check aria-hidden /> : <Building2 aria-hidden />}
            <span className="min-w-0 flex-1">
              <span className="block truncate">{o.name}</span>
              <span className="block text-xs text-muted">{o.pending ? `${o.roleLabel} · convite novo` : o.roleLabel}</span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function UserMenu({ userName, userEmail, roleLabel }: Pick<PortalShellProps, "userName" | "userEmail" | "roleLabel">) {
  const router = useRouter();
  const [leaving, setLeaving] = React.useState(false);
  const initials = userName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
  const leave = async () => {
    setLeaving(true);
    leaveWriting();
    await performLogout();
    router.replace("/login");
    router.refresh();
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-left hover:bg-surface-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Menu da conta">
        <span className="inline-flex size-9 items-center justify-center rounded-full bg-brand text-sm font-semibold text-white">{initials || "?"}</span>
        <span className="hidden min-w-0 sm:block">
          <span className="block max-w-[180px] truncate text-sm font-medium text-foreground">{userName}</span>
          <span className="block text-xs text-muted">{roleLabel}</span>
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>
          <span className="block truncate">{userName}</span>
          <span className="block truncate text-xs font-normal text-muted">{userEmail}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href={`${PORTAL_HOME}/perfil`}>
            <UserCog aria-hidden />
            Perfil e segurança
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={(e) => { e.preventDefault(); void leave(); }} disabled={leaving}>
          <LogOut aria-hidden />
          {leaving ? "Saindo…" : "Sair"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function PortalShell({ officeId, officeName, userName, userEmail, roleLabel, sections, offices, switchOffice, notices, children }: PortalShellProps) {
  const [mobileOpen, setMobileOpen] = React.useState(false);
  return (
    <div className="min-h-dvh bg-canvas">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-sidebar border-r border-sidebar-border md:block">
        <SidebarBody officeName={officeName} roleLabel={roleLabel} sections={sections} />
      </aside>
      <DialogPrimitive.Root open={mobileOpen} onOpenChange={setMobileOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-overlay backdrop-blur-[3px] animate-fade-in md:hidden" />
          <DialogPrimitive.Content className="fixed inset-y-0 left-0 z-50 w-sidebar max-w-[85vw] shadow-drawer animate-slide-in-left focus:outline-none md:hidden">
            <DialogPrimitive.Title className="sr-only">Menu</DialogPrimitive.Title>
            <DialogPrimitive.Description className="sr-only">Navegação do Portal do Contador.</DialogPrimitive.Description>
            <SidebarBody officeName={officeName} roleLabel={roleLabel} sections={sections} onNavigate={() => setMobileOpen(false)} onClose={() => setMobileOpen(false)} />
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
      <div className="flex min-h-dvh flex-col md:pl-sidebar">
        <header className="sticky top-0 z-30 flex h-topbar shrink-0 items-center justify-between gap-3 border-b border-border bg-surface/95 px-4 backdrop-blur sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <button type="button" onClick={() => setMobileOpen(true)} className="inline-flex size-11 items-center justify-center rounded-lg text-foreground hover:bg-surface-hover md:hidden" aria-label="Abrir o menu">
              <Menu className="size-5" aria-hidden />
            </button>
            <OfficeSwitcher officeId={officeId} officeName={officeName} offices={offices} switchOffice={switchOffice} />
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {notices ? <NoticeBell unread={notices.unread} items={notices.items} markRead={notices.markRead} /> : null}
            <UserMenu userName={userName} userEmail={userEmail} roleLabel={roleLabel} />
          </div>
        </header>
        <main id="conteudo" className="flex flex-1 flex-col">
          {children}
        </main>
      </div>
      <ShellSlot />
    </div>
  );
}
