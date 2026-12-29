"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, FileX, Landmark, Link2, RotateCcw, SearchCheck } from "lucide-react";
import type { Billing } from "@/domain/types";
import { EMISSION_UNCERTAIN, manualEmissionNeedsCheck } from "@/domain/billing-emission";
import { adoptBankBoletoAction, emitBillingAtBankAction, recheckBankBoletoAction, releaseBankEmissionAction, scheduleBankEmissionAction, writeOffBankBoletoAction } from "@/server/finance/actions";
import { dateKey, formatDate, formatDateKey, formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { money } from "./values";

export type BankEmissionBilling = Pick<Billing, "id" | "type" | "installment" | "amount" | "dueDate" | "status"> &
  Partial<Pick<Billing, "chargeStatus" | "emissionError" | "emissionErrorAt" | "emissionUncertain" | "emissionUncertainAt" | "emissionProblems" | "externalId">> & { clientName?: string };

type Result = { kind: "a_conferir" | "recusado" | "duvida" | "ligado_aviso"; message: string; details: string[] };

const RESULT_STYLE: Record<Result["kind"], string> = {
  a_conferir: "border-warning/40 bg-warning-soft text-warning-fg",
  recusado: "border-warning/40 bg-warning-soft text-warning-fg",
  duvida: "border-danger/40 bg-danger-soft text-danger-fg",
  ligado_aviso: "border-warning/40 bg-warning-soft text-warning-fg",
};

const TITLES = { emitir: "Emitir boleto no banco", agendar: "Voltar para a emissão automática", liberar: "Liberar nova emissão", ligar: "Achei o boleto no banco", conferir: "Boleto a conferir", baixar: "Baixar boleto no banco" } as const;
export type BankEmissionMode = keyof typeof TITLES;

/**
 * «Emitir no banco» (registra o boleto agora no provedor de cobrança); a cobrança com a emissão em dúvida, depois de
 * procurar o boleto no Net Empresa: «Liberar nova emissão» (o boleto não existe) ou «Achei o boleto no banco» (existe:
 * o INTEROS consulta pelo nosso número, confere com a cobrança e liga); e o boleto a conferir (2b-2c-2d-2): «Conferir
 * de novo» (passou → liberado para envio) ou «Baixar no banco» — modo "baixar" para o boleto que sobrou vivo na
 * cobrança cancelada ou paga. Nada é enviado ao cliente aqui. O desfecho do banco aparece na própria janela (legível no
 * iPad: os detalhes não ficam só em dica de passar o mouse).
 */
export function BankEmissionDialog({ billing, label, mode, hidden, onClose }: { billing: BankEmissionBilling; label: string; mode: BankEmissionMode; hidden: boolean; onClose: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [checked, setChecked] = React.useState(false);
  const [result, setResult] = React.useState<Result | null>(null);
  const [nossoNumero, setNossoNumero] = React.useState("");
  const [adoptError, setAdoptError] = React.useState<string | null>(null);
  // Boleto a conferir: as diferenças de agora (a cada «Conferir de novo»), o que o banco disse e qual botão está rodando.
  const [problems, setProblems] = React.useState<string[]>(() => billing.emissionProblems ?? []);
  const [reviewNote, setReviewNote] = React.useState<string | null>(null);
  const [reviewError, setReviewError] = React.useState<string | null>(null);
  const [running, setRunning] = React.useState<"conferir" | "baixar" | null>(null);
  const review = mode === "conferir" || mode === "baixar";
  // Cobrança antiga "aguardando emissão manual": o boleto pode já ter sido emitido à mão no Net Empresa.
  const wasManual = mode === "emitir" && manualEmissionNeedsCheck(billing);
  const needsCheck = mode === "liberar" || mode === "agendar" || wasManual || review;
  const nosso = billing.externalId ? ` (nosso número ${billing.externalId})` : "";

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

  const recheck = () => {
    setRunning("conferir");
    startTransition(async () => {
      setReviewError(null);
      const r = await recheckBankBoletoAction({ billingId: billing.id });
      setRunning(null);
      if (!r.ok) return void setReviewError(r.error);
      router.refresh();
      if (r.data.kind === "a_conferir") {
        // Continua a conferir: a janela fica com as diferenças de agora (dá para baixar o boleto em seguida).
        setProblems(r.data.details);
        setReviewNote(r.data.message);
        return;
      }
      if (r.data.divergent || (r.data.kind !== "liberado" && r.data.kind !== "baixada" && r.data.kind !== "ja_processada")) {
        setResult({ kind: "ligado_aviso", message: r.data.message, details: r.data.details });
        return;
      }
      toast.success([r.data.message, ...r.data.details].join(" · "));
      onClose();
    });
  };

  const writeOff = () => {
    setRunning("baixar");
    startTransition(async () => {
      setReviewError(null);
      const r = await writeOffBankBoletoAction({ billingId: billing.id, confirmed: true });
      setRunning(null);
      // Recusa (o banco não baixou, ou o boleto já foi pago): nada mudou e o motivo fica na janela.
      if (!r.ok) return void setReviewError(r.error);
      router.refresh();
      if (r.data.attention) toast.warning(r.data.message);
      else toast.success(r.data.message);
      onClose();
    });
  };

  const schedule = () =>
    startTransition(async () => {
      const r = await scheduleBankEmissionAction({ billingId: billing.id, confirmed: true });
      if (!r.ok) return void toast.error(r.error);
      const today = dateKey(new Date());
      toast.success(r.data.emitFrom > today ? `Na emissão automática: o boleto vai ao banco em ${formatDateKey(r.data.emitFrom)}` : "Na emissão automática: o boleto vai ao banco na próxima rodada da rotina");
      router.refresh();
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
          ) : mode === "agendar" ? (
            <>
              <p className="text-muted">
                A cobrança volta para a emissão automática: a rotina registra o boleto no prazo configurado antes do vencimento (se já estiver nesse prazo, na próxima rodada, de hora em hora das 5h30 às 18h30) e ele aparece sozinho no portal do cliente. Para registrar já, use «Emitir no banco». Nada é enviado ao cliente aqui.
              </p>
              <p className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning-fg">
                Esta cobrança estava para emissão manual. Antes, confira no Net Empresa se o boleto já não foi emitido à mão: se foi, use «Registrar boleto» em vez de voltar para a emissão automática. Se o boleto dela foi baixado por ficar «a conferir», corrija a diferença antes: a emissão automática a repetiria.
              </p>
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
          ) : review ? (
            <>
              <div className="flex flex-col gap-1 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning-fg" role="status">
                <p className="font-medium">
                  {reviewNote ??
                    (mode === "conferir" ? `O banco registrou o boleto${nosso}, mas ele não passou na conferência do INTEROS:` : `O boleto${nosso} continua registrado no banco e o cliente ainda pode pagá-lo:`)}
                </p>
                {problems.map((p) => (
                  <p key={p}>{p}</p>
                ))}
              </div>
              <p className="text-muted">
                {mode === "conferir"
                  ? "Se o boleto foi corrigido no banco, use «Conferir de novo»: passando na conferência, ele fica liberado para envio (se o cliente já pagou, a baixa sai na hora). Se ele está errado, baixe-o no banco: a cobrança fica sem boleto até você corrigir a causa e usar «Emitir no banco». Nada é enviado ao cliente."
                  : `A cobrança está ${billing.status === "paga" ? "paga" : "cancelada"}: baixe o boleto no banco para o cliente não pagar de novo. A cobrança não muda.`}
              </p>
              {reviewError ? (
                <p className="rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-xs text-danger-fg" role="alert">
                  {reviewError}
                </p>
              ) : null}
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
            <Checkbox
              checked={checked}
              onCheckedChange={(v) => setChecked(v === true)}
              label={review ? "Quero baixar este boleto no banco: o cliente não poderá mais pagá-lo" : "Conferi no Net Empresa: não há boleto desta cobrança"}
            />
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
          ) : mode === "agendar" ? (
            <Button onClick={schedule} loading={pending} disabled={!checked} className="h-11 md:h-9">
              <CalendarClock /> Voltar para a emissão automática
            </Button>
          ) : mode === "ligar" ? (
            <Button onClick={adopt} loading={pending} disabled={!nossoNumero.trim()} className="h-11 md:h-9">
              <Link2 /> Conferir e ligar
            </Button>
          ) : review ? (
            <>
              <Button variant={mode === "conferir" ? "outline" : "destructive"} onClick={writeOff} loading={running === "baixar"} disabled={!checked || pending} className="h-11 md:h-9">
                <FileX /> Baixar no banco
              </Button>
              {mode === "conferir" ? (
                <Button onClick={recheck} loading={running === "conferir"} disabled={pending} className="h-11 md:h-9">
                  <SearchCheck /> Conferir de novo
                </Button>
              ) : null}
            </>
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
