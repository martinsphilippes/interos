"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Mail, Plus, RotateCw, UserMinus, Users } from "lucide-react";
import type { ActionResult } from "@/domain/types";
import { PARTNER_MEMBERSHIP_STATUS_LABELS, PARTNER_ROLES, PARTNER_ROLE_DESCRIPTIONS, PARTNER_ROLE_LABELS, type PartnerRole } from "@/domain/partners/types";
import type { TeamMemberView } from "@/domain/partners/team";
import { formatDate, formatDateTime } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";

type Delivery = { delivery: string; manualUrl: string | null };

/** Ações da equipe: as do portal (escritório da sessão) ou as da Administração › Parceiros, com a mesma forma. */
export interface TeamActions {
  invite: (input: { officeId: string; name: string; email: string; phone?: string; role: PartnerRole }) => Promise<ActionResult<Delivery>>;
  resend: (input: { officeId: string; partnerUserId: string }) => Promise<ActionResult<Delivery>>;
  changeRole: (input: { officeId: string; partnerUserId: string; role: PartnerRole }) => Promise<ActionResult<null>>;
  end: (input: { officeId: string; partnerUserId: string; reason?: string }) => Promise<ActionResult<null>>;
}

export interface TeamManagerProps {
  officeId: string;
  members: TeamMemberView[];
  /** Quem está vendo (no portal): a própria linha não tem ações (ninguém muda a própria função nem se desliga). */
  selfId?: string;
  can: { invite: boolean; edit: boolean; end: boolean };
  actions: TeamActions;
  audience: "interno" | "parceiro";
  /** Função sugerida no convite (o primeiro login de um escritório é o responsável). */
  defaultRole?: PartnerRole;
}

/** Aviso quando o e-mail não está configurado: a mensagem pronta abre no e-mail de quem convidou. */
function deliveryToast(result: Delivery, sentText: string) {
  if (result.delivery === "enviada") {
    toast.success(sentText);
    return;
  }
  if (result.manualUrl) {
    toast.warning("O envio automático de e-mail não está ligado. Abrimos a mensagem pronta no seu e-mail: confira e envie.");
    window.open(result.manualUrl, "_blank", "noopener");
    return;
  }
  toast.warning("Convite registrado, mas o e-mail não saiu. Tente reenviar mais tarde.");
}

export function TeamManager({ officeId, members, selfId, can, actions, audience, defaultRole = "operador" }: TeamManagerProps) {
  const router = useRouter();
  const [inviteOpen, setInviteOpen] = React.useState(false);
  const [ending, setEnding] = React.useState<TeamMemberView | null>(null);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);

  const run = async <T,>(key: string, fn: () => Promise<ActionResult<T>>, onOk: (data: T) => void) => {
    setBusy(key);
    try {
      const result = await fn();
      if (!result.ok) {
        toast.error(result.error);
        return false;
      }
      onOk(result.data);
      router.refresh();
      return true;
    } finally {
      setBusy(null);
    }
  };

  const changeRole = (m: TeamMemberView, role: PartnerRole) =>
    run(`role:${m.partnerUserId}`, () => actions.changeRole({ officeId, partnerUserId: m.partnerUserId, role }), () => toast.success(`${m.name} agora é ${PARTNER_ROLE_LABELS[role]}.`));
  const resend = (m: TeamMemberView) =>
    run(`resend:${m.partnerUserId}`, () => actions.resend({ officeId, partnerUserId: m.partnerUserId }), (data) => deliveryToast(data, `Convite reenviado para ${m.email}.`));

  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-foreground">Pessoas com acesso</h2>
            <p className="text-sm text-muted">
              {audience === "parceiro"
                ? "Cada pessoa recebe um e-mail com o caminho para criar a senha. A função define o que ela pode fazer no portal."
                : "Pessoas com acesso ao Portal do Contador neste escritório. O convite cria o login e manda o e-mail para criar a senha."}
            </p>
          </div>
          {can.invite ? (
            <Button onClick={() => setInviteOpen(true)}>
              <Plus /> Convidar pessoa
            </Button>
          ) : null}
        </div>

        {members.length === 0 ? (
          <EmptyState size="sm" icon={<Users />} title="Ninguém com acesso ainda" description={can.invite ? "Convide o responsável do escritório para começar." : "Quando alguém for convidado, aparece aqui."} />
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
            {members.map((m) => {
              const self = m.partnerUserId === selfId;
              const editable = !self && (m.status === "ativo" || m.status === "convidado");
              return (
                <li key={m.partnerUserId} className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-foreground">{m.name}</span>
                      {self ? <Badge size="sm" variant="muted">Você</Badge> : null}
                      <Badge size="sm" variant={m.status === "ativo" ? "success" : m.status === "convidado" ? "info" : "muted"}>
                        {PARTNER_MEMBERSHIP_STATUS_LABELS[m.status]}
                      </Badge>
                    </div>
                    <p className="break-all text-sm text-muted">{m.email}</p>
                    <p className="text-xs text-muted">
                      {m.status === "convidado" ? `Convidado(a) em ${formatDate(m.invitedAt)}` : m.lastLoginAt ? `Último acesso: ${formatDateTime(m.lastLoginAt)}` : m.activatedAt ? `Entrou em ${formatDate(m.activatedAt)}` : null}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {can.edit && editable ? (
                      <Select
                        size="sm"
                        aria-label={`Função de ${m.name}`}
                        className="w-40"
                        value={m.role}
                        disabled={busy !== null}
                        onChange={(e) => void changeRole(m, e.target.value as PartnerRole)}
                        options={PARTNER_ROLES.map((r) => ({ value: r, label: PARTNER_ROLE_LABELS[r] }))}
                      />
                    ) : (
                      <Badge variant="outline">{PARTNER_ROLE_LABELS[m.role]}</Badge>
                    )}
                    {can.invite && !self && m.status === "convidado" ? (
                      <Button size="sm" variant="outline" loading={busy === `resend:${m.partnerUserId}`} disabled={busy !== null} onClick={() => void resend(m)}>
                        <RotateCw /> Reenviar convite
                      </Button>
                    ) : null}
                    {can.end && editable ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy !== null}
                        onClick={() => {
                          setReason("");
                          setEnding(m);
                        }}
                      >
                        <UserMinus /> Desligar
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <details className="text-sm text-muted">
          <summary className="cursor-pointer select-none">O que cada função pode fazer</summary>
          <dl className="mt-2 grid gap-2 sm:grid-cols-3">
            {PARTNER_ROLES.map((r) => (
              <div key={r} className="rounded-md border border-border p-3">
                <dt className="font-medium text-foreground">{PARTNER_ROLE_LABELS[r]}</dt>
                <dd>{PARTNER_ROLE_DESCRIPTIONS[r]}</dd>
              </div>
            ))}
          </dl>
        </details>
      </CardContent>

      <InviteDialog
        open={inviteOpen}
        onOpenChange={setInviteOpen}
        defaultRole={defaultRole}
        onSubmit={async (form) => {
          const result = await actions.invite({ officeId, ...form });
          if (!result.ok) return result.error;
          deliveryToast(result.data, `Convite enviado para ${form.email}.`);
          setInviteOpen(false);
          router.refresh();
          return null;
        }}
      />

      <ConfirmDialog
        open={ending !== null}
        onOpenChange={(open) => !open && setEnding(null)}
        title={ending ? `Desligar ${ending.name}?` : "Desligar pessoa"}
        description="O acesso a este escritório acaba na hora. Os registros feitos por ela continuam. Sem outro escritório, o acesso ao portal é desativado."
        confirmLabel="Desligar"
        destructive
        onConfirm={async () => {
          if (!ending) return;
          const target = ending;
          await run(`end:${target.partnerUserId}`, () => actions.end({ officeId, partnerUserId: target.partnerUserId, reason: reason.trim() || undefined }), () => toast.success(`${target.name} foi desligado(a) do escritório.`));
        }}
      >
        <FormField label="Motivo (opcional)" htmlFor="team-end-reason">
          <Textarea id="team-end-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3} placeholder="Ex.: saiu do escritório" />
        </FormField>
      </ConfirmDialog>
    </Card>
  );
}

interface InviteForm {
  name: string;
  email: string;
  phone?: string;
  role: PartnerRole;
}

function InviteDialog({ open, onOpenChange, defaultRole, onSubmit }: { open: boolean; onOpenChange: (open: boolean) => void; defaultRole: PartnerRole; onSubmit: (form: InviteForm) => Promise<string | null> }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Montado só aberto: cada abertura começa com o formulário limpo. */}
      <DialogContent size="md">{open ? <InviteFormBody defaultRole={defaultRole} onCancel={() => onOpenChange(false)} onSubmit={onSubmit} /> : null}</DialogContent>
    </Dialog>
  );
}

function InviteFormBody({ defaultRole, onCancel, onSubmit }: { defaultRole: PartnerRole; onCancel: () => void; onSubmit: (form: InviteForm) => Promise<string | null> }) {
  const [form, setForm] = React.useState<InviteForm>({ name: "", email: "", phone: "", role: defaultRole });
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const failure = await onSubmit({ ...form, phone: form.phone?.trim() || undefined });
      if (failure) setError(failure);
    });
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>Convidar pessoa</DialogTitle>
        <DialogDescription>
          A pessoa recebe um e-mail para criar a senha em <span className="whitespace-nowrap">“Ativar minha conta”</span>. O link não leva senha nem código.
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4 py-3">
        <FormField label="Nome" htmlFor="invite-name" required>
          <Input id="invite-name" autoFocus value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required minLength={2} maxLength={120} placeholder="Ex.: Maria Souza" />
        </FormField>
        <FormField label="E-mail" htmlFor="invite-email" required hint="Será o login da pessoa no portal.">
          <Input id="invite-email" type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} required maxLength={200} autoComplete="off" leadingIcon={<Mail />} />
        </FormField>
        <FormField label="Telefone (opcional)" htmlFor="invite-phone">
          <Input id="invite-phone" value={form.phone ?? ""} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} maxLength={30} inputMode="tel" />
        </FormField>
        <FormField label="Função" htmlFor="invite-role" required hint={PARTNER_ROLE_DESCRIPTIONS[form.role]}>
          <Select id="invite-role" value={form.role} onChange={(e) => setForm((f) => ({ ...f, role: e.target.value as PartnerRole }))} options={PARTNER_ROLES.map((r) => ({ value: r, label: PARTNER_ROLE_LABELS[r] }))} />
        </FormField>
        <FormError message={error} />
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending}>
          Convidar
        </Button>
      </DialogFooter>
    </form>
  );
}
