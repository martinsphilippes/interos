"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Landmark, RotateCcw } from "lucide-react";
import type { Billing } from "@/domain/types";
import { EMISSION_UNCERTAIN, manualEmissionNeedsCheck } from "@/domain/billing-emission";
import { emitBillingAtBankAction, releaseBankEmissionAction } from "@/server/finance/actions";
import { formatDate, formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { money } from "./values";

export type BankEmissionBilling = Pick<Billing, "id" | "type" | "installment" | "amount" | "dueDate" | "status"> &
  Partial<Pick<Billing, "chargeStatus" | "emissionError" | "emissionErrorAt" | "emissionUncertain" | "emissionUncertainAt">> & { clientName?: string };

type Result = { kind: "a_conferir" | "recusado" | "duvida"; message: string; details: string[] };

const RESULT_STYLE: Record<Result["kind"], string> = {
  a_conferir: "border-warning/40 bg-warning-soft text-warning-fg",
  recusado: "border-warning/40 bg-warning-soft text-warning-fg",
  duvida: "border-danger/40 bg-danger-soft text-danger-fg",
};

/**
 * «Emitir no banco» (registra o boleto agora no provedor de cobrança) e «Liberar nova emissão» (cobrança em dúvida,
 * depois de conferir no Net Empresa que o boleto não existe). Nada é enviado ao cliente aqui. O desfecho do banco
 * aparece na própria janela (legível no iPad: os detalhes não ficam só em dica de passar o mouse).
 */
export function BankEmissionDialog({ billing, label, mode, hidden, onClose }: { billing: BankEmissionBilling; label: string; mode: "emitir" | "liberar"; hidden: boolean; onClose: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [checked, setChecked] = React.useState(false);
  const [result, setResult] = React.useState<Result | null>(null);
  // Cobrança antiga "aguardando emissão manual": o boleto pode já ter sido emitido à mão no Net Empresa.
  const wasManual = mode === "emitir" && manualEmissionNeedsCheck(billing);
  const needsCheck = mode === "liberar" || wasManual;

  const emit = () =>
    startTransition(async () => {
      const r = await emitBillingAtBankAction({ billingId: billing.id, confirmed: wasManual ? checked : undefined });
      if (!r.ok) return void toast.error(r.error);
      router.refresh();
      if (r.data.kind === "emitido") {
        toast.success([r.data.message, ...r.data.details].join(" · "));
        onClose();
        return;
      }
      setResult({ kind: r.data.kind, message: r.data.message, details: r.data.details });
    });

  const release = () =>
    startTransition(async () => {
      const r = await releaseBankEmissionAction({ billingId: billing.id, confirmed: true });
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.data.scheduled ? "Emissão liberada: o boleto volta para a emissão automática no banco" : "Emissão liberada: o vencimento passou, registre o boleto à mão");
      router.refresh();
      onClose();
    });

  return (
    <Dialog open onOpenChange={(o) => !pending && !o && onClose()}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{mode === "emitir" ? "Emitir boleto no banco" : "Liberar nova emissão"}</DialogTitle>
          <DialogDescription>
            {label} de {money(billing.amount, hidden)} · vencimento {formatDate(billing.dueDate)}
            {billing.clientName ? ` · ${billing.clientName}` : ""}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3 text-sm">
          {result ? (
            <div className={`flex flex-col gap-1 rounded-lg border px-3 py-2 text-xs ${RESULT_STYLE[result.kind]}`} role="status">
              <p className="font-medium">{result.message}</p>
              {result.details.map((d) => (
                <p key={d}>{d}</p>
              ))}
              {result.kind === "recusado" ? <p>Nada foi registrado no banco. Corrija o motivo (cadastro do cliente, dados do contrato de cobrança) e tente de novo.</p> : null}
              {result.kind === "duvida" ? <p>Não emita de novo nem à mão antes de conferir no Net Empresa: outra tentativa pode cobrar o cliente em dobro.</p> : null}
            </div>
          ) : mode === "emitir" ? (
            <>
              <p className="text-muted">O INTEROS registra agora o boleto no banco, com o valor e o vencimento desta cobrança. Nada é enviado ao cliente — o envio continua pelo «Enviar boleto» ou pela régua.</p>
              {billing.emissionError ? (
                <p className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning-fg">
                  Última recusa do banco{billing.emissionErrorAt ? ` (${formatDateTime(billing.emissionErrorAt)})` : ""}: {billing.emissionError}
                </p>
              ) : null}
              {wasManual ? (
                <p className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning-fg">
                  Esta cobrança estava para emissão manual. Antes, confira no Net Empresa se o boleto já não foi emitido à mão: se foi, use «Registrar boleto» em vez de emitir outro.
                </p>
              ) : null}
            </>
          ) : (
            <>
              <p className="rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-xs text-danger-fg">{billing.emissionError ?? EMISSION_UNCERTAIN}</p>
              <p className="text-muted">
                Procure o boleto no Net Empresa. Se ele <strong>existir</strong>, não libere: registre-o com «Registrar boleto». Se <strong>não existir</strong>, libere: a cobrança volta para a emissão automática no banco.
              </p>
            </>
          )}
          {!result && needsCheck ? (
            <Checkbox checked={checked} onCheckedChange={(v) => setChecked(v === true)} label="Conferi no Net Empresa: não há boleto desta cobrança" />
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending} className="h-11 md:h-9">
            {result ? "Fechar" : "Voltar"}
          </Button>
          {result ? null : mode === "emitir" ? (
            <Button onClick={emit} loading={pending} disabled={needsCheck && !checked} className="h-11 md:h-9">
              <Landmark /> Emitir no banco
            </Button>
          ) : (
            <Button onClick={release} loading={pending} disabled={!checked} className="h-11 md:h-9">
              <RotateCcw /> Liberar nova emissão
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
