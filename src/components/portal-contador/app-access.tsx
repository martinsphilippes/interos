"use client";

import * as React from "react";
import { Check, Copy, Eye, MailCheck, MoreVertical, Pencil, RotateCcw, Send, UserPlus, UserX, X } from "lucide-react";
import { INVITE_DAYS, MAX_PERSON_CLIENTS, type AppPersonDraft } from "@/domain/partners/client-app";
import { personStatus } from "@/domain/partners/client-app-office";
import { formatAnyDocument } from "@/domain/partners/office-clients";
import { whatsappMessageHref, type FolderOption } from "@/domain/partners/office-drive";
import type { AccessPerson, AccessRow, AppClientOption, BulkInvite, Invited } from "@/server/accountant-portal/client-app";
import { formatPhone } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { StatusBadge, WhatsAppLink } from "./app-parts";
import { usePreview, type PreviewAction } from "./app-preview";
import { ClientSelect } from "./client-select";
import { copyText } from "./copy-text";
import { BulkBar, MarkAll, useMarked } from "./marked";
import { useRun, type PortalAction } from "./use-run";

export interface AccessActions {
  grant: PortalAction<Invited & { existing: boolean }>;
  /** Convida o contato do cadastro de cada cliente. */
  inviteMany: PortalAction<BulkInvite>;
  edit: PortalAction;
  reinvite: PortalAction<Invited>;
  setActive: PortalAction;
}

export interface AccessListProps {
  officeId: string;
  today: string;
  rows: readonly AccessRow[];
  clients: readonly AppClientOption[];
  folders: readonly FolderOption[];
  /** Sem elas (quem só consulta), a lista é de leitura. */
  actions?: AccessActions;
  preview?: PreviewAction;
  /** O que aparece quando não há linhas. A lista continua montada: convidar o último que faltava a esvazia, e o link do convite só aparece uma vez. */
  children: React.ReactNode;
}

const hasContact = (c: AppPersonDraft) => Boolean(c.phone || c.email);
/** Partes separadas por ponto; as vazias somem. */
const dotted = (parts: readonly React.ReactNode[]) => parts.filter(Boolean).map((part, i) => <React.Fragment key={i}>{i ? " · " : null}{part}</React.Fragment>);
/** O celular não se parte no fim da linha; o e-mail comprido, sim. */
const contactOf = (c: Pick<AppPersonDraft, "phone" | "email">) => [c.phone ? <span className="whitespace-nowrap">{formatPhone(c.phone)}</span> : null, c.email];
const firstName = (name: string) => name.trim().split(/\s+/)[0];

type Editing = { kind: "novo"; clientId: string; draft: AppPersonDraft } | { kind: "editar"; person: AccessPerson };

/** Clientes e quem de cada um entra no app. Convidar é um toque quando o cadastro do cliente já tem o contato. */
export function AccessList({ officeId, today, rows, clients, folders, actions, preview, children }: AccessListProps) {
  const open = rows.filter((r) => r.access === "sem");
  const marked = useMarked(open);
  const { selected } = marked;
  const [editing, setEditing] = React.useState<Editing | null>(null);
  const [invited, setInvited] = React.useState<BulkInvite | null>(null);
  const [ending, setEnding] = React.useState<AccessPerson | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const show = (r: BulkInvite) => {
    setInvited(r);
    marked.clear();
  };
  const bulk = useRun(actions?.inviteMany, show, toast.error);
  const again = useRun(actions?.reinvite, (i) => show({ invites: [i], noContact: [] }), toast.error);
  const active = useRun(actions?.setActive, () => undefined, toast.error);
  const look = usePreview(officeId, preview);
  const pending = bulk.pending || again.pending || active.pending;
  const names = new Map(clients.map((c) => [c.id, c.name]));
  const invite = (ids: readonly string[]) => {
    setBusy(ids.length === 1 ? ids[0] : null);
    bulk.run({ officeId, clientIds: ids }, null);
  };
  const start = (r: AccessRow) => (hasContact(r.contact) ? invite([r.id]) : setEditing({ kind: "novo", clientId: r.id, draft: r.contact }));
  const renew = (p: AccessPerson) => {
    setBusy(p.id);
    // Quem teve o acesso encerrado volta com um convite novo: os aparelhos antigos continuam fora.
    if (p.state === "encerrado") active.run({ officeId, id: p.id, active: true }, null, () => again.run({ officeId, id: p.id }, null));
    else again.run({ officeId, id: p.id }, null);
  };

  return (
    <>
      {actions ? <MarkAll marked={marked} total={open.length} label={`Marcar os ${open.length} sem acesso desta página`} /> : null}
      {rows.length ? null : children}
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface empty:hidden">
        {rows.map((r) => (
          <li key={r.id} className="flex gap-3 p-3">
            {actions && open.length ? <Checkbox className="mt-0.5" checked={marked.has(r.id)} disabled={r.access !== "sem"} aria-label={`Marcar ${r.name}`} onCheckedChange={(on) => marked.toggle(r.id, on === true)} /> : null}
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="break-words font-medium text-foreground">{r.name}</p>
                  <p className="text-sm text-muted">{formatAnyDocument(r.document)}</p>
                  {r.people.length ? null : (
                    <p className="mt-1 break-words text-sm text-muted">
                      {hasContact(r.contact) ? (
                        <>
                          O convite vai para <span className="text-foreground">{r.contact.name}</span>, {dotted(contactOf(r.contact))}
                        </>
                      ) : (
                        "O cadastro não tem celular nem e-mail."
                      )}
                    </p>
                  )}
                </div>
                {actions && r.access === "sem" && !r.people.length ? (
                  <Button size="sm" className="max-sm:hidden" loading={busy === r.id && pending} disabled={pending} onClick={() => start(r)} aria-label={`Convidar ${r.name}`}>
                    {hasContact(r.contact) ? <Send /> : <UserPlus />} {hasContact(r.contact) ? "Convidar" : "Dar acesso"}
                  </Button>
                ) : null}
                {actions || preview ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="icon" variant="ghost" className="-my-1 max-md:size-11" aria-label={`Opções de ${r.name}`}>
                        <MoreVertical />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {actions ? (
                        <DropdownMenuItem onSelect={() => setEditing({ kind: "novo", clientId: r.id, draft: r.people.length ? { name: "" } : r.contact })}>
                          <UserPlus /> {r.people.length ? "Dar acesso a mais alguém" : "Dar acesso a outra pessoa"}
                        </DropdownMenuItem>
                      ) : null}
                      {preview ? (
                        <DropdownMenuItem onSelect={() => void look.open(r.id)}>
                          <Eye /> Ver como este cliente
                        </DropdownMenuItem>
                      ) : null}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </div>
              {actions && r.access === "sem" && !r.people.length ? (
                <Button className="self-start sm:hidden" loading={busy === r.id && pending} disabled={pending} onClick={() => start(r)} aria-label={`Convidar ${r.name}`}>
                  {hasContact(r.contact) ? <Send /> : <UserPlus />} {hasContact(r.contact) ? "Convidar" : "Dar acesso"}
                </Button>
              ) : null}
              {r.people.length ? (
                <ul className="flex flex-col gap-2 border-l-2 border-border pl-3" aria-label={`Pessoas de ${r.name}`}>
                  {r.people.map((p) => (
                    <li key={p.id} className="flex items-start gap-2">
                      <div className="flex min-w-0 flex-1 flex-col gap-1.5 md:flex-row md:items-center md:gap-3">
                        <div className="min-w-0 md:flex-1">
                          <p className="break-words text-sm font-medium text-foreground">{p.name}</p>
                          <p className="break-words text-sm text-muted">
                            {dotted([...contactOf(p), p.clientIds.length > 1 && `${p.clientIds.length} empresas`, p.folders && `Vê ${p.folders.length === 1 ? "1 pasta" : `${p.folders.length} pastas`}`])}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge status={personStatus(p, today)} />
                          {actions && p.state !== "usa" ? (
                            <Button size="sm" variant="outline" loading={busy === p.id && pending} disabled={pending} onClick={() => renew(p)} aria-label={`${p.state === "encerrado" ? "Devolver o acesso de" : "Convidar"} ${p.name}`}>
                              {p.state === "encerrado" ? <RotateCcw /> : <Send />} {p.state === "encerrado" ? "Devolver acesso" : p.state === "sem_convite" ? "Convidar" : "Convidar de novo"}
                            </Button>
                          ) : null}
                        </div>
                      </div>
                      {(actions || preview) && p.state !== "encerrado" ? (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button size="icon" variant="ghost" className="-my-1 max-md:size-11" aria-label={`Opções de ${p.name}`}>
                              <MoreVertical />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {actions ? (
                              <DropdownMenuItem onSelect={() => setEditing({ kind: "editar", person: p })}>
                                <Pencil /> Mudar contato, empresas ou pastas
                              </DropdownMenuItem>
                            ) : null}
                            {actions && p.state === "usa" ? (
                              <DropdownMenuItem onSelect={() => renew(p)}>
                                <Send /> Novo link para entrar
                              </DropdownMenuItem>
                            ) : null}
                            {preview ? (
                              <DropdownMenuItem onSelect={() => void look.open(r.id, p.id)}>
                                <Eye /> Ver como {firstName(p.name)}
                              </DropdownMenuItem>
                            ) : null}
                            {actions ? (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem destructive onSelect={() => setEnding(p)}>
                                  <UserX /> Encerrar acesso
                                </DropdownMenuItem>
                              </>
                            ) : null}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      <BulkBar label="Clientes marcados" count={selected.length} onClear={marked.clear}>
        <Button size="sm" loading={bulk.pending} disabled={pending} onClick={() => invite(selected.map((r) => r.id))}>
          <Send /> Convidar
        </Button>
      </BulkBar>
      {actions ? (
        <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)}>
          <DialogContent size="lg">
            {editing ? (
              <PersonForm
                officeId={officeId}
                editing={editing}
                clients={clients}
                folders={folders}
                actions={actions}
                onClose={(r) => {
                  setEditing(null);
                  if (r) setInvited({ invites: [r], noContact: [] });
                }}
              />
            ) : null}
          </DialogContent>
        </Dialog>
      ) : null}
      <Dialog open={Boolean(invited)} onOpenChange={(o) => !o && setInvited(null)}>
        <DialogContent size="lg">{invited ? <InvitesReady result={invited} names={names} onClose={() => setInvited(null)} /> : null}</DialogContent>
      </Dialog>
      <ConfirmDialog
        open={Boolean(ending)}
        onOpenChange={(o) => !o && setEnding(null)}
        title={`Encerrar o acesso de ${ending?.name ?? ""}?`}
        description={`${firstName(ending?.name ?? "")} sai do app na hora, em todos os aparelhos${(ending?.clientIds.length ?? 0) > 1 ? ` e das ${ending!.clientIds.length} empresas` : ""}. Os documentos continuam guardados, e dá para devolver o acesso depois.`}
        confirmLabel="Encerrar acesso"
        destructive
        onConfirm={() => active.run({ officeId, id: ending!.id, active: false }, "Acesso encerrado")}
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// Convites prontos
// ---------------------------------------------------------------------------

/** O endereço de cada convite só existe nesta janela: daqui ele sai pelo WhatsApp, ou já foi por e-mail. */
function InvitesReady({ result: { invites, noContact }, names, onClose }: { result: BulkInvite; names: ReadonlyMap<string, string>; onClose: () => void }) {
  const [sent, setSent] = React.useState<ReadonlySet<string>>(new Set());
  const left = invites.filter((i) => !i.emailed && !sent.has(i.personId)).length;
  const mark = (id: string) => setSent((s) => new Set(s).add(id));
  const list = (ids: readonly string[]) => ids.map((id) => names.get(id) ?? "Cliente").join(", ");
  /** De quais empresas; o cliente pessoa física tem o mesmo nome de quem recebe. */
  const companies = (i: Invited) => (i.clientIds.length === 1 && names.get(i.clientIds[0]) === i.personName ? "" : list(i.clientIds.slice(0, 2)) + (i.clientIds.length > 2 ? ` e mais ${i.clientIds.length - 2}` : ""));
  return (
    <>
      <DialogHeader>
        <DialogTitle>{invites.length === 1 ? `Convite de ${invites[0].personName}` : invites.length ? `${invites.length} convites prontos` : "Nenhum convite novo"}</DialogTitle>
        <DialogDescription>
          {invites.length
            ? invites.every((i) => i.emailed)
              ? "Já foi por e-mail. Pelo WhatsApp costuma ser lido mais rápido."
              : `Mande agora: por segurança, o link não aparece de novo. Ele vale por ${INVITE_DAYS} dias.`
            : noContact.length
              ? "Falta o contato no cadastro."
              : "Alguém já tinha dado acesso a estes clientes."}
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4 py-3">
        {invites.length ? (
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
            {invites.map((i) => (
              <li key={i.personId} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="break-words font-medium text-foreground">{i.personName}</p>
                  <p className="break-words text-sm text-muted">{dotted([companies(i), ...contactOf(i)])}</p>
                  {i.emailed ? (
                    <Badge size="sm" variant="success" className="mt-1.5">
                      <MailCheck className="size-3" aria-hidden /> E-mail enviado
                    </Badge>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="ghost" onClick={() => void copyText(i.message, "Mensagem copiada").then(() => mark(i.personId))} aria-label={`Copiar o convite de ${i.personName}`}>
                    <Copy /> Copiar
                  </Button>
                  <WhatsAppLink href={whatsappMessageHref(i.phone, i.message)} label={`Mandar o convite de ${i.personName} pelo WhatsApp`} primary={!sent.has(i.personId)} onOpen={() => mark(i.personId)}>
                    WhatsApp {sent.has(i.personId) ? <Check aria-label="Já aberto" /> : null}
                  </WhatsAppLink>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
        {noContact.length ? (
          <p className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning-fg">
            {noContact.length === 1 ? "Ficou de fora, sem celular nem e-mail no cadastro: " : `${noContact.length} ficaram de fora, sem celular nem e-mail no cadastro: `}
            <span className="text-foreground">{list(noContact)}</span>. Na lista, toque em “Dar acesso” para informar o contato.
          </p>
        ) : null}
      </DialogBody>
      <DialogFooter className="sm:items-center">
        {left && invites.length > 1 ? <p className="text-sm text-muted sm:mr-auto">{left === 1 ? "Falta mandar 1." : `Faltam ${left}.`}</p> : null}
        <Button variant={left ? "outline" : "primary"} onClick={onClose}>
          Fechar
        </Button>
      </DialogFooter>
    </>
  );
}

// ---------------------------------------------------------------------------
// Quem é a pessoa
// ---------------------------------------------------------------------------

function PersonForm({ officeId, editing, clients, folders, actions, onClose }: { officeId: string; editing: Editing; clients: readonly AppClientOption[]; folders: readonly FolderOption[]; actions: AccessActions; onClose: (invited?: Invited) => void }) {
  const person = editing.kind === "editar" ? editing.person : null;
  const from = person ?? (editing.kind === "novo" ? editing.draft : { name: "" });
  const [f, setF] = React.useState({ name: from.name, phone: from.phone ? formatPhone(from.phone) : "", email: from.email ?? "" });
  const [clientIds, setClientIds] = React.useState<readonly string[]>(editing.kind === "novo" ? [editing.clientId] : editing.person.clientIds);
  const [all, setAll] = React.useState(!person?.folders);
  const [chosen, setChosen] = React.useState<ReadonlySet<string>>(new Set(person?.folders ?? []));
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const grant = useRun(actions.grant, (r) => onClose(r));
  const edit = useRun(actions.edit, () => onClose());
  const byId = new Map(clients.map((c) => [c.id, c]));
  const others = clients.filter((c) => !c.inactive && !clientIds.includes(c.id));
  /** Pasta que esta pessoa vê e quem edita não: continua como está. */
  const hidden = [...chosen].filter((k) => !folders.some((x) => x.key === k)).length;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const payload = { officeId, ...f, clientIds, folders: all ? null : [...chosen] };
    if (person) edit.run({ ...payload, id: person.id }, "Acesso alterado");
    else grant.run(payload, (r) => (r.existing ? `${r.personName} já tinha acesso: agora vê também esta empresa.` : null));
  };
  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
      <DialogHeader>
        <DialogTitle>{person ? "Mudar o acesso" : "Dar acesso ao app"}</DialogTitle>
        <DialogDescription>{person ? person.name : "A pessoa entra pelo link do convite, sem senha."}</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-4 py-3 sm:grid-cols-2">
        <FormField label="Nome" htmlFor="ac-name" required className="sm:col-span-2">
          <Input id="ac-name" value={f.name} onChange={(e) => set({ name: e.target.value })} required minLength={2} maxLength={120} autoComplete="off" autoFocus={!f.name} />
        </FormField>
        <FormField label="Celular" htmlFor="ac-phone" hint="Com DDD. O convite vai pelo WhatsApp.">
          <Input id="ac-phone" type="tel" inputMode="tel" value={f.phone} onChange={(e) => set({ phone: e.target.value })} maxLength={30} autoComplete="off" />
        </FormField>
        <FormField label="E-mail" htmlFor="ac-email" hint="Recebe os avisos e o código para entrar de novo.">
          <Input id="ac-email" type="email" value={f.email} onChange={(e) => set({ email: e.target.value })} maxLength={200} autoComplete="off" />
        </FormField>
        <section className="flex flex-col gap-2 sm:col-span-2" aria-labelledby="ac-clients">
          <h3 id="ac-clients" className="text-sm font-medium text-foreground">
            Empresas que a pessoa acompanha
          </h3>
          <ul className="flex flex-wrap gap-1.5">
            {clientIds.map((id) => (
              <li key={id} className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-surface-muted pl-3 pr-1 text-sm text-foreground">
                <span className="truncate py-1.5">{byId.get(id)?.name ?? "Cliente"}</span>
                {clientIds.length > 1 ? (
                  <button type="button" className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:text-foreground md:size-7" onClick={() => setClientIds((x) => x.filter((c) => c !== id))} aria-label={`Tirar ${byId.get(id)?.name ?? "cliente"}`}>
                    <X className="size-4" />
                  </button>
                ) : (
                  <span className="pr-2" />
                )}
              </li>
            ))}
          </ul>
          {others.length && clientIds.length < MAX_PERSON_CLIENTS ? <ClientSelect clients={others} value="" onChange={(id) => setClientIds((x) => [...x, id])} label="Adicionar outra empresa" placeholder="Adicionar outra empresa" className="sm:max-w-80" /> : null}
        </section>
        <section className="flex flex-col gap-3 rounded-lg border border-border p-3 sm:col-span-2" aria-label="O que a pessoa vê">
          <Switch label="Vê todas as pastas" description="Desligue para quem cuida de uma parte só, como o RH." checked={all} onCheckedChange={setAll} />
          {all ? null : (
            <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2 sm:gap-y-2.5">
              {folders.map((x) => (
                <Checkbox
                  key={x.key}
                  label={x.restricted ? `${x.label} (reservada)` : x.label}
                  checked={chosen.has(x.key)}
                  onCheckedChange={(on) =>
                    setChosen((s) => {
                      const next = new Set(s);
                      next[on === true ? "add" : "delete"](x.key);
                      return next;
                    })
                  }
                />
              ))}
              {hidden ? <p className="text-xs text-muted sm:col-span-2">{hidden === 1 ? "Mais 1 pasta reservada continua como está." : `Mais ${hidden} pastas reservadas continuam como estão.`}</p> : null}
            </div>
          )}
        </section>
        <div className="sm:col-span-2">
          <FormError message={grant.error ?? edit.error} />
        </div>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onClose()}>
          Cancelar
        </Button>
        <Button type="submit" loading={grant.pending || edit.pending}>
          {person ? "Salvar" : "Criar o convite"}
        </Button>
      </DialogFooter>
    </form>
  );
}
