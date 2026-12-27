"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Copy, Link2, Mail, MessageCircle } from "lucide-react";
import { SHARE_DAYS, SHARE_DEFAULT_DAYS, SHARE_STATE_LABELS } from "@/domain/partners/office-drive";
import { brDate } from "@/domain/partners/office-tasks";
import type { DriveShareRow } from "@/server/accountant-portal/drive";
import type { ShareResult } from "@/server/accountant-portal/drive-actions";
import { formatDateTime } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { useRun, type PortalAction } from "./use-run";

/** Arquivos que vão num link. */
export interface ShareTarget {
  ids: readonly string[];
  names: readonly string[];
  /** Cliente de cada um, para avisar quando misturam. */
  clients: readonly string[];
}

const MAX_NAMES = 5;

/** Cria o link dos arquivos e abre a conversa do WhatsApp já com a mensagem escrita. */
export function ShareDialog({ officeId, target, create, onClose }: { officeId: string; target: ShareTarget | null; create: PortalAction<ShareResult>; onClose: () => void }) {
  return (
    <Dialog open={Boolean(target)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>{target ? <ShareForm key={target.ids.join()} officeId={officeId} target={target} create={create} onClose={onClose} /> : null}</DialogContent>
    </Dialog>
  );
}

function ShareForm({ officeId, target, create, onClose }: { officeId: string; target: ShareTarget; create: PortalAction<ShareResult>; onClose: () => void }) {
  const [days, setDays] = React.useState(String(SHARE_DEFAULT_DAYS));
  const [result, setResult] = React.useState<ShareResult | null>(null);
  const [opening, setOpening] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  const router = useRouter();
  const clients = [...new Set(target.clients)];

  const submit = (whatsapp: boolean) => {
    setOpening(whatsapp);
    setError(null);
    // A aba abre no clique, antes de o link existir: depois, o navegador a bloquearia.
    const tab = whatsapp ? window.open("about:blank", "_blank") : null;
    if (tab) tab.opener = null;
    start(async () => {
      let address: string | null = null;
      try {
        const created = await create({ officeId, ids: target.ids, days: Number(days) });
        if (!created.ok) return setError(created.error);
        address = created.data.whatsapp;
        setResult(created.data);
        router.refresh();
      } finally {
        if (tab && address) tab.location.href = address;
        else tab?.close();
      }
    });
  };
  const copy = async (text: string, message: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(message);
    } catch {
      toast.error("O navegador não deixou copiar. Selecione o texto e copie.");
    }
  };

  if (result) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Link criado</DialogTitle>
          <DialogDescription>Vale até {brDate(result.expiresOn)}. Por segurança, o endereço não aparece de novo: mande agora.</DialogDescription>
        </DialogHeader>
        <DialogBody className="py-3">
          <FormField label="Mensagem" htmlFor="ds-message">
            <Textarea id="ds-message" readOnly value={result.message} rows={Math.min(14, result.message.split("\n").length + 2)} onFocus={(e) => e.target.select()} />
          </FormField>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => copy(result.message, "Mensagem copiada")}>
              <Copy /> Copiar mensagem
            </Button>
            <Button size="sm" variant="outline" onClick={() => copy(result.url, "Endereço copiado")}>
              <Link2 /> Copiar só o endereço
            </Button>
            <Button asChild size="sm" variant="outline">
              <a href={result.email}>
                <Mail /> E-mail
              </a>
            </Button>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Fechar
          </Button>
          <Button asChild>
            <a href={result.whatsapp} target="_blank" rel="noopener noreferrer">
              <MessageCircle /> Abrir no WhatsApp
            </a>
          </Button>
        </DialogFooter>
      </>
    );
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>Mandar para o cliente</DialogTitle>
        <DialogDescription>{clients.length === 1 && clients[0] ? `Um link para ${clients[0]} abrir e baixar, sem login.` : "Um link para quem receber abrir e baixar, sem login."}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4 py-3">
        {clients.length > 1 ? (
          <p className="flex gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning-fg">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> Os arquivos são de {clients.length} clientes diferentes. Quem receber vê todos.
          </p>
        ) : null}
        <ul className="list-disc pl-5 text-sm text-foreground">
          {target.names.slice(0, MAX_NAMES).map((n, i) => (
            <li key={i} className="break-words">
              {n}
            </li>
          ))}
          {target.names.length > MAX_NAMES ? <li className="text-muted">e mais {target.names.length - MAX_NAMES}</li> : null}
        </ul>
        <FormField label="O link vale por" htmlFor="ds-days">
          <Select id="ds-days" value={days} onChange={(e) => setDays(e.target.value)} options={SHARE_DAYS.map((d) => ({ value: String(d), label: `${d} dias` }))} />
        </FormField>
        <FormError message={error} />
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" loading={pending && !opening} disabled={pending} onClick={() => submit(false)}>
          Só criar o link
        </Button>
        <Button loading={pending && opening} disabled={pending} onClick={() => submit(true)}>
          <MessageCircle /> Criar e abrir o WhatsApp
        </Button>
      </DialogFooter>
    </>
  );
}

const STATE_VARIANT = { ativo: "success", expirado: "muted", cancelado: "muted" } as const;

/** Links já criados: quem recebeu abriu? Até quando vale? */
export function ShareList({ officeId, rows, revoke }: { officeId: string; rows: readonly DriveShareRow[]; revoke: PortalAction }) {
  const [target, setTarget] = React.useState<DriveShareRow | null>(null);
  const { error, run } = useRun(revoke, () => undefined);
  return (
    <>
      <FormError message={error} />
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
        {rows.map((s) => (
          <li key={s.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:gap-4">
            <div className="min-w-0 flex-1">
              <p className="break-words font-medium text-foreground">{s.title}</p>
              <p className="text-sm text-muted">
                {[s.clientName, s.files === 1 ? "1 arquivo" : `${s.files} arquivos`, `${s.createdByName}, ${formatDateTime(s.createdAt)}`].filter(Boolean).join(" · ")}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge size="sm" variant={s.lastOpenAt ? "success" : s.state === "ativo" ? "warning" : "muted"}>
                {s.lastOpenAt ? `Aberto em ${formatDateTime(s.lastOpenAt)}` : "Não aberto"}
              </Badge>
              <Badge size="sm" variant={STATE_VARIANT[s.state]}>
                {s.state === "ativo" ? `Vale até ${brDate(s.expiresOn)}` : SHARE_STATE_LABELS[s.state]}
              </Badge>
              {s.state === "ativo" ? (
                <Button size="sm" variant="outline" onClick={() => setTarget(s)} aria-label={`Cancelar o link ${s.title}`}>
                  Cancelar link
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={Boolean(target)}
        onOpenChange={(o) => !o && setTarget(null)}
        title="Cancelar este link?"
        description="Quem recebeu não consegue mais abrir. Os arquivos continuam guardados aqui."
        confirmLabel="Cancelar link"
        cancelLabel="Voltar"
        destructive
        onConfirm={() => run({ officeId, id: target!.id }, "Link cancelado")}
      />
    </>
  );
}
