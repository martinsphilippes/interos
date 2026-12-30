/**
 * Classes do botão (cva) em módulo SEM "use client": Server Components podem estilizar um <Link> como botão
 * (`className={buttonVariants({ variant })}`) sem passar por `<Button asChild>` — o Slot do Radix exige um único
 * elemento filho e, em páginas com payload grande, o filho chegava como referência lazy do stream RSC
 * ("Slot failed to slot onto its children"). button.tsx reexporta para compatibilidade.
 */
import { cva, type VariantProps } from "class-variance-authority";

/** Botão colorido inativo fica cinza, com o texto legível: laranja apagado parece que funciona. Carregando, mantém a cor. */
const GREY = "disabled:not-aria-busy:bg-muted/20 disabled:not-aria-busy:text-muted disabled:not-aria-busy:shadow-none aria-busy:opacity-50";

export const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg font-medium transition-colors select-none " +
    "disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg]:size-4",
  {
    variants: {
      variant: {
        /* Ação principal: laranja sólido com brilho suave. Uma por área. */
        primary: `bg-brand text-white shadow-brand hover:bg-brand-hover active:bg-brand-active ${GREY}`,
        /* Ação neutra preenchida (superfície elevada). */
        secondary: "border border-border-strong bg-surface-hover text-foreground shadow-card hover:bg-card-elevated hover:border-muted-light/50 disabled:opacity-50",
        /* Ação secundária: contorno claro sobre o escuro. */
        outline: "border border-border-strong bg-transparent text-foreground hover:bg-surface-hover hover:border-muted-light/60 disabled:opacity-50",
        ghost: "text-foreground hover:bg-surface-hover disabled:opacity-50",
        destructive: `bg-danger-strong text-white shadow-card hover:bg-danger-hover ${GREY}`,
        /* Confirmação positiva (ganho, aceite, pagamento). */
        success: `bg-success-strong text-white shadow-card hover:bg-success-hover ${GREY}`,
        link: "text-brand-fg underline-offset-4 hover:underline h-auto px-0 disabled:opacity-50",
      },
      size: {
        sm: "h-8 px-3 text-[13px] [&_svg]:size-3.5",
        md: "h-9 px-4 text-sm",
        lg: "h-11 px-5 text-[15px]",
        icon: "h-9 w-9",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export type ButtonVariantProps = VariantProps<typeof buttonVariants>;
