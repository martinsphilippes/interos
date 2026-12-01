"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowRightLeft } from "lucide-react";
import { PARTNER_OFFICE_STATUSES, PARTNER_OFFICE_STATUS_LABELS, type PartnerOfficeStatus } from "@/domain/partners/types";
import { changePartnerOfficeStatusAction } from "@/server/partners/admin-actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";

const EFFECT: Record<PartnerOfficeStatus, string> = {
  implantacao: "Ninguém do escritório entra no portal enquanto ele estiver em implantação.",
  ativo: "As pessoas com vínculo ativo ou convidado passam a entrar no portal. Exige ao menos um responsável.",
  suspenso: "O acesso de todas as pessoas do escritório cai na hora. Nada é apagado.",
  encerrado: "O acesso cai na hora e o escritório deixa de receber convites e clientes. Nada é apagado.",
};

/** Situação do escritório: ativar, suspender, encerrar ou voltar para implantação (com motivo quando corta o acesso). */
export function OfficeStatusControl({ officeId, status }: { officeId: string; status: PartnerOfficeStatus }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [target, setTarget] = React.useState<PartnerOfficeStatus>(status === "ativo" ? "suspenso" : "ativo");
  const [reason, setReason] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const needsReason = target === "suspenso" || target === "encerrado";

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await changePartnerOfficeStatusAction({ id: officeId, status: target, reason: reason.trim() || undefined });
      if (!result.ok) return setError(result.error);
      toast.success(`Escritório agora está ${PARTNER_OFFICE_STATUS_LABELS[target].toLowerCase()}.`);
      setOpen(false);
      router.refresh();
    });
  };

  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setTarget(status === "ativo" ? "suspenso" : "ativo");
          setReason("");
          setError(null);
          setOpen(true);
        }}
      >
        <ArrowRightLeft /> Mudar situação
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="md">
          <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
            <DialogHeader>
              <DialogTitle>Situação do escritório</DialogTitle>
              <DialogDescription>Hoje: {PARTNER_OFFICE_STATUS_LABELS[status]}.</DialogDescription>
            </DialogHeader>
            <DialogBody className="flex flex-col gap-4 py-3">
              <FormField label="Nova situação" htmlFor="office-status" required hint={EFFECT[target]}>
                <Select
                  id="office-status"
                  value={target}
                  onChange={(e) => setTarget(e.target.value as PartnerOfficeStatus)}
                  options={PARTNER_OFFICE_STATUSES.filter((s) => s !== status).map((s) => ({ value: s, label: PARTNER_OFFICE_STATUS_LABELS[s] }))}
                />
              </FormField>
              <FormField label={needsReason ? "Motivo" : "Motivo (opcional)"} htmlFor="office-status-reason" required={needsReason}>
                <Textarea id="office-status-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} required={needsReason} minLength={needsReason ? 3 : undefined} />
              </FormField>
              <FormError message={error} />
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit" variant={needsReason ? "destructive" : "primary"} loading={pending}>
                Confirmar
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
