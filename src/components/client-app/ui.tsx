import * as React from "react";
import Link from "next/link";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { buttonVariants, type ButtonVariantProps } from "@/components/ui/button-variants";
import { cn } from "@/lib/utils";

/*
 * Peças do app do cliente (AppInter): tela pequena, dedo e gente que não é da área. Alvo de toque de 48 px e letra de
 * 16 px, que também evita o zoom que o iPhone dá ao tocar num campo menor.
 */

export const appButton = (variant: ButtonVariantProps["variant"] = "primary", className?: string): string =>
  cn(buttonVariants({ variant, size: "lg" }), "h-auto min-h-12 whitespace-normal rounded-xl px-5 py-2.5 text-center text-base leading-snug [&_svg]:size-5", className);

/** Para os campos de `ui/`, que nasceram para o computador. */
export const appField = "h-12 rounded-xl bg-surface text-base";
export const appSelect = "[&_select]:h-12 [&_select]:rounded-xl [&_select]:bg-surface [&_select]:text-base";

export function Panel({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-2xl border border-border bg-surface shadow-card", className)} {...props} />;
}

export function PageTitle({ title, description, back }: { title: React.ReactNode; description?: React.ReactNode; back?: { href: string; label: string } }) {
  return (
    <header className="flex flex-col gap-1">
      {back ? (
        <Link href={back.href} className="-ml-1.5 inline-flex min-h-11 items-center gap-0.5 self-start text-base font-medium text-brand-fg">
          <ChevronLeft className="size-5" aria-hidden /> {back.label}
        </Link>
      ) : null}
      <h1 className="text-2xl font-semibold leading-tight text-foreground">{title}</h1>
      {description ? <p className="text-base text-muted">{description}</p> : null}
    </header>
  );
}

export function Section({ title, count, action, children }: { title: string; count?: number; action?: { href: string; label: string }; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-foreground">
          {title}
          {count ? <span className="ml-2 text-base font-normal text-muted">{count}</span> : null}
        </h2>
        {action ? (
          <Link href={action.href} className="inline-flex min-h-11 shrink-0 items-center text-base font-medium text-brand-fg">
            {action.label}
          </Link>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** Parte que abre ao toque: o que é só consulta não empurra para baixo o que pede atenção. */
export function Fold({ title, count, open, children }: { title: string; count: number; open?: boolean; children: React.ReactNode }) {
  return (
    <details open={open} className="group">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
        <h2 className="text-lg font-semibold text-foreground">
          {title} <span className="ml-1 text-base font-normal text-muted">{count}</span>
        </h2>
        <ChevronDown className="size-5 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="mt-1.5">{children}</div>
    </details>
  );
}

/** Lista de linhas que abrem uma tela. */
export function RowList({ children }: { children: React.ReactNode }) {
  return <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface shadow-card">{children}</ul>;
}

export function RowLink({ href, icon, title, meta, badge, strong }: { href: string; icon?: React.ReactNode; title: string; meta?: React.ReactNode; badge?: React.ReactNode; strong?: boolean }) {
  return (
    <li>
      <Link href={href} className="flex min-h-16 items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-muted active:bg-surface-hover">
        {icon ? <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-fg [&_svg]:size-5">{icon}</span> : null}
        {/* No celular a situação vai embaixo: ao lado, ela espreme o nome em quatro linhas. */}
        <span className="flex min-w-0 flex-1 flex-col items-start gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <span className="min-w-0 max-w-full">
            <span className={cn("block break-words text-base leading-snug text-foreground", strong ? "font-semibold" : "font-medium")}>{title}</span>
            {meta ? <span className="mt-0.5 line-clamp-2 text-sm text-muted">{meta}</span> : null}
          </span>
          {badge ? <span className="shrink-0">{badge}</span> : null}
        </span>
        <ChevronRight className="size-5 shrink-0 text-muted-light" aria-hidden />
      </Link>
    </li>
  );
}

/** Partes de uma linha de detalhe, só as que existem. */
export const dots = (...parts: (string | undefined | null | false)[]): string => parts.filter(Boolean).join(" · ");

const NOTE_TONES = {
  info: "border-info/25 bg-info-soft text-info-fg",
  success: "border-success/25 bg-success-soft text-success-fg",
  warning: "border-warning/30 bg-warning-soft text-warning-fg",
  danger: "border-danger/25 bg-danger-soft text-danger-fg",
} as const;

export function Note({ tone = "info", icon, children, className, role }: { tone?: keyof typeof NOTE_TONES; icon?: React.ReactNode; children: React.ReactNode; className?: string; role?: "alert" | "status" }) {
  return (
    <div role={role} className={cn("flex items-start gap-3 rounded-2xl border px-4 py-3 text-base [&_svg]:mt-0.5 [&_svg]:size-5 [&_svg]:shrink-0", NOTE_TONES[tone], className)}>
      {icon}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** Erro de uma ação, junto do botão que falhou: o app não usa avisos que somem. */
export const Problem = ({ message }: { message: string | null | undefined }) => (message ? <Note tone="danger" role="alert">{message}</Note> : null);

/** `as="h1"`: quando é a tela inteira, e não um trecho vazio dela. */
export function Nothing({ icon, title, description, as: Title = "p", children }: { icon: React.ReactNode; title: string; description?: string; as?: "p" | "h1"; children?: React.ReactNode }) {
  return (
    <Panel className="flex flex-col items-center gap-2 px-6 py-10 text-center">
      <span className="flex size-14 items-center justify-center rounded-full bg-brand-soft text-brand-fg [&_svg]:size-7">{icon}</span>
      <Title className="mt-1 text-lg font-semibold text-foreground">{title}</Title>
      {description ? <p className="max-w-sm text-base text-muted">{description}</p> : null}
      {children ? <div className="mt-3 flex flex-col gap-2">{children}</div> : null}
    </Panel>
  );
}
