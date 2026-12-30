"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus } from "lucide-react";
import { createPartnerOfficeAction, updatePartnerOfficeAction } from "@/server/partners/admin-actions";
import type { Option } from "@/server/partners/admin-queries";
import { ASSISTANT_MAX_MONTHLY_QUESTIONS, ASSISTANT_MONTHLY_QUESTIONS } from "@/domain/partners/office-assistant";
import { CHAT_NUMBERS_DEFAULT, CHAT_NUMBERS_MAX } from "@/domain/partners/office-chat";
import { DRIVE_DEFAULT_QUOTA_GB, DRIVE_MAX_QUOTA_GB } from "@/domain/partners/office-drive";
import { XML_NOTES_DEFAULT, XML_NOTES_MAX, XML_NOTES_MIN } from "@/domain/partners/xml-import";
import { formatNumber } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";

export interface PartnerOfficeValues {
  name: string;
  legalName: string;
  document: string;
  email: string;
  phone: string;
  salesRepId: string;
  /** Licenças "a vencer": dias (texto do campo; vazio = padrão). */
  licenseWindowDays: string;
  /** Espaço no DriveInter, em GB (texto do campo; vazio = padrão). */
  driveQuotaGb: string;
  /** Perguntas por mês ao Assistente de IA (texto do campo; vazio = padrão). */
  assistantQuestions: string;
  /** Notas guardadas no XMLInter (texto do campo; vazio = padrão). */
  xmlNotes: string;
  /** Números de WhatsApp no ConnectInter (texto do campo; vazio = padrão). */
  chatNumbers: string;
}

const EMPTY: PartnerOfficeValues = { name: "", legalName: "", document: "", email: "", phone: "", salesRepId: "", licenseWindowDays: "", driveQuotaGb: "", assistantQuestions: "", xmlNotes: "", chatNumbers: "" };
const numberOf = (v: string) => (v.trim() ? Number(v) : undefined);

/** Máscara de CNPJ enquanto digita (o servidor confere os dígitos verificadores). */
function maskCnpj(value: string): string {
  const d = value.replace(/\D/g, "").slice(0, 14);
  return d
    .replace(/^(\d{2})(\d)/, "$1.$2")
    .replace(/^(\d{2})\.(\d{3})(\d)/, "$1.$2.$3")
    .replace(/\.(\d{3})(\d)/, ".$1/$2")
    .replace(/(\d{4})(\d)/, "$1-$2");
}

/** Cadastrar escritório (botão "Novo escritório") ou editar os dados (botão "Editar dados"). */
export function PartnerOfficeDialog({ officeId, initial, reps }: { officeId?: string; initial?: PartnerOfficeValues; reps: Option[] }) {
  const [open, setOpen] = React.useState(false);
  const editing = Boolean(officeId);
  return (
    <>
      <Button variant={editing ? "outline" : "primary"} onClick={() => setOpen(true)}>
        {editing ? <Pencil /> : <Plus />}
        {editing ? "Editar dados" : "Novo escritório"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="lg">{open ? <OfficeForm officeId={officeId} initial={initial ?? EMPTY} reps={reps} onClose={() => setOpen(false)} /> : null}</DialogContent>
      </Dialog>
    </>
  );
}

function OfficeForm({ officeId, initial, reps, onClose }: { officeId?: string; initial: PartnerOfficeValues; reps: Option[]; onClose: () => void }) {
  const router = useRouter();
  const [form, setForm] = React.useState<PartnerOfficeValues>({ ...initial, document: maskCnpj(initial.document) });
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const set = <K extends keyof PartnerOfficeValues>(key: K, value: PartnerOfficeValues[K]) => setForm((f) => ({ ...f, [key]: value }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const payload = {
      name: form.name,
      legalName: form.legalName || undefined,
      document: form.document,
      email: form.email,
      phone: form.phone || undefined,
      salesRepId: form.salesRepId || undefined,
      licenseWindowDays: numberOf(form.licenseWindowDays),
      driveQuotaGb: numberOf(form.driveQuotaGb),
      assistantQuestions: numberOf(form.assistantQuestions),
      xmlNotes: numberOf(form.xmlNotes),
      chatNumbers: numberOf(form.chatNumbers),
    };
    startTransition(async () => {
      if (officeId) {
        const result = await updatePartnerOfficeAction({ id: officeId, ...payload });
        if (!result.ok) return setError(result.error);
        toast.success("Dados do escritório salvos");
        onClose();
        router.refresh();
        return;
      }
      const result = await createPartnerOfficeAction(payload);
      if (!result.ok) return setError(result.error);
      toast.success("Escritório cadastrado. Convide o responsável e ative quando estiver pronto.");
      onClose();
      router.push(`/admin/parceiros/${result.data.id}`);
    });
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>{officeId ? "Editar escritório" : "Novo escritório parceiro"}</DialogTitle>
        <DialogDescription>
          {officeId ? "Dados cadastrais do escritório." : "O escritório nasce em implantação: convide o responsável e ative quando estiver tudo pronto. Só escritórios contábeis nesta fase."}
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-4 py-3 sm:grid-cols-2">
        <FormField label="Nome do escritório" htmlFor="po-name" required className="sm:col-span-2">
          <Input id="po-name" autoFocus value={form.name} onChange={(e) => set("name", e.target.value)} required minLength={2} maxLength={120} placeholder="Ex.: Alfa Contabilidade" />
        </FormField>
        <FormField label="Razão social" htmlFor="po-legal" className="sm:col-span-2">
          <Input id="po-legal" value={form.legalName} onChange={(e) => set("legalName", e.target.value)} maxLength={200} />
        </FormField>
        <FormField label="CNPJ" htmlFor="po-document" required>
          <Input id="po-document" value={form.document} onChange={(e) => set("document", maskCnpj(e.target.value))} required inputMode="numeric" placeholder="00.000.000/0000-00" />
        </FormField>
        <FormField label="Vendedor responsável" htmlFor="po-rep">
          <Select id="po-rep" value={form.salesRepId} onChange={(e) => set("salesRepId", e.target.value)} placeholder="Sem vendedor" options={reps.map((r) => ({ value: r.id, label: r.label }))} />
        </FormField>
        <FormField label="E-mail do escritório" htmlFor="po-email">
          <Input id="po-email" type="email" value={form.email} onChange={(e) => set("email", e.target.value)} maxLength={200} />
        </FormField>
        <FormField label="Telefone" htmlFor="po-phone">
          <Input id="po-phone" value={form.phone} onChange={(e) => set("phone", e.target.value)} maxLength={30} inputMode="tel" />
        </FormField>
        <FormField label="Licenças a vencer (dias)" htmlFor="po-window" hint="Dias antes do fim da vigência em que a licença aparece como a vencer. Vazio = 30.">
          <Input id="po-window" type="number" min={1} max={180} step={1} value={form.licenseWindowDays} onChange={(e) => set("licenseWindowDays", e.target.value)} placeholder="30" />
        </FormField>
        <FormField label="Espaço no DriveInter (GB)" htmlFor="po-drive" hint={`Quanto o escritório pode guardar de documentos. Vazio = ${DRIVE_DEFAULT_QUOTA_GB}.`}>
          <Input id="po-drive" type="number" min={1} max={DRIVE_MAX_QUOTA_GB} step={1} value={form.driveQuotaGb} onChange={(e) => set("driveQuotaGb", e.target.value)} placeholder={String(DRIVE_DEFAULT_QUOTA_GB)} />
        </FormField>
        <FormField label="Perguntas por mês ao Assistente de IA" htmlFor="po-assistant" hint={`Pergunta com arquivo conta por 3. Vazio = ${ASSISTANT_MONTHLY_QUESTIONS}.`}>
          <Input id="po-assistant" type="number" min={1} max={ASSISTANT_MAX_MONTHLY_QUESTIONS} step={1} value={form.assistantQuestions} onChange={(e) => set("assistantQuestions", e.target.value)} placeholder={String(ASSISTANT_MONTHLY_QUESTIONS)} />
        </FormField>
        <FormField label="Notas guardadas no XMLInter" htmlFor="po-xml" hint={`Quantas notas o escritório pode guardar. Vazio = ${formatNumber(XML_NOTES_DEFAULT)}.`}>
          <Input id="po-xml" type="number" min={XML_NOTES_MIN} max={XML_NOTES_MAX} step={1} value={form.xmlNotes} onChange={(e) => set("xmlNotes", e.target.value)} placeholder={String(XML_NOTES_DEFAULT)} />
        </FormField>
        <FormField label="Números de WhatsApp no ConnectInter" htmlFor="po-chat" hint={`Quantos o escritório pode ter ligados ao mesmo tempo, até ${CHAT_NUMBERS_MAX}. Vazio = ${CHAT_NUMBERS_DEFAULT}.`}>
          <Input id="po-chat" type="number" min={1} max={CHAT_NUMBERS_MAX} step={1} value={form.chatNumbers} onChange={(e) => set("chatNumbers", e.target.value)} placeholder={String(CHAT_NUMBERS_DEFAULT)} />
        </FormField>
        <div className="sm:col-span-2">
          <FormError message={error} />
        </div>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending}>
          {officeId ? "Salvar" : "Cadastrar"}
        </Button>
      </DialogFooter>
    </form>
  );
}
