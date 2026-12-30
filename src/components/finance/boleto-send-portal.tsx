"use client";

/** «Ver portal», na lista «Enviar boletos»: um link do portal do cliente, para olhar ou mandar à mão. */
import * as React from "react";
import { ExternalLink } from "lucide-react";
import type { BoletoSendRow } from "@/server/finance/boleto-send";
import { createPortalLinkAction, type CreatedPortalLinkView } from "@/server/portal/actions";
import { PORTAL_MESSAGE_DAYS } from "@/domain/portal";
import type { ActionResult } from "@/domain/types";
import { formatDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { CopyButton } from "@/components/portal/copy-button";
import { callAction, useRaise } from "@/components/portal-contador/use-run";
import { Notice } from "./boleto-send-parts";

/**
 * O link que foi na mensagem só aparece no chat da Central (`comunicacao.central.link-cliente.ver`); este é outro, para
 * a mesma página e com a mesma validade. Um por cobrança enquanto a tela está aberta: tocar de novo mostra o que já foi gerado.
 */
export function usePortalLinks(): { show: (row: BoletoSendRow) => void; dialog: React.ReactNode } {
  const raise = useRaise();
  const [row, setRow] = React.useState<BoletoSendRow | null>(null);
  const [links, setLinks] = React.useState<ReadonlyMap<string, ActionResult<CreatedPortalLinkView> | "gerando">>(new Map());

  const show = (r: BoletoSendRow) => {
    setRow(r);
    const had = links.get(r.id);
    if (had === "gerando" || had?.ok) return;
    const keep = (value: ActionResult<CreatedPortalLinkView> | "gerando") => setLinks((all) => new Map(all).set(r.id, value));
    keep("gerando");
    callAction(() => createPortalLinkAction({ clientId: r.clientId, contractId: r.contractId, days: PORTAL_MESSAGE_DAYS, label: `Enviar boletos · ${r.label}` }))
      .then(keep)
      .catch(raise);
  };

  const link = row ? links.get(row.id) : undefined;
  return { show, dialog: row && link ? <PortalLinkDialog client={row.client} link={link} onRetry={() => show(row)} onClose={() => setRow(null)} /> : null };
}

function PortalLinkDialog({ client, link, onRetry, onClose }: { client: string; link: ActionResult<CreatedPortalLinkView> | "gerando"; onRetry: () => void; onClose: () => void }) {
  const id = React.useId();
  const created = link !== "gerando" && link.ok ? link.data : null;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Portal do cliente</DialogTitle>
          <DialogDescription>{client}: a mesma página que o link da mensagem abre.</DialogDescription>
        </DialogHeader>
        <DialogBody className="pb-4">
          {created ? (
            <FormField label="Link" htmlFor={id} hint={`Vale até ${formatDate(created.expiresAt)} e abre sem senha: mande só para o cliente.`}>
              <Input id={id} value={created.url} readOnly onFocus={(e) => e.currentTarget.select()} className="h-11 md:h-9" />
            </FormField>
          ) : link !== "gerando" && !link.ok ? (
            <Notice tone="danger">{link.error}</Notice>
          ) : (
            <p role="status" className="text-sm text-muted">
              Gerando o link…
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} className="h-11 md:h-9">
            Fechar
          </Button>
          {created ? (
            <>
              <CopyButton value={created.url} label="Copiar link" />
              <Button asChild className="h-11 md:h-9">
                <a href={created.url} target="_blank" rel="noreferrer">
                  <ExternalLink /> Abrir o portal
                </a>
              </Button>
            </>
          ) : link !== "gerando" ? (
            <Button onClick={onRetry} className="h-11 md:h-9">
              Tentar de novo
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
