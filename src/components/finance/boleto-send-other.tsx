"use client";

/** «Enviar para outro número»: pela Meta, com o número de cada cliente escolhido na hora, mesmo que o boleto já tenha saído. */
import * as React from "react";
import { Send, X } from "lucide-react";
import type { BoletoSendRow, MetaSendStatus } from "@/server/finance/boleto-send";
import { resendBoletosAction } from "@/server/finance/boleto-send-actions";
import { formatNumber } from "@/lib/format";
import { ScreenLink } from "@/components/auth/access-provider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { numberChoices, suggestedNumber } from "./boleto-send-model";
import { Notice } from "./boleto-send-parts";
import { useFinanceAction } from "./use-finance-action";

const mensagens = (n: number) => `${formatNumber(n)} ${n === 1 ? "mensagem" : "mensagens"}`;

export function OtherNumberDialog({ rows: opened, meta, onSent, onClose }: { rows: BoletoSendRow[]; meta: MetaSendStatus; onSent: (ids: string[]) => void; onClose: () => void }) {
  const { pending, run } = useFinanceAction();
  // A lista de trás se atualiza sozinha; a que a pessoa está conferindo, não.
  const [rows, setRows] = React.useState(opened);
  const [chosen, setChosen] = React.useState<Record<string, string>>(() => Object.fromEntries(opened.map((r) => [r.id, suggestedNumber(r)])));
  const ready = rows.filter((r) => chosen[r.id]);

  const send = async () => {
    const done = await run(
      () => resendBoletosAction({ items: ready.map((r) => ({ billingId: r.id, to: chosen[r.id] })) }),
      (r) => (r.queued > 0 ? `${mensagens(r.queued)} na fila de envio` : "Nenhuma mensagem entrou na fila"),
      (r) => {
        if (r.refused.length > 0) toast.warning(`${mensagens(r.refused.length)} de fora: ${r.refused[0].text}`);
      },
      (r) => (r.queued > 0 ? "success" : "warning"),
    );
    if (!done) return;
    onSent(ready.map((r) => r.id));
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Enviar para outro número</DialogTitle>
          <DialogDescription>Confira o número de cada cliente. Vai pela Meta, com a mesma mensagem e o PDF do boleto.</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3 pb-4 [&>*]:shrink-0">
          {meta.hold ? <Notice tone="warning">{meta.hold}. O envio começa sozinho quando puder.</Notice> : null}
          <ul className="flex flex-col divide-y divide-border">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-col gap-1.5 py-3 first:pt-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-sm font-medium">{r.client}</span>
                  {rows.length > 1 ? (
                    <Button variant="ghost" size="sm" className="-my-2 size-11 shrink-0 p-0 md:size-8" aria-label={`Tirar ${r.client} desta lista`} disabled={pending} onClick={() => setRows((all) => all.filter((x) => x.id !== r.id))}>
                      <X />
                    </Button>
                  ) : null}
                </div>
                <Select
                  aria-label={`Número de ${r.client}`}
                  placeholder="Escolha o número"
                  options={numberChoices(r)}
                  value={chosen[r.id]}
                  disabled={pending}
                  onChange={(e) => setChosen((all) => ({ ...all, [r.id]: e.target.value }))}
                  className="[&_select]:h-11 md:[&_select]:h-9"
                />
                {chosen[r.id] || suggestedNumber(r) ? null : (
                  <p className="text-xs text-muted">
                    O cadastro só tem número que já recebeu.{" "}
                    <ScreenLink href={`/clientes/${r.clientId}`} className="font-medium text-brand-fg underline underline-offset-2">
                      Cadastrar o segundo WhatsApp
                    </ScreenLink>
                  </p>
                )}
              </li>
            ))}
          </ul>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending} className="h-11 md:h-9">
            Voltar
          </Button>
          <Button onClick={send} loading={pending} disabled={ready.length === 0} className="h-11 md:h-9">
            <Send /> Enviar {mensagens(ready.length)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
