"use client";

import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import type { VariantProps } from "class-variance-authority";
import { buttonVariants } from "./button-variants";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export { buttonVariants } from "./button-variants";


export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  /** Renderiza o filho como elemento raiz (ex.: <Link>). */
  asChild?: boolean;
  /** Mostra spinner e desabilita. */
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, loading = false, disabled, children, type, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    const kind = asChild ? undefined : (type ?? "button");
    return (
      // A chave refaz o elemento quando o tipo muda. Sem ela, o botão que troca a tela para um formulário vira o "Salvar"
      // no meio do próprio clique, e o navegador envia o formulário sem ninguém ter confirmado.
      <Comp
        key={kind}
        ref={ref}
        type={kind}
        className={cn(buttonVariants({ variant, size }), className)}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        {...props}
      >
        {loading ? (
          <>
            <Loader2 className="animate-spin" aria-hidden />
            {children}
          </>
        ) : (
          children
        )}
      </Comp>
    );
  },
);
Button.displayName = "Button";
