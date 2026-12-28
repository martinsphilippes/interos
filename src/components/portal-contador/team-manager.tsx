"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Copy, KeyRound, Mail, Plus, RefreshCw, RotateCw, UserMinus, Users } from "lucide-react";
import type { ActionResult } from "@/domain/types";
import { PARTNER_EXTRA_LABELS, PARTNER_MEMBERSHIP_STATUS_LABELS, PARTNER_ROLES, PARTNER_ROLE_DESCRIPTIONS, PARTNER_ROLE_LABELS, type PartnerExtra, type PartnerRole } from "@/domain/partners/types";
import type { TeamMemberView } from "@/domain/partners/team";
import { PASSWORD_MIN_LENGTH, generateProvisionalPassword, passwordProblem, provisionalPasswordMessage } from "@/domain/partners/password";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";

/** createdPerson: o convite criou o login agora (pessoa nova, ainda sem senha). */
type Delivery = { delivery: string; manualUrl: string | null; partnerUserId?: string; createdPerson?: boolean };

/** Quem recebe a senha provisória (Administração › Parceiros). */
type PasswordTarget = Pick<TeamMemberView, "partnerUserId" | "name" | "email">;
/** Janela da senha aberta; `afterInvite`: aberta sozinha logo depois do convite (com o resultado do envio). */
type PasswordRequest = { target: PasswordTarget; afterInvite?: Delivery };

/** Ações da equipe: as do portal (escritório da sessão) ou as da Administração › Parceiros, com a mesma forma. */
export interface TeamActions {
  invite: (input: { officeId: string; name: string; email: string; phone?: string; role: PartnerRole }) => Promise<ActionResult<Delivery>>;
  resend: (input: { officeId: string; partnerUserId: string }) => Promise<ActionResult<Delivery>>;
  changeRole: (input: { officeId: string; partnerUserId: string; role: PartnerRole }) => Promise<ActionResult<null>>;
  end: (input: { officeId: string; partnerUserId: string; reason?: string }) => Promise<ActionResult<null>>;
  /** Só no portal: libera a um operador algo além da função. É do responsável, e a Intercert não faz por ele. */
  setExtra?: (input: { officeId: string; partnerUserId: string; extra: PartnerExtra; on: boolean }) => Promise<ActionResult<null>>;
  /** Só na Administração › Parceiros: senha provisória para o primeiro acesso sem e-mail. */
  setPassword?: (input: { officeId: string; partnerUserId: string; password: string }) => Promise<ActionResult<null>>;
}

export interface TeamManagerProps {
  officeId: string;
  members: TeamMemberView[];
  /** Quem está vendo (no portal): a própria linha não tem ações (ninguém muda a própria função nem se desliga). */
  selfId?: string;
  can: { invite: boolean; edit: boolean; end: boolean; password?: boolean };
  /** O que o responsável pode liberar a um operador, conforme os módulos do escritório. */
  extras?: readonly PartnerExtra[];
  actions: TeamActions;
  audience: "interno" | "parceiro";
  /** Função sugerida no convite (o primeiro login de um escritório é o responsável). */
  defaultRole?: PartnerRole;
  /**
   * Senha provisória (Administração › Parceiros): endereço de entrada configurado para a mensagem pronta e se o
   * escritório já está ativo (sem isso a pessoa não entra, e a janela avisa).
   */
  passwordContext?: { loginUrl: string | null; officeActive: boolean };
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

export function TeamManager({ officeId, members, selfId, can, extras = [], actions, audience, defaultRole = "operador", passwordContext }: TeamManagerProps) {
  const router = useRouter();
  const [inviteOpen, setInviteOpen] = React.useState(false);
  const [ending, setEnding] = React.useState<TeamMemberView | null>(null);
  const [passwordFor, setPasswordFor] = React.useState<PasswordRequest | null>(null);
  const canSetPassword = Boolean(can.password && actions.setPassword);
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
  const setExtra = (m: TeamMemberView, extra: PartnerExtra, on: boolean) =>
    run(`${extra}:${m.partnerUserId}`, () => actions.setExtra!({ officeId, partnerUserId: m.partnerUserId, extra, on }), () => toast.success(on ? `${m.name} já pode usar: ${PARTNER_EXTRA_LABELS[extra]}.` : `${m.name} não vê mais: ${PARTNER_EXTRA_LABELS[extra]}.`));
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
                : "Pessoas com acesso ao Portal do Contador neste escritório. O convite cria o login; em “Definir senha” você entrega uma senha provisória, que a pessoa pode trocar pela dela no primeiro acesso."}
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
                    <p className="text-sm text-muted [overflow-wrap:anywhere]">{m.email}</p>
                    <p className="text-xs text-muted">
                      {m.status === "convidado" ? `Convidado(a) em ${formatDate(m.invitedAt)}` : m.lastLoginAt ? `Último acesso: ${formatDateTime(m.lastLoginAt)}` : m.activatedAt ? `Entrou em ${formatDate(m.activatedAt)}` : null}
                    </p>
                    {/* "Reenviar convite" fica junto da data do convite: à direita ele empurrava a função da convidada para
                        fora da coluna das outras linhas. */}
                    {can.invite && !self && m.status === "convidado" ? (
                      <Button size="sm" variant="outline" className="mt-2" loading={busy === `resend:${m.partnerUserId}`} disabled={busy !== null} onClick={() => void resend(m)}>
                        <RotateCw /> Reenviar convite
                      </Button>
                    ) : null}
                    {m.role === "operador"
                      ? extras.map((x) =>
                          can.edit && editable && actions.setExtra ? (
                            <label key={x} className="mt-2 flex min-h-[44px] w-fit cursor-pointer items-center gap-2 text-sm text-foreground md:min-h-0">
                              <Switch size="sm" checked={m.extras?.includes(x) ?? false} disabled={busy !== null} onCheckedChange={(on) => void setExtra(m, x, on)} aria-label={`${PARTNER_EXTRA_LABELS[x]}: acesso de ${m.name}`} />
                              {PARTNER_EXTRA_LABELS[x]}
                            </label>
                          ) : m.extras?.includes(x) ? (
                            <Badge key={x} size="sm" variant="muted" className="mt-2">
                              {PARTNER_EXTRA_LABELS[x]}
                            </Badge>
                          ) : null,
                        )
                      : null}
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
                    {canSetPassword && !self && (m.status === "ativo" || m.status === "convidado") ? (
                      <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => setPasswordFor({ target: m })}>
                        <KeyRound /> Definir senha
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
        passwordNext={canSetPassword}
        onSubmit={async (form) => {
          const result = await actions.invite({ officeId, ...form });
          if (!result.ok) return result.error;
          setInviteOpen(false);
          router.refresh();
          if (canSetPassword && result.data.partnerUserId && result.data.createdPerson) {
            // Login novo (ainda sem senha): já abre a senha provisória, para o primeiro acesso sem e-mail. Quem já tinha
            // login (de outro escritório) não abre sozinho: trocar a senha dele derrubaria o acesso nos outros escritórios.
            if (result.data.delivery === "enviada") toast.success(`Convite enviado para ${form.email}.`);
            setPasswordFor({ target: { partnerUserId: result.data.partnerUserId, name: form.name.trim(), email: form.email.trim().toLowerCase() }, afterInvite: result.data });
          } else {
            deliveryToast(result.data, `Convite enviado para ${form.email}.`);
          }
          return null;
        }}
      />

      {canSetPassword ? (
        <SetPasswordDialog
          target={passwordFor?.target ?? null}
          loginUrl={passwordContext?.loginUrl ?? null}
          officeActive={passwordContext?.officeActive ?? true}
          onClose={(done) => {
            const request = passwordFor;
            setPasswordFor(null);
            // Aberta sozinha depois do convite e fechada sem definir a senha: a pessoa ainda não recebeu nada.
            if (!done && request?.afterInvite && request.afterInvite.delivery !== "enviada") {
              toast.warning(`${request.target.name} ainda não recebeu o acesso: use “Definir senha” na linha dela ou reenvie o convite.`);
            }
          }}
          onSubmit={async (target, password) => {
            if (!actions.setPassword) return "Ação indisponível.";
            const result = await actions.setPassword({ officeId, partnerUserId: target.partnerUserId, password });
            if (!result.ok) return result.error;
            router.refresh();
            return null;
          }}
        />
      ) : null}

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

function InviteDialog({
  open,
  onOpenChange,
  defaultRole,
  passwordNext,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultRole: PartnerRole;
  /** Administração › Parceiros: depois do convite abre a senha provisória (primeiro acesso sem e-mail). */
  passwordNext: boolean;
  onSubmit: (form: InviteForm) => Promise<string | null>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Montado só aberto: cada abertura começa com o formulário limpo. */}
      <DialogContent size="md">{open ? <InviteFormBody defaultRole={defaultRole} passwordNext={passwordNext} onCancel={() => onOpenChange(false)} onSubmit={onSubmit} /> : null}</DialogContent>
    </Dialog>
  );
}

function InviteFormBody({ defaultRole, passwordNext, onCancel, onSubmit }: { defaultRole: PartnerRole; passwordNext: boolean; onCancel: () => void; onSubmit: (form: InviteForm) => Promise<string | null> }) {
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
          {passwordNext ? (
            "Depois de convidar, você define a senha provisória e copia a mensagem pronta para mandar à pessoa (WhatsApp ou e-mail). No primeiro acesso, ela pode criar a própria senha."
          ) : (
            <>
              A pessoa recebe um e-mail para criar a senha em <span className="whitespace-nowrap">“Ativar minha conta”</span>. O link não leva senha nem código.
            </>
          )}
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

function SetPasswordDialog({
  target,
  loginUrl,
  officeActive,
  onClose,
  onSubmit,
}: {
  target: PasswordTarget | null;
  loginUrl: string | null;
  officeActive: boolean;
  /** done: a senha foi definida nesta abertura. */
  onClose: (done: boolean) => void;
  onSubmit: (target: PasswordTarget, password: string) => Promise<string | null>;
}) {
  const done = React.useRef(false);
  // Gravando: a janela não fecha (senão o aviso de "não recebeu o acesso" sairia com a senha sendo definida).
  const busy = React.useRef(false);
  React.useEffect(() => {
    if (target) done.current = false;
  }, [target]);
  const close = () => {
    onClose(done.current);
    done.current = false;
  };
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && !busy.current && close()}>
      {/* Montado só aberto: cada abertura começa com uma senha nova sorteada. */}
      <DialogContent size="md">
        {target ? (
          <SetPasswordBody
            target={target}
            loginUrl={loginUrl}
            officeActive={officeActive}
            onDone={() => {
              done.current = true;
            }}
            onBusy={(value) => {
              busy.current = value;
            }}
            onClose={close}
            onSubmit={onSubmit}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Senha provisória: já vem sorteada (dá para trocar ou digitar outra) e aparece por inteiro, porque quem define precisa
 * passá-la adiante. Depois de gravar, a mensagem pronta (link, e-mail e senha) fica para copiar e mandar à pessoa.
 */
function SetPasswordBody({
  target,
  loginUrl: configuredLoginUrl,
  officeActive,
  onDone,
  onBusy,
  onClose,
  onSubmit,
}: {
  target: PasswordTarget;
  loginUrl: string | null;
  officeActive: boolean;
  onDone: () => void;
  onBusy: (busy: boolean) => void;
  onClose: () => void;
  onSubmit: (target: PasswordTarget, password: string) => Promise<string | null>;
}) {
  const [password, setPassword] = React.useState(() => generateProvisionalPassword());
  // Digitada à mão: como a pessoa pode seguir com a provisória no primeiro acesso, uma senha fraca pode virar a definitiva.
  const [typed, setTyped] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const first = target.name.trim().split(/\s+/)[0] || target.name;
  // O endereço configurado do INTEROS (o mesmo dos convites); sem ele, o desta janela.
  const loginUrl = configuredLoginUrl ?? `${typeof window === "undefined" ? "" : window.location.origin}/login`;
  const message = provisionalPasswordMessage({ name: target.name, email: target.email, password, loginUrl });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const problem = passwordProblem(password);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    onBusy(true);
    startTransition(async () => {
      try {
        const failure = await onSubmit(target, password);
        if (failure) setError(failure);
        else {
          onDone();
          setDone(true);
        }
      } finally {
        onBusy(false);
      }
    });
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      toast.success("Mensagem copiada. Cole no WhatsApp ou no e-mail.");
    } catch {
      toast.error("Não foi possível copiar. Selecione o texto e copie.");
    }
  };

  if (done) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <DialogHeader>
          <DialogTitle>Senha definida</DialogTitle>
          <DialogDescription>Mande a mensagem abaixo para {first}. No primeiro acesso, a pessoa pode criar a própria senha ou seguir com esta.</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3 py-3">
          {!officeActive ? <OfficeNotActiveNotice /> : null}
          <Textarea readOnly value={message} rows={8} aria-label={`Mensagem para ${target.name}`} className="font-mono text-sm" onFocus={(e) => e.currentTarget.select()} />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Concluir
          </Button>
          <Button type="button" onClick={() => void copy()}>
            <Copy /> Copiar mensagem
          </Button>
        </DialogFooter>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>Definir senha de {first}</DialogTitle>
        <DialogDescription>
          Senha provisória para entrar no portal sem depender de e-mail. No primeiro acesso, a pessoa pode criar a própria senha ou seguir com esta. Se ela já tinha uma senha ou
          estava com o portal aberto, a senha antiga deixa de valer e as sessões abertas caem.
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4 py-3">
        {!officeActive ? <OfficeNotActiveNotice /> : null}
        <FormField label="Senha provisória" htmlFor="provisional-password" required hint={`Mínimo de ${PASSWORD_MIN_LENGTH} caracteres. Login: ${target.email}`} error={error ?? undefined}>
          <div className="flex gap-2">
            <Input
              id="provisional-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setTyped(true);
              }}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              maxLength={72}
              className="font-mono"
              invalid={Boolean(error)}
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setPassword(generateProvisionalPassword());
                setTyped(false);
              }}
              aria-label="Sortear outra senha"
            >
              <RefreshCw /> Outra
            </Button>
          </div>
        </FormField>
        {typed ? (
          <p role="note" className="-mt-2 text-xs text-warning-fg">
            A pessoa pode continuar com esta senha. Prefira a sorteada (botão “Outra”).
          </p>
        ) : null}
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending}>
          Definir senha
        </Button>
      </DialogFooter>
    </form>
  );
}

/** O login só aceita escritório ativo: sem isso a pessoa vê "nenhum escritório ativo" ao entrar com a senha. */
function OfficeNotActiveNotice() {
  return (
    <p role="note" className="rounded-lg border border-warning/35 bg-warning-soft px-3 py-2 text-sm text-warning-fg">
      O escritório ainda não está <strong>Ativo</strong>: a pessoa só consegue entrar depois que você mudar a situação para Ativo (botão “Mudar situação”).
    </p>
  );
}
