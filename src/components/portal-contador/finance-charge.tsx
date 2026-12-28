"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { MessageCircle } from "lucide-react";
import type { ChargeResult } from "@/server/accountant-portal/finance-actions";
import { Button, type ButtonProps } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { openTab } from "./app-parts";
import type { PortalAction } from "./use-run";

export type ChargeAction = PortalAction<ChargeResult>;

/** Abre o WhatsApp do cliente com a cobrança de tudo o que ele deve, e anota em cada conta. */
export function ChargeButton({ officeId, clientId, clientName, charge, children, ...props }: { officeId: string; clientId: string; clientName?: string; charge: ChargeAction } & Pick<ButtonProps, "size" | "variant" | "className" | "disabled" | "children">) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  const send = async () => {
    setPending(true);
    try {
      await openTab(
        async () => {
          const r = await charge({ officeId, clientId });
          if (!r.ok) {
            toast.error(r.error);
            return null;
          }
          toast.success(r.data.withPix ? "Cobrança pronta, com o link do Pix. Confira e envie." : "Cobrança pronta, mas sem Pix: falta cadastrar a chave em Ajustes.");
          router.refresh();
          return r.data.whatsapp;
        },
        // Navegador que não deixa abrir aba: vai nesta mesma.
        (url) => window.location.assign(url),
      );
    } catch {
      toast.error("Não foi possível abrir a cobrança. Confira a internet e tente de novo.");
    } finally {
      setPending(false);
    }
  };
  return (
    <Button type="button" variant="outline" loading={pending} onClick={() => void send()} aria-label={clientName ? `Cobrar ${clientName} no WhatsApp` : undefined} {...props}>
      <MessageCircle /> {children ?? "Cobrar"}
    </Button>
  );
}
