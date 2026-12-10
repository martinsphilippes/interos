import * as React from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

export interface Breadcrumb {
  label: string;
  href?: string;
}

export interface PageHeaderProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  breadcrumbs?: Breadcrumb[];
  /** Botões à direita (ex.: <Button>Nova tarefa</Button>). */
  actions?: React.ReactNode;
  /** Conteúdo abaixo do título (abas, filtros, segmented-control). */
  children?: React.ReactNode;
  /** Ícone/badge ao lado do título. */
  badge?: React.ReactNode;
  className?: string;
}

/**
 * Cabeçalho da página. O título ocupa no mínimo ~20rem: quando não sobra espaço ao lado, os botões e filtros
 * (`actions`) descem para baixo do título em vez de espremê-lo; o título quebra em até 2 linhas e a trilha de
 * navegação quebra de linha em vez de cortar cada nível.
 */
export function PageHeader({ title, description, breadcrumbs, actions, children, badge, className }: PageHeaderProps) {
  return (
    <header className={cn("mb-5 flex flex-col gap-3", className)}>
      {breadcrumbs && breadcrumbs.length > 0 ? (
        <nav aria-label="Navegação estrutural" className="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-xs text-muted">
          {breadcrumbs.map((crumb, i) => (
            <React.Fragment key={`${crumb.label}-${i}`}>
              {i > 0 ? <ChevronRight className="size-3.5 shrink-0 text-muted-light" aria-hidden /> : null}
              {crumb.href ? (
                <Link href={crumb.href} className="max-w-full truncate transition-colors hover:text-foreground">
                  {crumb.label}
                </Link>
              ) : (
                <span className="max-w-full truncate text-foreground">{crumb.label}</span>
              )}
            </React.Fragment>
          ))}
        </nav>
      ) : null}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-[1_1_20rem]">
          <div className="flex items-center gap-2">
            <h1 className="line-clamp-2 min-w-0 break-words text-[22px] font-semibold leading-tight tracking-tight text-foreground md:text-[28px] md:leading-9">{title}</h1>
            {badge}
          </div>
          {description ? <p className="mt-1 text-sm text-muted md:text-[15px]">{description}</p> : null}
        </div>
        {actions ? <div className="flex max-w-full flex-wrap items-center gap-2 max-md:w-full">{actions}</div> : null}
      </div>
      {children}
    </header>
  );
}
