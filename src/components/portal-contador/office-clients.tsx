"use client";

import * as React from "react";
import Link from "next/link";
import { FolderOpen, ListChecks, Pencil, Plus, Power, Send, Smartphone, Tag } from "lucide-react";
import { OFFICE_CLIENT_FIELDS, SUGGESTED_TAGS, TAX_REGIMES, TAX_REGIME_LABELS, hasTag, parseTags, type OfficeClientField } from "@/domain/partners/office-clients";
import type { OfficeClientView } from "@/server/accountant-portal/office-clients";
import { formatDate, formatPhone } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Pagination, paginate } from "@/components/ui/pagination";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { appHref } from "./app-path";
import { ClientGroupsDialog, type GroupPerson } from "./client-groups";
import { useRun, type PortalAction } from "./use-run";

type Action = PortalAction;
export interface OfficeClientActions {
  save?: Action;
  setStatus?: Action;
  refer?: Action;
}

const PAGE_SIZE = 25;

export function NewOfficeClientButton({ officeId, tags, save }: { officeId: string; tags: readonly string[]; save: Action }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus /> Novo cliente
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="lg">{open ? <ClientForm officeId={officeId} tags={tags} save={save} onClose={() => setOpen(false)} /> : null}</DialogContent>
      </Dialog>
    </>
  );
}

/** Etiqueta e responsável de vários clientes de uma vez (os ativos, sem depender do filtro da tela). */
export function ClientGroupsButton({ officeId, clients, tags, people, saveTag, saveOwners }: { officeId: string; clients: OfficeClientView[]; tags: readonly string[]; people: readonly GroupPerson[]; saveTag?: PortalAction<{ changed: number }>; saveOwners?: PortalAction<{ changed: number }> }) {
  const [open, setOpen] = React.useState(false);
  const active = React.useMemo(() => clients.filter((c) => c.status === "ativo").map((c) => ({ id: c.id, name: c.tradeName, taxRegime: c.taxRegime, tags: c.tags, owners: c.owners })), [clients]);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Tag /> {saveOwners ? "Etiquetas e responsáveis" : "Etiquetas"}
      </Button>
      <ClientGroupsDialog open={open} onOpenChange={setOpen} officeId={officeId} clients={active} tags={tags} people={people} preset={{ kind: "etiqueta" }} saveTag={saveTag} saveOwners={saveOwners} />
    </>
  );
}

/** Lista da base própria, paginada; editar, inativar e indicar conforme a função da pessoa. */
export function OfficeClientsList({ officeId, rows, tags, showTasks, showFiles, showApp, actions }: { officeId: string; rows: OfficeClientView[]; tags: readonly string[]; showTasks: boolean; showFiles: boolean; showApp: boolean; actions: OfficeClientActions }) {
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
                {c.tags?.map((t) => (
                  <Badge key={t} size="sm" variant="muted">
                    {t}
                  </Badge>
                ))}
              </p>
              <p className="text-xs text-muted">
                {[c.externalCode ? `Cód. ${c.externalCode}` : null, c.documentLabel, c.legalName !== c.tradeName ? c.legalName : null, c.city ? `${c.city}${c.state ? `/${c.state}` : ""}` : null].filter(Boolean).join(" · ")}
              </p>
              {c.contactName || c.email || c.phone ? <p className="break-words text-xs text-muted">{[c.contactName, c.phone ? formatPhone(c.phone) : null, c.email].filter(Boolean).join(" · ")}</p> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {showTasks && c.status === "ativo" ? (
                <Button asChild size="sm" variant="outline">
                  <Link href={`/portal-contador/tarefas?quem=todos&cliente=${encodeURIComponent(c.id)}`} aria-label={`Tarefas de ${c.tradeName}`}>
                    <ListChecks /> Tarefas
                  </Link>
                </Button>
              ) : null}
              {showFiles ? (
                <Button asChild size="sm" variant="outline">
                  <Link href={`/portal-contador/documentos?cliente=${encodeURIComponent(c.id)}`} aria-label={`Documentos de ${c.tradeName}`}>
                    <FolderOpen /> Documentos
                  </Link>
                </Button>
              ) : null}
              {showApp && c.status === "ativo" ? (
                <Button asChild size="sm" variant="outline">
                  <Link href={appHref("acessos", { q: c.tradeName })} aria-label={`Acesso de ${c.tradeName} ao app`}>
                    <Smartphone /> App
                  </Link>
                </Button>
              ) : null}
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
        <DialogContent size="lg">{editing && actions.save ? <ClientForm key={editing.id} officeId={officeId} client={editing} tags={tags} save={actions.save} onClose={() => setEditing(null)} /> : null}</DialogContent>
      </Dialog>
      <Dialog open={Boolean(referring)} onOpenChange={(o) => !o && setReferring(null)}>
        <DialogContent>{referring && actions.refer ? <ReferForm officeId={officeId} client={referring} refer={actions.refer} onClose={() => setReferring(null)} /> : null}</DialogContent>
      </Dialog>
      <Dialog open={Boolean(toggling)} onOpenChange={(o) => !o && setToggling(null)}>
        <DialogContent size="sm">{toggling && actions.setStatus ? <StatusForm officeId={officeId} client={toggling} routines={showTasks} app={showApp} setStatus={actions.setStatus} onClose={() => setToggling(null)} /> : null}</DialogContent>
      </Dialog>
    </>
  );
}

function ClientForm({ officeId, client, tags, save, onClose }: { officeId: string; client?: OfficeClientView; tags: readonly string[]; save: Action; onClose: () => void }) {
  const [f, setF] = React.useState<Record<OfficeClientField, string>>(() => Object.fromEntries(OFFICE_CLIENT_FIELDS.map((k) => [k, k === "tags" ? (client?.tags ?? []).join(", ") : (client?.[k] ?? "")])) as Record<OfficeClientField, string>);
  const chosen = { tags: parseTags(f.tags) };
  const suggestions = parseTags([...tags, ...SUGGESTED_TAGS].join(",")).slice(0, 12);
  const toggleTag = (tag: string) => setF((x) => ({ ...x, tags: (hasTag(chosen, tag) ? chosen.tags.filter((t) => !hasTag({ tags: [t] }, tag)) : [...chosen.tags, tag]).join(", ") }));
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
        <FormField label="Etiquetas" htmlFor="oc-tags" hint="Separe por vírgula. Elas ajudam a filtrar e dizem quem entra em cada rotina." className="sm:col-span-2">
          {input("tags", { maxLength: 400, placeholder: "Ex.: Tem folha, Presta serviço" })}
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Etiquetas sugeridas">
            {suggestions.map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={hasTag(chosen, t)}
                onClick={() => toggleTag(t)}
                className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${hasTag(chosen, t) ? "border-brand bg-brand-soft text-brand-fg" : "border-border-strong text-muted hover:text-foreground"}`}
              >
                {t}
              </button>
            ))}
          </div>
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

/** Diz o que para de funcionar com o cliente inativo, conforme os módulos que a pessoa usa. */
function StatusForm({ officeId, client, routines, app, setStatus, onClose }: { officeId: string; client: OfficeClientView; routines: boolean; app: boolean; setStatus: Action; onClose: () => void }) {
  const next = client.status === "ativo" ? "inativo" : "ativo";
  const stops = routines && app ? "As rotinas param de criar tarefas e o app deixa de abrir para ele. " : routines ? "As rotinas param de criar tarefas para ele. " : app ? "O app deixa de abrir para ele. " : "";
  const { error, pending, run } = useRun(setStatus, onClose);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{next === "inativo" ? `Inativar ${client.tradeName}?` : `Reativar ${client.tradeName}?`}</DialogTitle>
        <DialogDescription>{next === "inativo" ? `${stops}${app ? "Pedidos e solicitações em aberto saem das listas. " : ""}O cadastro continua guardado e você pode reativar quando quiser.` : `O cliente volta a aparecer como ativo${app ? ", e quem tinha acesso ao app volta a entrar" : ""}.`}</DialogDescription>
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
