"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { PauseCircle, PlayCircle, RefreshCw } from "lucide-react";
import { saveWhatsappAction, setWhatsappPausedAction } from "@/server/conversations/channel-setup-actions";
import type { SecretState, WhatsappSetupStatus } from "@/server/conversations/whatsapp-setup";
import { formatDateTime } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";

const SECRET_PLACEHOLDER: Record<SecretState, string> = {
  tela: "•••• salvo: cole outro para trocar",
  vercel: "•••• vem da Vercel: cole aqui para trocar",
  ilegivel: "Salvo, mas não abre mais: cole de novo",
  falta: "Ainda não preenchido",
};

function channelBadge(s: WhatsappSetupStatus): { label: string; variant: "success" | "warning" | "muted" } {
  if (s.paused) return { label: "Pausado", variant: "warning" };
  if (s.problem) return { label: "Não está enviando", variant: "warning" };
  const has = (x: SecretState) => x === "tela" || x === "vercel";
  if (!has(s.token) && !s.phoneNumberId) return { label: "Não configurado", variant: "muted" };
  return has(s.token) && has(s.appSecret) && has(s.verifyToken) && s.phoneNumberId && s.businessAccountId ? { label: "Preenchido", variant: "success" } : { label: "Falta preencher", variant: "warning" };
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return `interos-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Os dados da Meta do número (Canais e filas › WhatsApp). Segredo vazio mantém o que está salvo. `onSaved` confere o que foi salvo. */
export function WhatsappCredentialsForm({ status, canEdit, onSaved }: { status: WhatsappSetupStatus; canEdit: boolean; onSaved?: () => void }) {
  const router = useRouter();
  const [plain, setPlain] = React.useState({ label: status.label, displayPhone: status.displayPhone, appId: status.appId, businessAccountId: status.businessAccountId, phoneNumberId: status.phoneNumberId });
  const [secrets, setSecrets] = React.useState({ token: "", appSecret: "", verifyToken: "" });
  const [error, setError] = React.useState<string | null>(null);
  const [saving, startSaving] = React.useTransition();
  const [resuming, startResuming] = React.useTransition();
  const [confirm, setConfirm] = React.useState(false);
  const badge = channelBadge(status);

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    startSaving(async () => {
      const r = await saveWhatsappAction({ ...plain, ...secrets });
      if (!r.ok) return setError(r.error);
      setError(null);
      setSecrets({ token: "", appSecret: "", verifyToken: "" });
      toast.success(onSaved ? "Dados do WhatsApp salvos. Conferindo na Meta…" : "Dados do WhatsApp salvos");
      router.refresh();
      onSaved?.();
    });
  };
  const setPaused = async (paused: boolean) => {
    const r = await setWhatsappPausedAction({ paused });
    if (!r.ok) return void toast.error(r.error);
    toast.success(paused ? "WhatsApp pausado" : "WhatsApp retomado");
    router.refresh();
  };

  const text = (key: keyof typeof plain, label: string, hint?: string, extra?: React.ComponentProps<typeof Input>) => (
    <FormField label={label} htmlFor={`wa-${key}`} hint={hint}>
      <Input id={`wa-${key}`} autoComplete="off" value={plain[key]} onChange={(e) => setPlain({ ...plain, [key]: e.target.value })} disabled={!canEdit} {...extra} />
    </FormField>
  );
  const secret = (key: "token" | "appSecret", label: string, hint: string) => (
    <FormField label={label} htmlFor={`wa-${key}`} hint={hint}>
      <Input id={`wa-${key}`} type="password" autoComplete="new-password" value={secrets[key]} onChange={(e) => setSecrets({ ...secrets, [key]: e.target.value })} placeholder={SECRET_PLACEHOLDER[status[key]]} disabled={!canEdit} />
    </FormField>
  );

  return (
    <form onSubmit={save} className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4" aria-label="Dados da Meta">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">Dados da Meta</h2>
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </div>
      {status.problem ? (
        <p role="status" className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning-fg">
          {status.problem}
        </p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        {text("label", "Rótulo (opcional)", undefined, { placeholder: "Atendimento" })}
        {text("displayPhone", "Telefone de exibição (opcional)", undefined, { placeholder: "+55 71 99999-0000", inputMode: "tel" })}
        {text("appId", "App ID", "Do app que recebe (o que tem o webhook).", { inputMode: "numeric" })}
        {text("businessAccountId", "WABA ID", "ID da conta do WhatsApp Business.", { inputMode: "numeric" })}
        <div className="sm:col-span-2">{text("phoneNumberId", "Phone Number ID", "ID que a Meta dá ao número. Não é o telefone, e cada número tem o seu, mesmo na mesma conta.", { inputMode: "numeric" })}</div>
        {secret("appSecret", "App Secret", "Do app que recebe: Configurações do app › Básico.")}
        {secret("token", "Access Token", "Do usuário do sistema, gerado pelo app que envia, sem validade.")}
        <div className="sm:col-span-2">
          <FormField label="Verify Token" htmlFor="wa-verifyToken" hint="Um texto só do INTEROS: não repita o de outro sistema. O mesmo vai no webhook do app que recebe.">
            <div className="flex gap-2">
              <Input id="wa-verifyToken" autoComplete="off" value={secrets.verifyToken} onChange={(e) => setSecrets({ ...secrets, verifyToken: e.target.value })} placeholder={SECRET_PLACEHOLDER[status.verifyToken]} disabled={!canEdit} />
              {canEdit ? (
                <Button type="button" variant="outline" onClick={() => setSecrets({ ...secrets, verifyToken: randomToken() })}>
                  <RefreshCw /> Gerar
                </Button>
              ) : null}
            </div>
          </FormField>
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-danger-fg">
          {error}
        </p>
      ) : null}
      {canEdit ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" loading={saving}>
            Salvar
          </Button>
          {status.paused ? (
            <Button type="button" variant="outline" loading={resuming} onClick={() => startResuming(() => setPaused(false))}>
              <PlayCircle /> Retomar canal
            </Button>
          ) : (
            <Button type="button" variant="outline" onClick={() => setConfirm(true)} disabled={saving}>
              <PauseCircle /> Pausar canal
            </Button>
          )}
        </div>
      ) : null}
      <p className="text-xs text-muted">
        {status.updatedAt ? `Última mudança por ${status.updatedByName} em ${formatDateTime(status.updatedAt)}. ` : ""}Os segredos ficam cifrados no servidor. O que for salvo aqui vale na hora, sem deploy.
      </p>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Pausar o WhatsApp?"
        description="Nada mais sai pela Meta (respostas, mensagens automáticas, cobranças e boletos) até retomar. As mensagens dos clientes continuam chegando, e os dados ficam guardados."
        confirmLabel="Pausar canal"
        onConfirm={() => setPaused(true)}
      />
    </form>
  );
}
