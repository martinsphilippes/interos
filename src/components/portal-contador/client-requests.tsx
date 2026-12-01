"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { PencilLine, UserPlus } from "lucide-react";
import type { ActionResult } from "@/domain/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";

type Action = (input: Record<string, unknown>) => Promise<ActionResult<{ id: string }>>;

/** Máscara de CPF ou CNPJ enquanto digita (o servidor confere os dígitos verificadores). */
function maskDocument(value: string): string {
  const d = value.replace(/\D/g, "").slice(0, 14);
  if (d.length <= 11) {
    return d
      .replace(/^(\d{3})(\d)/, "$1.$2")
      .replace(/^(\d{3})\.(\d{3})(\d)/, "$1.$2.$3")
      .replace(/\.(\d{3})(\d)/, ".$1-$2");
  }
  return d
    .replace(/^(\d{2})(\d)/, "$1.$2")
    .replace(/^(\d{2})\.(\d{3})(\d)/, "$1.$2.$3")
    .replace(/\.(\d{3})(\d)/, ".$1/$2")
    .replace(/(\d{4})(\d)/, "$1-$2");
}

function useSubmit(action: Action, payload: () => Record<string, unknown>, onDone: () => void, successText: string) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await action(payload());
      if (!result.ok) return setError(result.error);
      toast.success(successText);
      onDone();
      router.refresh();
    });
  };
  return { error, pending, submit };
}

/** Cadastrar cliente na carteira: fica aguardando a Intercert, fora do funil, até ela aprovar (decisão D-C2). */
export function RegisterClientDialog({ officeId, action }: { officeId: string; action: Action }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <UserPlus /> Cadastrar cliente
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="lg">{open ? <RegisterForm officeId={officeId} action={action} onClose={() => setOpen(false)} /> : null}</DialogContent>
      </Dialog>
    </>
  );
}

function RegisterForm({ officeId, action, onClose }: { officeId: string; action: Action; onClose: () => void }) {
  const [f, setF] = React.useState({ document: "", tradeName: "", legalName: "", contactName: "", email: "", phone: "", city: "", state: "", note: "" });
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const { error, pending, submit } = useSubmit(action, () => ({ officeId, ...f, state: f.state.toUpperCase() || undefined }), onClose, "Cliente enviado à Intercert");
  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>Cadastrar cliente</DialogTitle>
        <DialogDescription>O cliente fica na sua carteira aguardando a Intercert. Você acompanha em “Enviados à Intercert”.</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-4 py-3 sm:grid-cols-2">
        <FormField label="CPF ou CNPJ" htmlFor="rc-document" required>
          <Input id="rc-document" autoFocus value={f.document} onChange={(e) => set("document", maskDocument(e.target.value))} required inputMode="numeric" placeholder="Só números" />
        </FormField>
        <FormField label="Nome do cliente" htmlFor="rc-trade" required>
          <Input id="rc-trade" value={f.tradeName} onChange={(e) => set("tradeName", e.target.value)} required minLength={2} maxLength={160} placeholder="Nome fantasia" />
        </FormField>
        <FormField label="Razão social" htmlFor="rc-legal" className="sm:col-span-2">
          <Input id="rc-legal" value={f.legalName} onChange={(e) => set("legalName", e.target.value)} maxLength={200} />
        </FormField>
        <FormField label="Contato no cliente" htmlFor="rc-contact" required>
          <Input id="rc-contact" value={f.contactName} onChange={(e) => set("contactName", e.target.value)} required minLength={2} maxLength={120} placeholder="Nome de quem fala pelo cliente" />
        </FormField>
        <FormField label="Telefone" htmlFor="rc-phone" hint="Telefone ou e-mail.">
          <Input id="rc-phone" value={f.phone} onChange={(e) => set("phone", e.target.value)} maxLength={30} inputMode="tel" />
        </FormField>
        <FormField label="E-mail" htmlFor="rc-email">
          <Input id="rc-email" type="email" value={f.email} onChange={(e) => set("email", e.target.value)} maxLength={200} />
        </FormField>
        <div className="grid grid-cols-[1fr_80px] gap-3">
          <FormField label="Cidade" htmlFor="rc-city">
            <Input id="rc-city" value={f.city} onChange={(e) => set("city", e.target.value)} maxLength={80} />
          </FormField>
          <FormField label="UF" htmlFor="rc-state">
            <Input id="rc-state" value={f.state} onChange={(e) => set("state", e.target.value.slice(0, 2))} maxLength={2} />
          </FormField>
        </div>
        <FormField label="Observação para a Intercert" htmlFor="rc-note" className="sm:col-span-2">
          <Textarea id="rc-note" value={f.note} onChange={(e) => set("note", e.target.value)} rows={2} maxLength={1000} />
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
          Enviar à Intercert
        </Button>
      </DialogFooter>
    </form>
  );
}

export interface CorrectionInitial {
  tradeName?: string;
  legalName?: string;
  phone?: string;
  whatsapp?: string;
  email?: string;
  website?: string;
  address?: { street?: string; number?: string; complement?: string; district?: string; city?: string; state?: string; zip?: string };
}

/** Pedir correção do cadastro (decisão D-C1): a Intercert confere e grava; nada muda antes disso. */
export function CorrectionDialog({ officeId, clientId, initial, action }: { officeId: string; clientId: string; initial: CorrectionInitial; action: Action }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <PencilLine /> Pedir correção
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="lg">{open ? <CorrectionForm officeId={officeId} clientId={clientId} initial={initial} action={action} onClose={() => setOpen(false)} /> : null}</DialogContent>
      </Dialog>
    </>
  );
}

function CorrectionForm({ officeId, clientId, initial, action, onClose }: { officeId: string; clientId: string; initial: CorrectionInitial; action: Action; onClose: () => void }) {
  const a = initial.address ?? {};
  const [f, setF] = React.useState({
    tradeName: initial.tradeName ?? "",
    legalName: initial.legalName ?? "",
    phone: initial.phone ?? "",
    whatsapp: initial.whatsapp ?? "",
    email: initial.email ?? "",
    website: initial.website ?? "",
    street: a.street ?? "",
    number: a.number ?? "",
    complement: a.complement ?? "",
    district: a.district ?? "",
    city: a.city ?? "",
    state: a.state ?? "",
    zip: a.zip ?? "",
    note: "",
  });
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const { error, pending, submit } = useSubmit(
    action,
    () => ({
      officeId,
      clientId,
      tradeName: f.tradeName,
      legalName: f.legalName,
      phone: f.phone,
      whatsapp: f.whatsapp,
      email: f.email,
      website: f.website,
      address: { street: f.street, number: f.number, complement: f.complement, district: f.district, city: f.city, state: f.state.toUpperCase(), zip: f.zip },
      note: f.note,
    }),
    onClose,
    "Pedido de correção enviado à Intercert",
  );
  const field = (k: keyof typeof f, label: string, opts: { max?: number; span?: boolean; mode?: React.HTMLAttributes<HTMLInputElement>["inputMode"] } = {}) => (
    <FormField label={label} htmlFor={`cc-${k}`} className={opts.span ? "sm:col-span-2" : undefined}>
      <Input id={`cc-${k}`} value={f[k]} onChange={(e) => set(k, e.target.value)} maxLength={opts.max ?? 200} inputMode={opts.mode} />
    </FormField>
  );
  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>Pedir correção do cadastro</DialogTitle>
        <DialogDescription>Altere só o que está errado. A Intercert confere e grava; até lá, o cadastro continua como está.</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-4 py-3 sm:grid-cols-2">
        {field("tradeName", "Nome fantasia", { max: 160 })}
        {field("legalName", "Razão social")}
        {field("phone", "Telefone", { max: 30, mode: "tel" })}
        {field("whatsapp", "WhatsApp", { max: 30, mode: "tel" })}
        {field("email", "E-mail")}
        {field("website", "Site")}
        {field("street", "Rua", { max: 160 })}
        <div className="grid grid-cols-2 gap-3">
          {field("number", "Número", { max: 20 })}
          {field("complement", "Complemento", { max: 80 })}
        </div>
        {field("district", "Bairro", { max: 80 })}
        <div className="grid grid-cols-[1fr_70px_110px] gap-3">
          {field("city", "Cidade", { max: 80 })}
          {field("state", "UF", { max: 2 })}
          {field("zip", "CEP", { max: 12, mode: "numeric" })}
        </div>
        <FormField label="Observação para a Intercert" htmlFor="cc-note" className="sm:col-span-2">
          <Textarea id="cc-note" value={f.note} onChange={(e) => set("note", e.target.value)} rows={2} maxLength={1000} />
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
          Enviar pedido
        </Button>
      </DialogFooter>
    </form>
  );
}
