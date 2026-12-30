"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { FormError } from "./form-error";
import { KeepOpener, useReturnFocus } from "./return-focus";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;
export const DialogPortal = DialogPrimitive.Portal;

export const DialogOverlay = React.forwardRef<React.ComponentRef<typeof DialogPrimitive.Overlay>, React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>>(
  ({ className, ...props }, ref) => (
    <DialogPrimitive.Overlay ref={ref} className={cn("fixed inset-0 z-50 bg-overlay backdrop-blur-[3px] animate-fade-in", className)} {...props} />
  ),
);
DialogOverlay.displayName = "DialogOverlay";

const sizeClass = {
  sm: "max-w-sm",
  md: "max-w-lg",
  lg: "max-w-2xl",
  xl: "max-w-4xl",
} as const;

export type DialogSize = keyof typeof sizeClass;

export interface DialogContentProps extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> {
  size?: DialogSize;
  /** Oculta o botão X. */
  hideClose?: boolean;
  /**
   * Fecha ao tocar/clicar fora da janela. Padrão: não — a janela só fecha pelo X, por um botão (Cancelar) ou
   * pela tecla Esc. No Safari do iPad os seletores nativos (lista, data, mês) disparam um toque "fora" ao abrir e
   * fechar, e a janela fechava sozinha perdendo o preenchimento.
   */
  dismissOnOutsideClick?: boolean;
}

export const DialogContent = React.forwardRef<React.ComponentRef<typeof DialogPrimitive.Content>, DialogContentProps>(
  ({ className, children, size = "md", hideClose, dismissOnOutsideClick = false, onInteractOutside, onCloseAutoFocus, ...props }, ref) => {
    const { openerRef, returnFocus } = useReturnFocus(onCloseAutoFocus);
    return (
      <DialogPortal>
        <DialogOverlay />
        <DialogPrimitive.Content
          ref={ref}
          className={cn(
            "fixed left-1/2 top-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col",
            "rounded-xl border border-border-strong bg-card-elevated text-foreground shadow-pop animate-zoom-in focus:outline-none",
            sizeClass[size],
            className,
          )}
          onInteractOutside={(event) => {
            onInteractOutside?.(event);
            if (!dismissOnOutsideClick) event.preventDefault();
          }}
          onCloseAutoFocus={returnFocus}
          {...props}
        >
          <KeepOpener openerRef={openerRef} />
          {children}
          {!hideClose ? (
            <DialogPrimitive.Close
              className="absolute right-3 top-3 inline-flex size-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-hover hover:text-foreground"
              aria-label="Fechar"
            >
              <X className="size-4" />
            </DialogPrimitive.Close>
          ) : null}
        </DialogPrimitive.Content>
      </DialogPortal>
    );
  },
);
DialogContent.displayName = "DialogContent";

export function DialogHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col gap-1 px-5 pt-5 pb-3 pr-12", className)} {...props} />;
}

export function DialogBody({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex-1 overflow-y-auto px-5 py-2 scrollbar-thin", className)} {...props} />;
}

/** O erro do formulário, entre o corpo, que rola, e os botões: numa janela cheia, continua à vista de quem clicou. */
export function DialogError({ message }: { message: string | null | undefined }) {
  return message ? (
    <div className="px-5 pb-3">
      <FormError message={message} />
    </div>
  ) : null;
}

export function DialogFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-col-reverse gap-2 border-t border-border-strong/70 px-5 py-3 sm:flex-row sm:flex-wrap sm:justify-end", className)} {...props} />;
}

export const DialogTitle = React.forwardRef<React.ComponentRef<typeof DialogPrimitive.Title>, React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>>(
  ({ className, ...props }, ref) => <DialogPrimitive.Title ref={ref} className={cn("text-lg font-semibold leading-tight tracking-tight", className)} {...props} />,
);
DialogTitle.displayName = "DialogTitle";

export const DialogDescription = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => <DialogPrimitive.Description ref={ref} className={cn("text-sm text-muted", className)} {...props} />);
DialogDescription.displayName = "DialogDescription";
