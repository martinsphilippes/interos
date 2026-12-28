"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { CircleUserRound, Eye, FileText, House, MessagesSquare, Upload } from "lucide-react";
import { appPath } from "@/domain/partners/client-app";
import { leaveAppAction, renewAppSessionAction } from "@/server/client-app/actions";
import { cn } from "@/lib/utils";
import { keepDevice } from "./device";

const TABS = [
  { rest: "", label: "Início", icon: House },
  { rest: "/documentos", label: "Documentos", icon: FileText },
  { rest: "/enviar", label: "Enviar", icon: Upload },
  { rest: "/solicitacoes", label: "Solicitações", icon: MessagesSquare },
  { rest: "/conta", label: "Conta", icon: CircleUserRound },
] as const;
const MAIN = "/enviar";
/** Tempo fora da tela a partir do qual vale buscar de novo. */
const STALE_MS = 60_000;

export interface AppShellProps {
  slug: string;
  name: string;
  logo?: string;
  /** O que falta mandar e as conversas com resposta. */
  counts: { asks: number; tickets: number };
  /** Alguém do escritório vendo como o cliente. */
  preview?: { who: string };
  /** O acesso está ficando velho: renova sozinho. */
  renew: boolean;
  /** Chave com que o aparelho recebe avisos. */
  pushKey: string;
  children: React.ReactNode;
}

/** Topo com a marca do escritório, menu embaixo no celular (ao alcance do polegar) e em cima no computador. */
export function AppShell({ slug, name, logo, counts, preview, renew, pushKey, children }: AppShellProps) {
  const pathname = usePathname();
  const home = appPath(slug);
  const isPreview = Boolean(preview);
  const router = useRouter();

  React.useEffect(() => {
    if (isPreview) return;
    if (renew) void renewAppSessionAction(slug).catch(() => undefined);
    void keepDevice(slug, pushKey);
  }, [slug, renew, pushKey, isPreview]);

  // O app instalado fica aberto por dias: ao voltar para ele, busca o que mudou.
  React.useEffect(() => {
    let left = 0;
    const seen = () => {
      if (document.hidden) left = Date.now();
      else if (left && Date.now() - left > STALE_MS) router.refresh();
    };
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
  }, [router]);

  const tabs = TABS.map((t) => {
    const href = `${home}${t.rest}`;
    // Pagamentos se abre pelo Início.
    const active = t.rest ? pathname === href || pathname.startsWith(`${href}/`) : pathname === href || pathname.startsWith(`${home}/pagamentos`);
    const count = t.rest === MAIN ? counts.asks : t.rest === "/solicitacoes" ? counts.tickets : 0;
    return { ...t, href, active, count, main: t.rest === MAIN };
  });
  const countText = (n: number) => (n > 99 ? "99+" : String(n));

  return (
    <>
      <header className="sticky top-0 z-30 bg-[var(--app-brand)] text-[var(--app-on-brand)] shadow-card">
        {preview ? <PreviewBar slug={slug} who={preview.who} /> : null}
        <div className="mx-auto flex h-16 w-full max-w-4xl items-center gap-6 px-4">
          <Link href={home} className="flex min-w-0 items-center gap-3">
            {logo ? (
              // Logo já reduzida pelo próprio app: o otimizador de imagens não se aplica.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logo} alt="" className="h-10 max-w-28 shrink-0 rounded-lg bg-white object-contain p-1" />
            ) : null}
            <span className="truncate text-lg font-semibold">{name}</span>
          </Link>
          <nav className="ml-auto hidden items-center gap-1 md:flex" aria-label="Menu">
            {tabs.map((t) => (
              <Link key={t.rest} href={t.href} aria-current={t.active ? "page" : undefined} className={cn("inline-flex h-10 items-center gap-2 rounded-lg px-3 text-[15px] font-medium", t.active ? "bg-current/15" : "hover:bg-current/10")}>
                {t.label}
                {t.count ? <Count n={countText(t.count)} /> : null}
              </Link>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-4 pb-32 pt-5 md:pb-12 md:pt-8">{children}</main>

      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] md:hidden" aria-label="Menu">
        <ul className="mx-auto grid max-w-md grid-cols-5">
          {tabs.map((t) => (
            <li key={t.rest}>
              <Link href={t.href} aria-current={t.active ? "page" : undefined} className={cn("flex h-[4.5rem] flex-col items-center justify-end gap-1 pb-2 text-xs font-medium", t.active ? "text-brand-fg" : "text-muted")}>
                {/* Destaque dentro da barra: saindo dela, cobria os botões da tela. */}
                <span className={cn("relative flex items-center justify-center", t.main ? "h-10 w-14 rounded-2xl bg-brand text-white" : "h-8 w-7")}>
                  <t.icon className="size-6" aria-hidden />
                  {t.count ? <Count n={countText(t.count)} className={cn("absolute", t.main ? "-right-2 -top-1.5" : "-right-3 -top-1")} /> : null}
                </span>
                {t.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}

function Count({ n, className }: { n: string; className?: string }) {
  return (
    <span className={cn("inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1 text-xs font-semibold text-white", className)}>
      {n}
      <span className="sr-only"> pendentes</span>
    </span>
  );
}

function PreviewBar({ slug, who }: { slug: string; who: string }) {
  const router = useRouter();
  const [leaving, setLeaving] = React.useState(false);
  return (
    <div className="bg-foreground text-white">
      <div className="mx-auto flex max-w-4xl items-center gap-3 px-4 py-2 text-sm">
        <Eye className="size-4 shrink-0" aria-hidden />
        <p className="min-w-0 flex-1">
          Você está vendo o app como <strong>{who}</strong> vê. Aqui nada pode ser alterado.
        </p>
        <button
          type="button"
          disabled={leaving}
          className="min-h-9 shrink-0 rounded-lg border border-white/40 px-3 font-medium hover:bg-white/10 disabled:opacity-60"
          onClick={async () => {
            setLeaving(true);
            await leaveAppAction(slug, "previa").catch(() => undefined);
            router.push("/portal-contador/app?aba=acessos");
          }}
        >
          Sair da prévia
        </button>
      </div>
    </div>
  );
}
