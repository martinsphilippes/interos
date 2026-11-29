"use client";

import { KeyRound } from "lucide-react";
import { cn } from "@/lib/utils";
import { sessionLockText, type SessionLockTextInput } from "@/lib/session-lock-text";
import { LogoutButton } from "./logout-button";

export interface SessionLockNoticeProps extends SessionLockTextInput {
  /** `banner`: resumo de entrada (Meu Dia). `card`: no lugar de um conteúdo fechado. */
  variant?: "banner" | "card";
  className?: string;
}

/** Endereço do login que devolve a pessoa à tela onde estava (sem o aviso de erro na volta). */
function loginWithReturn(): string {
  const url = new URL(window.location.href);
  url.searchParams.delete("erro");
  const back = `${url.pathname}${url.search}`;
  return back === "/" || back.startsWith("/login") ? "/login" : `/login?next=${encodeURIComponent(back)}`;
}

/**
 * Aviso da trava de sessão (src/server/auth/session-lock.ts): a sessão que não foi aberta com senha não usa o ERP nem a
 * gestão de logins, papéis e perfis. O botão encerra esta sessão e leva ao login, voltando depois para a mesma tela.
 * Não autoriza nada: quem decide é o servidor.
 */
export function SessionLockNotice({ reason, erp, identity, variant = "card", className }: SessionLockNoticeProps) {
  if (!erp && !identity) return null;
  const banner = variant === "banner";
  const text = sessionLockText({ reason, erp, identity });
  return (
    <div role="status" className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-warning/40 bg-warning-soft text-sm text-warning-fg", banner ? "px-4 py-3" : "px-4 py-4", className)}>
      <KeyRound className="size-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1 basis-64">
        <strong className="font-semibold">{text.cause}</strong> {text.closed} {text.how}
      </p>
      <LogoutButton variant="outline" size="sm" showIcon={false} redirectTo={loginWithReturn}>
        Sair e entrar com senha
      </LogoutButton>
    </div>
  );
}
