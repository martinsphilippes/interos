"use client";

import * as React from "react";
import { AlertTriangle, FileCheck2, Receipt, Send, Undo2 } from "lucide-react";
import type { Contract } from "@/domain/types";
import { CLIENT_DOCUMENT_MAX_BYTES, clientDocumentMimeType } from "@/domain/client-documents";
import { EARLY_BILLING_REASON_MIN, earlyBillingLimits, SIGNED_FILE_NOT_FOUND } from "@/domain/contract-billing-early";
import { termLabel } from "@/domain/contract-term";
import { formatBytes } from "@/domain/stored-files";
import { clearBillingBeforeSignatureAction, registerExternalSignatureAction, setBillingBeforeSignatureAction } from "@/server/finance/actions";
import { dateKey, formatDate, formatDateKey } from "@/lib/format";
import { cn } from "@/lib/utils";
import { FileDropZone, useLeaveGuard } from "@/components/files/file-drop-zone";
import { sha256OfBlob, TransferError, uploadInParts } from "@/components/files/stored-file-transfer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DateInput } from "@/components/ui/date-input";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useFinanceAction } from "./use-finance-action";
import { useFinanceAccess } from "./finance-access";
import { money } from "./values";

type Choice = "enviar" | "fora" | "antes";

export interface SignatureSituationCardProps {
  contract: Pick<Contract, "id" | "clientId" | "status" | "signers" | "items" | "monthlyTotal" | "setupTotal" | "hardwareTotal" | "billingDay" | "termMonths" | "billingBeforeSignature">;
  hasBillings: boolean;
  /** Prazo para assinar já vencido (calculado no servidor). */
  late: boolean;
  hideValues?: boolean;
}

const OPTIONS: { value: Choice; label: string; text: string; icon: typeof Send }[] = [
  { value: "enviar", label: "Enviar para assinatura", text: "As cobranças saem depois que todos assinarem.", icon: Send },
  { value: "fora", label: "Já assinado fora", text: "Anexe o contrato assinado e a cobrança fica liberada.", icon: FileCheck2 },
  { value: "antes", label: "Cobrar agora, assinar depois", text: "Libera a cobrança já; a assinatura continua pendente.", icon: Receipt },
];

/** Badge "Cobrando sem assinatura" (contrato, lista e painel): vermelho com o prazo para assinar vencido. */
export function EarlyBillingBadge({ signBy, late, size }: { signBy: string; late: boolean; size?: "sm" }) {
  return (
    <Badge variant={late ? "danger" : "warning"} size={size} title={late ? `O prazo para assinar venceu em ${formatDateKey(signBy)}` : `O cliente tem até ${formatDateKey(signBy)} para assinar`}>
      Cobrando sem assinatura
    </Badge>
  );
}

/**
 * «Situação da assinatura» do contrato ainda não assinado: enviar para assinatura (padrão), já assinado fora (anexa o
 * arquivo) ou cobrar agora e assinar depois (motivo e prazo). Quem escolhe é quem pode gerar cobranças; os demais veem
 * só o aviso da cobrança antes da assinatura.
 */
export function SignatureSituationCard({ contract, hasBillings, late, hideValues }: SignatureSituationCardProps) {
  const access = useFinanceAccess();
  const early = contract.billingBeforeSignature;
  // Liberado com a assinatura pendente (exceção do gestor): o documento não é mais enviado; resta anexar o assinado.
  const released = contract.status === "liberado";
  const [choice, setChoice] = React.useState<Choice>(early ? "antes" : released ? "fora" : "enviar");
  const [editing, setEditing] = React.useState(false);
  const { pending, run } = useFinanceAction();
  const canChoose = access.billings.generate;
  if (!canChoose && !early) return null;

  const options = released ? OPTIONS.filter((o) => o.value !== "enviar") : OPTIONS;
  const notice = early ? (
    <div className={cn("flex items-start gap-2 rounded-lg border px-3 py-2 text-sm", late ? "border-danger/35 bg-danger-soft text-danger-fg" : "border-warning/35 bg-warning-soft text-warning-fg")}>
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0">
        <p className="font-medium">{late ? `O prazo para o cliente assinar venceu em ${formatDateKey(early.signBy)}` : `O cliente tem até ${formatDateKey(early.signBy)} para assinar`}</p>
        <p>
          Liberado por {early.authorizedByName} em {formatDate(early.authorizedAt)}. Motivo: {early.reason}
        </p>
        {hasBillings ? <p>Itens, vencimento e prazo ficam travados enquanto houver cobrança gerada, para o contrato bater com o boleto.</p> : null}
      </div>
    </div>
  ) : null;

  return (
    <Card id="situacao-assinatura" className="scroll-mt-24">
      <CardHeader>
        <CardTitle>Situação da assinatura</CardTitle>
        <CardDescription>{canChoose ? "Escolha quando as cobranças deste contrato podem ser geradas." : "Este contrato é cobrado antes da assinatura."}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 pt-0">
        {canChoose ? (
          <div role="radiogroup" aria-label="Situação da assinatura" className="@container">
            <div className="grid gap-2 @xl:grid-cols-3">
              {options.map(({ value, label, text, icon: Icon }) => (
                <label
                  key={value}
                  className={cn(
                    "flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand",
                    choice === value ? "border-brand bg-brand-soft/60" : "border-border hover:bg-surface-hover",
                  )}
                >
                  <input type="radio" name={`situacao-${contract.id}`} value={value} checked={choice === value} disabled={pending} onChange={() => setChoice(value)} className="sr-only" />
                  <Icon className={cn("mt-0.5 size-4 shrink-0", choice === value ? "text-brand-fg" : "text-muted")} aria-hidden />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{label}</span>
                    <span className="block text-xs text-muted">{text}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>
        ) : null}

        {!canChoose || choice === "antes" ? notice : null}

        {canChoose && choice === "enviar" ? (
          early ? (
            hasBillings ? (
              <p className="text-sm text-muted">Já há cobranças geradas antes da assinatura. Para voltar a esperar a assinatura, cancele as cobranças primeiro. O envio para assinatura segue liberado no cartão «Assinatura».</p>
            ) : (
              <Button variant="outline" loading={pending} className="h-11 self-start md:h-9" onClick={() => run(() => clearBillingBeforeSignatureAction({ contractId: contract.id }), "As cobranças voltam a esperar a assinatura")}>
                <Undo2 /> Voltar a esperar a assinatura
              </Button>
            )
          ) : (
            <p className="text-sm text-muted">Envie o documento pelo cartão «Assinatura». Depois que todos assinarem, o botão «Gerar cobranças» aparece.</p>
          )
        ) : null}

        {canChoose && choice === "antes" ? (
          early && !editing ? (
            <Button variant="outline" className="h-11 self-start md:h-9" onClick={() => setEditing(true)}>
              Alterar prazo ou motivo
            </Button>
          ) : (
            <EarlyBillingForm contractId={contract.id} current={early} onClose={early ? () => setEditing(false) : undefined} />
          )
        ) : null}

        {canChoose && choice === "fora" ? <SignedOutsideForm contract={contract} hideValues={hideValues} /> : null}
      </CardContent>
    </Card>
  );
}

function EarlyBillingForm({ contractId, current, onClose }: { contractId: string; current: Contract["billingBeforeSignature"]; onClose?: () => void }) {
  const id = React.useId();
  const today = dateKey(new Date());
  const limits = earlyBillingLimits(today);
  const [reason, setReason] = React.useState(current?.reason ?? "");
  const [signBy, setSignBy] = React.useState(current && current.signBy >= today ? current.signBy : limits.suggested);
  const { pending, run } = useFinanceAction();
  const ready = reason.trim().length >= EARLY_BILLING_REASON_MIN && signBy >= today && signBy <= limits.max;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const ok = await run(() => setBillingBeforeSignatureAction({ contractId, reason: reason.trim(), signBy }), (d) => (d.extended ? "Prazo para assinar atualizado" : "Cobrança liberada: gere as cobranças no cartão «Cobrança»"));
    if (ok) onClose?.();
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_190px]">
        <FormField label="Motivo" htmlFor={`${id}-r`} required hint={`Mínimo de ${EARLY_BILLING_REASON_MIN} caracteres. Fica no histórico com o seu nome.`}>
          <Textarea id={`${id}-r`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="Ex.: cliente já usa o sistema e o contrato está com o jurídico dele" />
        </FormField>
        <FormField label="Assinar até" htmlFor={`${id}-d`} required hint="Vencido o prazo, o vendedor recebe uma tarefa. As cobranças não param.">
          <DateInput id={`${id}-d`} value={signBy} min={today} max={limits.max} onChange={(e) => setSignBy(e.target.value)} className="h-11 md:h-9" />
        </FormField>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={pending} disabled={!ready} className="h-11 md:h-9">
          {current ? "Salvar" : "Liberar cobrança"}
        </Button>
        {onClose ? (
          <Button type="button" variant="outline" onClick={onClose} disabled={pending} className="h-11 md:h-9">
            Cancelar
          </Button>
        ) : null}
      </div>
    </form>
  );
}

const ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp";

function fileProblem(file: File): string | null {
  const mime = clientDocumentMimeType(file.name);
  if (mime !== "application/pdf" && !mime?.startsWith("image/")) return "Anexe o contrato em PDF ou imagem (JPG, PNG).";
  if (file.size === 0) return "O arquivo está vazio.";
  if (file.size > CLIENT_DOCUMENT_MAX_BYTES) return `O arquivo passa do limite de ${formatBytes(CLIENT_DOCUMENT_MAX_BYTES)}.`;
  return null;
}

function SignedOutsideForm({ contract, hideValues }: Pick<SignatureSituationCardProps, "contract" | "hideValues">) {
  const id = React.useId();
  const today = dateKey(new Date());
  const [file, setFile] = React.useState<File | null>(null);
  const [form, setForm] = React.useState({ signedAt: today, signerName: "", note: "" });
  const [progress, setProgress] = React.useState<number | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const { pending, run } = useFinanceAction();
  const busy = pending || progress !== null;
  useLeaveGuard(busy);
  const needsSigner = !contract.signers.some((s) => s.party !== "contratada");
  const noItems = contract.items.length === 0;
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  const pick = (files: File[]) => {
    const next = files[0];
    if (!next) return;
    const problem = fileProblem(next);
    setError(problem);
    if (!problem) setFile(next);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!file) return;
    setError(null);
    setProgress(0);
    let sha256: string;
    let refused: string | null = null;
    try {
      sha256 = await sha256OfBlob(file);
      try {
        await uploadInParts(
          `/api/clientes/${encodeURIComponent(contract.clientId)}/documentos`,
          file,
          { name: file.name, size: file.size, sha256 },
          { complete: { category: "Contrato assinado" }, onProgress: (p) => setProgress(p.total ? Math.round((p.done / p.total) * 100) : 0) },
        );
      } catch (e) {
        // Arquivo que já está na ficha do cliente (anexado antes, ou numa tentativa que parou no meio) é recusado aqui e
        // serve do mesmo jeito: o servidor o acha pelo conteúdo. Se não achar, vale o motivo da recusa.
        if (!(e instanceof TransferError) || e.retryable) throw e;
        refused = e.message;
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha no envio do arquivo.");
      setProgress(null);
      return;
    }
    setProgress(null);
    await run(async () => {
      const result = await registerExternalSignatureAction({ contractId: contract.id, sha256, signedAt: form.signedAt, signerName: form.signerName.trim() || undefined, note: form.note.trim() || undefined });
      return !result.ok && refused && result.error === SIGNED_FILE_NOT_FOUND ? { ok: false as const, error: refused } : result;
    }, "Contrato registrado como assinado: a cobrança está liberada");
  };

  if (noItems) return <p className="rounded-lg border border-warning/35 bg-warning-soft px-3 py-2 text-sm text-warning-fg">Preencha antes os itens do contrato como estão no papel. Depois de assinado, eles só mudam por aditivo.</p>;

  const values = [
    contract.monthlyTotal > 0 ? `${money(contract.monthlyTotal, hideValues)} de mensalidade` : null,
    contract.setupTotal > 0 ? `${money(contract.setupTotal, hideValues)} de adesão` : null,
    contract.hardwareTotal > 0 ? `${money(contract.hardwareTotal, hideValues)} de hardware` : null,
    `vencimento dia ${contract.billingDay}`,
    termLabel(contract.termMonths),
  ].filter(Boolean);

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <p className="rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm">
        <span className="font-medium">Confira com o papel:</span> {values.join(" · ")}. Depois de registrado, isso só muda por aditivo.
      </p>
      <FileDropZone label={file ? "Trocar arquivo" : "Anexar contrato assinado"} hint={file ? `${file.name} · ${formatBytes(file.size)}` : `PDF ou imagem, com a assinatura de todas as partes. Até ${formatBytes(CLIENT_DOCUMENT_MAX_BYTES)}.`} accept={ACCEPT} disabled={busy} onFiles={pick} />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Data da assinatura" htmlFor={`${id}-d`} required>
          <DateInput id={`${id}-d`} value={form.signedAt} max={today} onChange={(e) => set({ signedAt: e.target.value })} className="h-11 md:h-9" />
        </FormField>
        {needsSigner ? (
          <FormField label="Quem assinou pelo cliente" htmlFor={`${id}-s`} required>
            <Input id={`${id}-s`} value={form.signerName} maxLength={120} onChange={(e) => set({ signerName: e.target.value })} className="h-11 md:h-9" />
          </FormField>
        ) : null}
        <FormField label="Observação" htmlFor={`${id}-n`} className={needsSigner ? "sm:col-span-2" : undefined}>
          <Input id={`${id}-n`} value={form.note} maxLength={500} onChange={(e) => set({ note: e.target.value })} placeholder="Opcional" className="h-11 md:h-9" />
        </FormField>
      </div>
      <FormError message={error} />
      <Button type="submit" loading={busy} disabled={!file || !form.signedAt || form.signedAt > today || (needsSigner && !form.signerName.trim())} className="h-11 self-start md:h-9">
        {progress !== null ? `Enviando ${progress}%` : "Registrar como assinado"}
      </Button>
    </form>
  );
}
