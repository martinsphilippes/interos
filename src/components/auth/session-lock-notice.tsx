"use client";

import { KeyRound } from "lucide-react";
import { cn } from "@/lib/utils";
import { LogoutButton } from "./logout-button";

/**
 * Aviso da trava do acesso rápido (src/server/auth/session-lock.ts): com o ERP de produção ligado, a sessão que entrou
 * sem senha não usa o ERP nem a gestão de logins, papéis e perfis. O botão encerra a sessão e leva ao login.
 * - `banner`: faixa no topo de todas as telas (só para quem perdeu algo que o perfil concede).
 * - `card`: no lugar do conteúdo travado (aba Módulos ERP, painel do ERP em Integrações).
 * Não autoriza nada: quem decide é o servidor.
 */
export function SessionLockNotice({ variant = "card", className }: { variant?: "banner" | "card"; className?: string }) {
  const banner = variant === "banner";
  return (
    <div role="status" className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-warning-fg", banner ? "border-b border-warning/40 bg-warning-soft px-4 py-2 md:px-6" : "rounded-lg border border-warning/40 bg-warning-soft px-4 py-4", className)}>
      <KeyRound className="size-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1 basis-64">
        {banner ? (
          <>
            <strong className="font-semibold">Você entrou pelo acesso rápido.</strong> Com o ERP de produção ligado, os Módulos ERP, as Empresas ERP e a gestão de usuários e acessos (criar, senha, ativar, papel e perfis) só abrem para quem entra com e-mail e senha.
          </>
        ) : (
          <>
            <strong className="font-semibold">Disponível só com e-mail e senha.</strong> Você entrou pelo acesso rápido e o ERP ligado é o de produção: os dados e as ações do ERP ficam fechados nesta sessão. Seu perfil continua o mesmo — basta entrar de novo com a sua senha.
          </>
        )}
      </p>
      <LogoutButton variant="outline" size="sm" showIcon={false}>
        Entrar com e-mail e senha
      </LogoutButton>
    </div>
  );
}
