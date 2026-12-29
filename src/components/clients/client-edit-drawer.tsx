"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Pencil } from "lucide-react";
import type { PayerField } from "@/domain/bradesco-cobranca";
import type { Client } from "@/domain/types";
import type { ClientFormOptions } from "@/server/clients/queries";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle, DrawerTrigger } from "@/components/ui/drawer";
import { ClientForm, clientToFormValues } from "./client-form";

export interface ClientEditDrawerProps {
  client: Client;
  options: ClientFormOptions;
  trigger?: React.ReactNode;
  /** Só com `?editar=boleto` (atalho «Falta: …» de Cobranças): os campos que o banco exige no boleto e faltam aqui. */
  boletoMissing?: PayerField[];
}

const BOLETO_NOTES: Record<PayerField, string> = {
  legalName: "Falta a razão social para o boleto",
  document: "O boleto precisa de um CPF ou CNPJ válido",
  zip: "O boleto precisa do CEP com 8 dígitos",
  street: "Falta o logradouro para o boleto",
  district: "Falta o bairro para o boleto",
  city: "Falta a cidade para o boleto",
  state: "Falta a UF para o boleto",
};

/**
 * Botão "Editar" que abre o formulário completo do cliente em um drawer lateral. Pelo atalho de Cobranças, já abre com
 * os campos que faltam marcados; salvar volta para a lista, na próxima cobrança a completar.
 */
export function ClientEditDrawer({ client, options, trigger, boletoMissing }: ClientEditDrawerProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const fromBillings = boletoMissing !== undefined && searchParams.get("editar") === "boleto";
  const [open, setOpen] = React.useState(fromBillings);
  const notes = boletoMissing?.length ? Object.fromEntries(boletoMissing.map((f) => [f, BOLETO_NOTES[f]])) : undefined;

  const change = (next: boolean) => {
    setOpen(next);
    if (next || !fromBillings) return;
    // Sem o parâmetro, recarregar ou voltar para a ficha não abre a edição de novo.
    const params = new URLSearchParams(searchParams.toString());
    params.delete("editar");
    const qs = params.toString();
    window.history.replaceState(null, "", qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
  };
  const saved = () => {
    change(false);
    if (fromBillings && window.history.length > 1) router.back();
  };

  return (
    <Drawer open={open} onOpenChange={change}>
      <DrawerTrigger asChild>
        {trigger ?? (
          <Button variant="outline">
            <Pencil /> Editar
          </Button>
        )}
      </DrawerTrigger>
      <DrawerContent
        size="lg"
        onOpenAutoFocus={(e) => {
          const first = notes && (e.currentTarget as HTMLElement).querySelector<HTMLElement>("[aria-invalid=true]");
          if (!first) return;
          e.preventDefault();
          // No meio da janela: o aviso embaixo do campo não fica escondido pelo rodapé fixo.
          first.focus({ preventScroll: true });
          first.scrollIntoView({ block: "center" });
        }}
      >
        <DrawerHeader>
          <DrawerTitle>Editar cliente</DrawerTitle>
          <DrawerDescription>
            {client.tradeName}
            {notes ? " · complete os campos marcados para emitir o boleto" : ""}
          </DrawerDescription>
        </DrawerHeader>
        {/*
         * key reabre o formulário sempre com os dados atuais do cliente. No layout "drawer" o próprio formulário monta
         * o DrawerBody (campos que rolam) e o DrawerFooter fixo com "Cancelar" e "Salvar alterações".
         */}
        <ClientForm
          key={`${client.id}-${client.updatedAt}-${open}`}
          mode="edit"
          clientId={client.id}
          initial={clientToFormValues(client)}
          notes={notes}
          options={options}
          layout="drawer"
          onSuccess={saved}
          onCancel={() => change(false)}
        />
      </DrawerContent>
    </Drawer>
  );
}
