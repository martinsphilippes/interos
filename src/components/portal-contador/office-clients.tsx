"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Power, Send } from "lucide-react";
import type { ActionResult } from "@/domain/types";
import { OFFICE_CLIENT_FIELDS, TAX_REGIMES, TAX_REGIME_LABELS, type OfficeClientField } from "@/domain/partners/office-clients";
import type { OfficeClientView } from "@/server/accountant-portal/office-clients";
import { formatDate } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Pagination, paginate } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";

type Action = (input: Record<string, unknown>) => Promise<ActionResult<null>>;
export interface OfficeClientActions {
  save?: Action;
  setStatus?: Action;
  refer?: Action;
}

const PAGE_SIZE = 25;

function useRun(action: Action | undefined, done: () => void) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  const run = (payload: Record<string, unknown>, success: string) => {
    if (!action) return;
    setError(null);
    start(async () => {
      const result = await action(payload);
      if (!result.ok) return setError(result.error);
      toast.success(success);
      done();
      router.refresh();
    });
  };
  return { error, pending, run };
}

export function NewOfficeClientButton({ officeId, save }: { officeId: string; save: Action }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus /> Novo cliente
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="lg">{open ? <ClientForm officeId={officeId} save={save} onClose={() => setOpen(false)} /> : null}</DialogContent>
      </Dialog>
    </>
  );
}

/** Lista da base própria, paginada; editar, inativar e indicar conforme a função da pessoa. */
export function OfficeClientsList({ officeId, rows, actions }: { officeId: string; rows: OfficeClientView[]; actions: OfficeClientActions }) {
  const [page, setPage] = React.useState(1);
  const [editing, setEditing] = React.useState<OfficeClientView | null>(null);
  const [referring, setReferring] = React.useState<OfficeClientView | null>(null);
  const [toggling, setToggling] = React.useState<OfficeClientView | null>(null);
  const lastPage = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, lastPage);
  return (
    <>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
        {paginate(rows, current, PAGE_SIZE).map((c) => (
          <li key={c.id} className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-foreground">{c.tradeName}</span>
                {c.taxRegime ? (
                  <Badge size="sm" variant="outline">
                    {TAX_REGIME_LABELS[c.taxRegime]}
                  </Badge>
                ) : null}
                {c.status === "inativo" ? (
                  <Badge size="sm" variant="muted">
                    Inativo
                  </Badge>
                ) : null}
                {c.referredAt ? (
                  <Badge size="sm" variant="info">
                    Indicado em {formatDate(c.referredAt)}
                  </Badge>
                ) : null}
              </p>
              <p className="text-xs text-muted">
                {[c.externalCode ? `Cód. ${c.externalCode}` : null, c.documentLabel, c.legalName !== c.tradeName ? c.legalName : null, c.city ? `${c.city}${c.state ? `/${c.state}` : ""}` : null].filter(Boolean).join(" · ")}
              </p>
              {c.contactName || c.email || c.phone ? <p className="break-words text-xs text-muted">{[c.contactName, c.phone, c.email].filter(Boolean).join(" · ")}</p> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {actions.refer && c.status === "ativo" && !c.referredAt ? (
                <Button size="sm" variant="outline" onClick={() => setReferring(c)} aria-label={`Indicar ${c.tradeName} à Intercert`}>
                  <Send /> Indicar
                </Button>
              ) : null}
              {actions.save ? (
                <Button size="sm" variant="outline" onClick={() => setEditing(c)} aria-label={`Editar ${c.tradeName}`}>
                  <Pencil /> Editar
                </Button>
              ) : null}
              {actions.setStatus ? (
                <Button size="sm" variant="ghost" onClick={() => setToggling(c)} aria-label={`${c.status === "ativo" ? "Inativar" : "Reativar"} ${c.tradeName}`}>
                  <Power /> {c.status === "ativo" ? "Inativar" : "Reativar"}
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {rows.length > PAGE_SIZE ? <Pagination page={current} pageSize={PAGE_SIZE} total={rows.length} onPageChange={setPage} className="mt-3" /> : null}

      <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent size="lg">{editing && actions.save ? <ClientForm key={editing.id} officeId={officeId} client={editing} save={actions.save} onClose={() => setEditing(null)} /> : null}</DialogContent>
      </Dialog>
      <Dialog open={Boolean(referring)} onOpenChange={(o) => !o && setReferring(null)}>
        <DialogContent>{referring && actions.refer ? <ReferForm officeId={officeId} client={referring} refer={actions.refer} onClose={() => setReferring(null)} /> : null}</DialogContent>
      </Dialog>
      <Dialog open={Boolean(toggling)} onOpenChange={(o) => !o && setToggling(null)}>
        <DialogContent size="sm">{toggling && actions.setStatus ? <StatusForm officeId={officeId} client={toggling} setStatus={actions.setStatus} onClose={() => setToggling(null)} /> : null}</DialogContent>
      </Dialog>
    </>
  );
}

function ClientForm({ officeId, client, save, onClose }: { officeId: string; client?: OfficeClientView; save: Action; onClose: () => void }) {
  const [f, setF] = React.useState<Record<OfficeClientField, string>>(() => Object.fromEntries(OFFICE_CLIENT_FIELDS.map((k) => [k, client?.[k] ?? ""])) as Record<OfficeClientField, string>);
  const { error, pending, run } = useRun(save, onClose);
  const input = (k: OfficeClientField, props: React.ComponentProps<typeof Input> = {}) => <Input id={`oc-${k}`} value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} {...props} />;
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        run({ officeId, id: client?.id, ...f }, client ? "Cliente atualizado" : "Cliente cadastrado");
      }}
    >
      <DialogHeader>
        <DialogTitle>{client ? "Editar cliente" : "Novo cliente"}</DialogTitle>
        <DialogDescription>Cadastro do seu escritório. Ele não aparece para a equipe da Intercert.</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-4 py-3 sm:grid-cols-2">
        <FormField label="CPF ou CNPJ" htmlFor="oc-document" required hint={client ? "O documento não pode ser alterado." : undefined}>
          {input("document", { required: true, maxLength: 20, disabled: Boolean(client), value: client ? client.documentLabel : f.document })}
        </FormField>
        <FormField label="Nome" htmlFor="oc-tradeName" required>
          {input("tradeName", { required: true, minLength: 2, maxLength: 160, placeholder: "Nome fantasia" })}
        </FormField>
        <FormField label="Razão social" htmlFor="oc-legalName">
          {input("legalName", { maxLength: 200 })}
        </FormField>
        <FormField label="Regime tributário" htmlFor="oc-taxRegime">
          <Select id="oc-taxRegime" value={f.taxRegime} onChange={(e) => setF((x) => ({ ...x, taxRegime: e.target.value }))} options={[{ value: "", label: "Não informado" }, ...TAX_REGIMES.map((r) => ({ value: r, label: TAX_REGIME_LABELS[r] }))]} />
        </FormField>
        <FormField label="Contato" htmlFor="oc-contactName">
          {input("contactName", { maxLength: 120 })}
        </FormField>
        <FormField label="Telefone" htmlFor="oc-phone">
          {input("phone", { maxLength: 30, inputMode: "tel" })}
        </FormField>
        <FormField label="E-mail" htmlFor="oc-email">
          {input("email", { type: "email", maxLength: 200 })}
        </FormField>
        <FormField label="Código no sistema contábil" htmlFor="oc-externalCode">
          {input("externalCode", { maxLength: 40 })}
        </FormField>
        <FormField label="Cidade" htmlFor="oc-city">
          {input("city", { maxLength: 80 })}
        </FormField>
        <FormField label="UF" htmlFor="oc-state">
          {input("state", { maxLength: 2 })}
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
          Salvar
        </Button>
      </DialogFooter>
    </form>
  );
}

function ReferForm({ officeId, client, refer, onClose }: { officeId: string; client: OfficeClientView; refer: Action; onClose: () => void }) {
  const [note, setNote] = React.useState("");
  const { error, pending, run } = useRun(refer, onClose);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run({ officeId, id: client.id, note }, "Cliente indicado à Intercert");
      }}
    >
      <DialogHeader>
        <DialogTitle>Indicar {client.tradeName}</DialogTitle>
        <DialogDescription>Os dados de cadastro e contato deste cliente serão enviados à Intercert, que vai falar com ele. Confirme que o cliente concorda.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-3 py-3">
        <FormField label="Observação para a Intercert" htmlFor="oc-note" hint="Ex.: precisa de sistema para emitir nota.">
          <Textarea id="oc-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={1000} />
        </FormField>
        <FormError message={error} />
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending}>
          Indicar
        </Button>
      </DialogFooter>
    </form>
  );
}

function StatusForm({ officeId, client, setStatus, onClose }: { officeId: string; client: OfficeClientView; setStatus: Action; onClose: () => void }) {
  const next = client.status === "ativo" ? "inativo" : "ativo";
  const { error, pending, run } = useRun(setStatus, onClose);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{next === "inativo" ? `Inativar ${client.tradeName}?` : `Reativar ${client.tradeName}?`}</DialogTitle>
        <DialogDescription>{next === "inativo" ? "O cadastro continua guardado e você pode reativar quando quiser." : "O cliente volta a aparecer como ativo."}</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <FormError message={error} />
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button loading={pending} onClick={() => run({ officeId, id: client.id, status: next }, next === "inativo" ? "Cliente inativado" : "Cliente reativado")}>
          {next === "inativo" ? "Inativar" : "Reativar"}
        </Button>
      </DialogFooter>
    </>
  );
}
