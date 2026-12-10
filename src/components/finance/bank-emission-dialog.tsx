"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Landmark, Link2, RotateCcw } from "lucide-react";
import type { Billing } from "@/domain/types";
import { EMISSION_UNCERTAIN, manualEmissionNeedsCheck } from "@/domain/billing-emission";
import { adoptBankBoletoAction, emitBillingAtBankAction, releaseBankEmissionAction } from "@/server/finance/actions";
import { formatDate, formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { money } from "./values";

export type BankEmissionBilling = Pick<Billing, "id" | "type" | "installment" | "amount" | "dueDate" | "status"> &
  Partial<Pick<Billing, "chargeStatus" | "emissionError" | "emissionErrorAt" | "emissionUncertain" | "emissionUncertainAt">> & { clientName?: string };

type Result = { kind: "a_conferir" | "recusado" | "duvida" | "ligado_aviso"; message: string; details: string[] };

const RESULT_STYLE: Record<Result["kind"], string> = {
  a_conferir: "border-warning/40 bg-warning-soft text-warning-fg",
  recusado: "border-warning/40 bg-warning-soft text-warning-fg",
  duvida: "border-danger/40 bg-danger-soft text-danger-fg",
  ligado_aviso: "border-warning/40 bg-warning-soft text-warning-fg",
};

const TITLES = { emitir: "Emitir boleto no banco", liberar: "Liberar nova emissão", ligar: "Achei o boleto no banco" } as const;

/**
 * «Emitir no banco» (registra o boleto agora no provedor de cobrança) e a cobrança com a emissão em dúvida, depois de
 * procurar o boleto no Net Empresa: «Liberar nova emissão» (o boleto não existe) ou «Achei o boleto no banco» (existe:
 * o INTEROS consulta pelo nosso número, confere com a cobrança e liga). Nada é enviado ao cliente aqui. O desfecho do
 * banco aparece na própria janela (legível no iPad: os detalhes não ficam só em dica de passar o mouse).
 */
export function BankEmissionDialog({ billing, label, mode, hidden, onClose }: { billing: BankEmissionBilling; label: string; mode: "emitir" | "liberar" | "ligar"; hidden: boolean; onClose: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [checked, setChecked] = React.useState(false);
  const [result, setResult] = React.useState<Result | null>(null);
  const [nossoNumero, setNossoNumero] = React.useState("");
  const [adoptError, setAdoptError] = React.useState<string | null>(null);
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

  const adopt = () =>
    startTransition(async () => {
      setAdoptError(null);
      const r = await adoptBankBoletoAction({ billingId: billing.id, nossoNumero });
      // Não conferiu (ou o banco não respondeu): a cobrança fica como estava e o motivo fica na janela.
      if (!r.ok) return void setAdoptError(r.error);
      router.refresh();
      if (r.data.divergent || r.data.kind === "parcial") {
        setResult({ kind: "ligado_aviso", message: r.data.message, details: r.data.details });
        return;
      }
      toast.success([r.data.message, ...r.data.details].join(" · "));
      onClose();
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
          <DialogTitle>{TITLES[mode]}</DialogTitle>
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
          ) : mode === "ligar" ? (
            <>
              <p className="rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-xs text-danger-fg">{billing.emissionError ?? EMISSION_UNCERTAIN}</p>
              <p className="text-muted">
                Informe o nosso número do boleto que você achou no Net Empresa. O INTEROS consulta o boleto no banco e só o liga a esta cobrança se o seu número, o valor, o vencimento e a conta conferirem. Se o cliente já pagou, a baixa sai na hora. Nada é enviado ao cliente.
              </p>
              <FormField label="Nosso número" htmlFor={`${billing.id}-nosso`} error={adoptError ?? undefined} hint="Só os números, como aparecem no Net Empresa (até 11 dígitos)">
                <Input
                  id={`${billing.id}-nosso`}
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={20}
                  value={nossoNumero}
                  onChange={(e) => setNossoNumero(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && nossoNumero.trim() && !pending) adopt();
                  }}
                  className="h-11 md:h-9"
                  autoFocus
                />
              </FormField>
            </>
          ) : (
            <>
              <p className="rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-xs text-danger-fg">{billing.emissionError ?? EMISSION_UNCERTAIN}</p>
              <p className="text-muted">
                Procure o boleto no Net Empresa. Se ele <strong>existir</strong>, não libere: use «Achei o boleto no banco» e informe o nosso número. Se <strong>não existir</strong>, libere: a cobrança volta para a emissão automática no banco.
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
          ) : mode === "ligar" ? (
            <Button onClick={adopt} loading={pending} disabled={!nossoNumero.trim()} className="h-11 md:h-9">
              <Link2 /> Conferir e ligar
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
