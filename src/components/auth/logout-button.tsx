"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { discardSupabaseSession } from "@/lib/supabase/client";

/** Encerra a sessão no servidor (cookie) e descarta qualquer sessão local do Supabase. Não navega. */
export async function performLogout(): Promise<void> {
  try {
    await fetch("/api/auth/session", { method: "DELETE", credentials: "same-origin" });
  } catch (error) {
    console.warn("[auth] falha ao encerrar sessão no servidor", error);
  }
  await discardSupabaseSession();
}

export interface LogoutButtonProps extends Omit<ButtonProps, "onClick" | "loading"> {
  showIcon?: boolean;
  /** Para onde ir depois de sair (padrão /login). Função: calculada na hora do clique (ex.: voltar à mesma tela). */
  redirectTo?: string | (() => string);
}

export function LogoutButton({ children = "Sair", showIcon = true, variant = "ghost", redirectTo, ...props }: LogoutButtonProps) {
  const router = useRouter();
  const [loading, setLoading] = React.useState(false);

  const handleClick = async () => {
    setLoading(true);
    // Calculado antes de sair: depende do endereço atual.
    const target = typeof redirectTo === "function" ? redirectTo() : (redirectTo ?? "/login");
    await performLogout();
    router.replace(target);
    router.refresh();
  };

  return (
    <Button variant={variant} onClick={handleClick} loading={loading} {...props}>
      {showIcon && !loading ? <LogOut /> : null}
      {children}
    </Button>
  );
}
