"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Ban, Check, Download, FileText, Pencil, RotateCcw, Trash2, Undo2 } from "lucide-react";
import { MAX_ASK_NOTE, MAX_ASK_TITLE } from "@/domain/partners/client-app-asks";
import { INACTIVE_CLIENT, askStatus, type ClientAccess } from "@/domain/partners/client-app-office";
import type { AskRow } from "@/server/accountant-portal/client-app-asks";
import type { AskChangeResult } from "@/server/accountant-portal/client-app-actions";
import { formatDateTime } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DateInput } from "@/components/ui/date-input";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerBody, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { AccessBadge, StatusBadge, WhatsAppLink, focusPanel } from "./app-parts";
import { appHref } from "./app-path";
import { DRIVE_API, fileHref } from "./drive-file";
import { BulkBar, MarkAll, useMarked } from "./marked";
import { useRun, type PortalAction } from "./use-run";

export interface AskActions {
  change: PortalAction<AskChangeResult>;
  remove: PortalAction<{ removed: number }>;
}

/** Por que o pedido em aberto pode não estar sendo lido. */
const NOT_READING: Record<Exclude<ClientAccess, "usa">, string> = {
  sem: "Ninguém deste cliente tem acesso ao app: o pedido não será lido.",
  convidado: "O cliente foi convidado, mas ainda não entrou. Cobre pelo WhatsApp.",
  inativo: INACTIVE_CLIENT,
};
const isOpen = (a: AskRow) => a.state !== "recebido" && a.state !== "dispensado";
/** O cliente respondeu: devolver conta a ele o que faltou. O que o escritório fechou sozinho só reabre. */
const answered = (a: AskRow) => Boolean(a.sent || a.answer || a.closedByClient);

export interface AskListProps {
  officeId: string;
  today: string;
  rows: readonly AskRow[];
  /** Aberto pelo endereço: pode não estar na página nem no mês da tela. */
  opened?: AskRow;
  /** Sem elas (quem só consulta), a gaveta é de leitura. */
  actions?: AskActions;
}

/** Pedidos da tela: o nome abre os detalhes, e a caixa marca vários em aberto. */
export function AskList({ officeId, today, rows, opened, actions }: AskListProps) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [openId, setOpenId] = React.useState<string | null>(opened?.id ?? null);
  const [dismissing, setDismissing] = React.useState(false);
  const open = rows.filter(isOpen);
  const marked = useMarked(open);
  const { selected } = marked;
  const received = useRun(actions?.change, marked.clear, toast.error);
  const close = () => {
    setOpenId(null);
    if (!params.has("pedido")) return;
    const next = new URLSearchParams(params.toString());
    next.delete("pedido");
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };
  return (
    <>
      {actions ? <MarkAll marked={marked} total={open.length} label={`Marcar os ${open.length} em aberto desta página`} /> : null}
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
        {rows.map((a) => (
          <li key={a.id} className="flex gap-3 p-3">
            {actions ? <Checkbox className="mt-0.5" checked={isOpen(a) && marked.has(a.id)} disabled={!isOpen(a)} aria-label={`Marcar ${a.name} de ${a.clientName}`} onCheckedChange={(on) => marked.toggle(a.id, on === true)} /> : null}
            <div className="flex min-w-0 flex-1 flex-col gap-2 md:flex-row md:items-center md:gap-4">
              <button type="button" onClick={() => setOpenId(a.id)} className="group min-w-0 flex-1 text-left">
                <span className={`font-medium group-hover:text-brand-fg group-hover:underline ${isOpen(a) ? "text-foreground" : "text-muted"}`}>{a.name}</span>
                <span className="mt-0.5 block text-sm text-muted">
                  {a.clientName} · {a.folderLabel}
                </span>
              </button>
              <div className="flex flex-wrap items-center gap-1.5 md:justify-end">
                <StatusBadge status={askStatus(a, today)} />
                {a.files.length ? (
                  <Badge size="sm" variant="info">
                    {a.files.length === 1 ? "1 arquivo" : `${a.files.length} arquivos`}
                  </Badge>
                ) : null}
                {a.answer && !a.files.length ? (
                  <Badge size="sm" variant="info">
                    Respondeu por escrito
                  </Badge>
                ) : null}
                {isOpen(a) ? <AccessBadge access={a.access} /> : null}
                {actions && a.chase && (a.state === "atrasado" || a.state === "devolvido") ? (
                  <WhatsAppLink href={a.chase} label={`Cobrar ${a.name} de ${a.clientName} no WhatsApp`} className="ml-1 max-md:ml-0">
                    Cobrar
                  </WhatsAppLink>
                ) : null}
              </div>
            </div>
          </li>
        ))}
      </ul>
      <BulkBar label="Pedidos marcados" count={selected.length} onClear={marked.clear}>
        <Button size="sm" loading={received.pending} onClick={() => received.run({ officeId, ids: selected.map((a) => a.id), change: { kind: "receber_fora" } }, outcomeText("Recebido por fora do app", (n) => `${n} pedidos recebidos por fora do app`))}>
          <Check /> Recebi por fora
        </Button>
        <Button size="sm" variant="outline" onClick={() => setDismissing(true)}>
          <Ban /> Dispensar
        </Button>
      </BulkBar>
      {actions ? (
        <Dialog open={dismissing} onOpenChange={setDismissing}>
          <DialogContent size="sm">
            {dismissing ? (
              <DismissForm
                officeId={officeId}
                ids={selected.map((a) => a.id)}
                change={actions.change}
                onClose={(changed) => {
                  setDismissing(false);
                  if (changed) marked.clear();
                }}
              />
            ) : null}
          </DialogContent>
        </Dialog>
      ) : null}
      <AskDrawer officeId={officeId} today={today} ask={rows.find((a) => a.id === openId) ?? (opened?.id === openId ? opened : undefined)} actions={actions} onClose={close} />
    </>
  );
}

/** O que mudou e o que não deu, num aviso só. */
const outcomeText = (one: string, many: (n: number) => string) => (r: AskChangeResult) =>
  r.refused.length ? `${r.changed === 1 ? "1 mudou" : `${r.changed} mudaram`}; ${r.refused.length} não: ${r.refused[0].reason}` : r.changed === 1 ? one : many(r.changed);

function DismissForm({ officeId, ids, change, onClose }: { officeId: string; ids: readonly string[]; change: AskActions["change"]; onClose: (changed: boolean) => void }) {
  const [reason, setReason] = React.useState("");
  const { error, pending, run } = useRun(change, () => onClose(true));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run({ officeId, ids, change: { kind: "dispensar", reason } }, outcomeText("Pedido dispensado", (n) => `${n} pedidos dispensados`));
      }}
    >
      <DialogHeader>
        <DialogTitle>{ids.length === 1 ? "Dispensar o pedido?" : `Dispensar ${ids.length} pedidos?`}</DialogTitle>
        <DialogDescription>Some do app do cliente. Se for sem querer, dá para reabrir.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-3 py-3">
        <FormField label="Motivo" htmlFor="ak-bulk-reason" hint="Opcional. Só o escritório vê.">
          <Input id="ak-bulk-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="Ex.: sem movimento no mês" />
        </FormField>
        <FormError message={error} />
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onClose(false)}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending}>
          Dispensar
        </Button>
      </DialogFooter>
    </form>
  );
}

function AskDrawer({ ask, onClose, ...props }: { officeId: string; today: string; ask?: AskRow; actions?: AskActions; onClose: () => void }) {
  return (
    <Drawer open={Boolean(ask)} onOpenChange={(o) => !o && onClose()}>
      <DrawerContent onOpenAutoFocus={focusPanel}>{ask ? <AskDetail key={ask.id} ask={ask} onClose={onClose} {...props} /> : null}</DrawerContent>
    </Drawer>
  );
}

type Mode = "ver" | "alterar" | "devolver" | "dispensar";

function AskDetail({ officeId, today, ask, actions, onClose }: { officeId: string; today: string; ask: AskRow; actions?: AskActions; onClose: () => void }) {
  const [mode, setMode] = React.useState<Mode>("ver");
  const [reason, setReason] = React.useState("");
  const [draft, setDraft] = React.useState({ title: ask.title, note: ask.note ?? "", dueDate: ask.dueDate });
  const [doomed, setDoomed] = React.useState(false);
  const back = () => setMode("ver");
  const { error, setError, pending, run } = useRun(actions?.change, back);
  const erase = useRun(actions?.remove, onClose);
  const open = isOpen(ask);
  const missing = ask.sent - ask.files.length;
  const canEdit = actions && open && mode === "ver";
  const apply = (change: Record<string, unknown>, message: string, then?: () => void) => run({ officeId, ids: [ask.id], change }, message, then);
  const go = (next: Mode) => {
    setError(null);
    setReason("");
    setDraft({ title: ask.title, note: ask.note ?? "", dueDate: ask.dueDate });
    setMode(next);
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === "alterar") apply({ kind: "alterar", ...draft }, "Pedido alterado");
    if (mode === "devolver") apply({ kind: "devolver", reason }, "Devolvido. O cliente foi avisado.");
    if (mode === "dispensar") apply({ kind: "dispensar", reason }, "Pedido dispensado", onClose);
  };

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
      <DrawerHeader>
        <DrawerTitle>{ask.name}</DrawerTitle>
        <DrawerDescription>
          {ask.clientName} · {ask.folderLabel}
        </DrawerDescription>
        <div className="mt-1 flex flex-wrap gap-1.5">
          <StatusBadge status={askStatus(ask, today)} />
          <AccessBadge access={ask.access} />
        </div>
      </DrawerHeader>
      <DrawerBody className="flex flex-col gap-5">
        <FormError message={error ?? erase.error} />
        {mode === "alterar" ? (
          <section className="flex flex-col gap-4">
            <FormField label="O que o cliente precisa mandar" htmlFor="ak-title" required>
              <Input id="ak-title" value={draft.title} onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))} required minLength={3} maxLength={MAX_ASK_TITLE} />
            </FormField>
            <FormField label="Detalhe" htmlFor="ak-note" hint="O cliente lê este texto.">
              <Textarea id="ak-note" value={draft.note} onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))} rows={3} maxLength={MAX_ASK_NOTE} />
            </FormField>
            <FormField label="Até quando" htmlFor="ak-due" required>
              <DateInput id="ak-due" value={draft.dueDate} min={today} onChange={(e) => setDraft((d) => ({ ...d, dueDate: e.target.value }))} required />
            </FormField>
            {ask.repeats ? <p className="text-sm text-muted">Muda só este mês. Para mudar os próximos, use “Que se repetem”.</p> : null}
          </section>
        ) : (
          <>
            {ask.returned ? (
              <p className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning-fg">
                Devolvido por {ask.returned.byName} em {formatDateTime(ask.returned.at)}: <span className="whitespace-pre-line text-foreground">{ask.returned.reason}</span>
              </p>
            ) : null}
            {open && ask.access !== "usa" ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-muted px-3 py-2 text-sm text-muted">
                <span className="min-w-0 flex-1 basis-48">{NOT_READING[ask.access]}</span>
                {ask.access === "inativo" ? null : (
                  <Link href={appHref("acessos", { q: ask.clientName })} className={buttonVariants({ size: "sm", variant: "outline" })}>
                    Ver acesso
                  </Link>
                )}
              </div>
            ) : null}
            {ask.note || canEdit ? (
              <Block
                title="O que foi pedido"
                action={
                  canEdit ? (
                    <div className="-mr-2 flex">
                      <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => go("alterar")}>
                        <Pencil /> Alterar
                      </Button>
                      {!ask.repeats && !ask.sent && !ask.answer ? (
                        <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => setDoomed(true)}>
                          <Trash2 /> Excluir
                        </Button>
                      ) : null}
                    </div>
                  ) : null
                }
              >
                <p className={`whitespace-pre-line text-sm ${ask.note ? "text-foreground" : "text-muted"}`}>{ask.note ?? "Só o nome, sem detalhe."}</p>
              </Block>
            ) : null}
            {ask.answer ? (
              <Block title="Resposta do cliente">
                <p className="whitespace-pre-line rounded-lg bg-surface-muted px-3 py-2 text-sm text-foreground">{ask.answer}</p>
              </Block>
            ) : null}
            {ask.sent ? (
              <Block
                title={ask.files.length === 1 ? "Arquivo" : `Arquivos (${ask.files.length})`}
                action={
                  ask.files.length > 1 ? (
                    <a href={`${DRIVE_API}/zip?ids=${ask.files.map((f) => encodeURIComponent(f.id)).join(",")}`} className={buttonVariants({ size: "sm", variant: "outline" })}>
                      <Download /> Baixar todos
                    </a>
                  ) : null
                }
              >
                {ask.files.length ? (
                  <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
                    {ask.files.map((f) => (
                      <li key={f.id}>
                        <a href={fileHref(f.id)} target="_blank" rel="noreferrer" className="flex min-h-11 items-center gap-2 px-3 py-2 text-sm font-medium text-foreground hover:text-brand-fg hover:underline">
                          <FileText className="size-4 shrink-0 text-muted" aria-hidden /> <span className="min-w-0 break-words">{f.name}</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {missing ? <p className="text-xs text-muted">{missing === 1 ? "1 arquivo foi excluído ou está numa pasta reservada." : `${missing} arquivos foram excluídos ou estão numa pasta reservada.`}</p> : null}
              </Block>
            ) : null}
            {!open ? (
              <p className="text-sm text-muted">
                {[ask.reason ?? (ask.state === "recebido" ? "Recebido" : ask.closedByClient ? "O cliente disse que não tem" : "Dispensado"), ask.closedByName ? `por ${ask.closedByName}` : "", ask.closedAt ? `em ${formatDateTime(ask.closedAt)}` : ""].filter(Boolean).join(" ")}.
              </p>
            ) : null}
            {mode === "devolver" ? (
              <FormField label="O que faltou ou veio errado" htmlFor="ak-reason" required hint="O cliente recebe este texto e pode mandar de novo.">
                <Textarea id="ak-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} minLength={3} maxLength={300} required autoFocus placeholder="Ex.: faltou a página 2 do extrato" />
              </FormField>
            ) : null}
            {mode === "dispensar" ? (
              <FormField label="Motivo" htmlFor="ak-dismiss" hint="Opcional. Só o escritório vê.">
                <Input id="ak-dismiss" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoFocus placeholder="Ex.: sem movimento no mês" />
              </FormField>
            ) : null}
            {ask.log.length ? (
              <details>
                <summary className="cursor-pointer text-sm font-semibold text-foreground">Histórico</summary>
                <ol className="mt-2 flex flex-col gap-2 text-sm">
                  {[...ask.log].reverse().map((l, i) => (
                    <li key={i}>
                      <span className="break-words text-foreground">{l.text}</span>
                      <span className="block text-xs text-muted">
                        {l.byName} · {formatDateTime(l.at)}
                      </span>
                    </li>
                  ))}
                </ol>
              </details>
            ) : null}
          </>
        )}
      </DrawerBody>
      {actions ? (
        // Em aberto, do mais usado ao menos: no celular, cobrar ocupa a linha toda e os outros dois dividem a de baixo.
        <DrawerFooter className={mode === "ver" && open ? "grid grid-cols-2 sm:flex sm:flex-row-reverse sm:justify-start" : undefined}>
          {mode !== "ver" ? (
            <>
              <Button type="button" variant="outline" disabled={pending} onClick={back}>
                Voltar
              </Button>
              <Button type="submit" loading={pending}>
                {mode === "alterar" ? "Salvar" : mode === "devolver" ? "Devolver ao cliente" : "Dispensar o pedido"}
              </Button>
            </>
          ) : open ? (
            <>
              {ask.chase ? (
                <WhatsAppLink href={ask.chase} size="md" primary className="max-sm:col-span-2">
                  Cobrar no WhatsApp
                </WhatsAppLink>
              ) : null}
              <Button type="button" variant="outline" loading={pending} onClick={() => apply({ kind: "receber_fora" }, "Recebido por fora do app", onClose)}>
                <Check /> Recebi por fora
              </Button>
              <Button type="button" variant="outline" disabled={pending} onClick={() => go("dispensar")}>
                <Ban /> Dispensar
              </Button>
            </>
          ) : (
            <>
              {answered(ask) ? (
                <Button type="button" variant="outline" disabled={pending} onClick={() => go("devolver")}>
                  <Undo2 /> Devolver
                </Button>
              ) : (
                <Button type="button" variant="outline" loading={pending} onClick={() => apply({ kind: "reabrir" }, "Pedido reaberto")}>
                  <RotateCcw /> Reabrir
                </Button>
              )}
              <Button type="button" onClick={onClose}>
                Fechar
              </Button>
            </>
          )}
        </DrawerFooter>
      ) : null}
      <ConfirmDialog open={doomed} onOpenChange={setDoomed} title={`Excluir ${ask.name}?`} description="O pedido some do app do cliente. Não dá para desfazer." confirmLabel="Excluir" destructive onConfirm={() => erase.run({ officeId, ids: [ask.id] }, "Pedido excluído")} />
    </form>
  );
}

function Block({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}
