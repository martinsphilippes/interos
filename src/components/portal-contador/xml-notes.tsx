"use client";

/** XMLInter: as notas da tela e a gaveta de cada uma (seção 8.8). Produtos e observações são lidos do XML ao abrir. */
import * as React from "react";
import { AlertTriangle, ArrowRight, Copy, Download, Trash2 } from "lucide-react";
import { XML_TAXES } from "@/domain/partners/fiscal-keys";
import type { XmlDetails, XmlParty } from "@/domain/partners/fiscal-xml";
import { formatAnyDocument } from "@/domain/partners/office-clients";
import { brDate, monthLabel } from "@/domain/partners/office-tasks";
import type { XmlState } from "@/domain/partners/office-xml";
import { XML_KIND_LABELS, XML_PURPOSE_LABELS, XML_REFUSAL_HINTS, XML_SIDE_NAMES, XML_STATE_HINTS, XML_STATE_LABELS, XML_TAX_LABELS, rangeLabel } from "@/domain/partners/xml-texts";
import type { XmlNoteRow } from "@/server/accountant-portal/xml";
import { formatCurrency, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Drawer, DrawerBody, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { FormError } from "@/components/ui/form-error";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { focusPanel } from "./app-parts";
import { copyText } from "./copy-text";
import { BulkBar, MarkAll, useMarked } from "./marked";
import { callAction, useRaise, useRun, type PortalAction } from "./use-run";
import { xmlFileHref } from "./xml-path";

const STATE_VARIANTS: Record<XmlState, BadgeProps["variant"]> = { autorizada: "success", cancelada: "muted", substituida: "muted", denegada: "muted", "sem-autorizacao": "danger", divergente: "warning", "sem-xml": "danger", inutilizada: "muted" };
/** Só o evento chegou, ou o número não foi usado: não há valor a mostrar. */
const WORTHLESS: ReadonlySet<XmlState> = new Set(["sem-xml", "inutilizada"]);
const VOID: ReadonlySet<XmlState> = new Set(["cancelada", "substituida", "denegada"]);

const money = (cents: number) => formatCurrency(cents / 100);
const titleOf = (n: XmlNoteRow) => `${XML_KIND_LABELS[n.kind]} ${rangeLabel({ from: n.number, to: n.lastNumber ?? n.number })}`;
/** A nota de serviço não tem série que diga algo: o número é da prefeitura. */
const factsOf = (n: XmlNoteRow) => [n.issuedOn ? brDate(n.issuedOn) : monthLabel(n.month), n.serie && n.kind !== "nfse" ? `série ${n.serie}` : ""].filter(Boolean).join(" · ");
const nameOf = (party: XmlParty | undefined) => party?.name || (party?.doc ? formatAnyDocument(party.doc) : "Não identificado");

export interface XmlNoteListProps {
  officeId: string;
  rows: readonly XmlNoteRow[];
  /** A lista já é de um cliente só: aparece o lado dele, sem repetir o nome. */
  clientId?: string;
  read: PortalAction<XmlDetails>;
  /** Só para o responsável. */
  remove?: PortalAction<{ notes: number }>;
}

interface Opened {
  note: XmlNoteRow;
  details?: XmlDetails;
  error?: string;
}

function useOpened(officeId: string, read: XmlNoteListProps["read"]) {
  const [opened, setOpened] = React.useState<Opened | null>(null);
  const raise = useRaise();
  const open = async (note: XmlNoteRow) => {
    setOpened({ note });
    if (!note.hasXml) return;
    const result = await callAction(() => read({ officeId, id: note.id })).catch(raise);
    // A gaveta pode já ser de outra nota.
    if (result) setOpened((o) => (o?.note.id === note.id ? { note, ...(result.ok ? { details: result.data } : { error: result.error }) } : o));
  };
  /** Com `ids`, só se a nota aberta for uma delas. */
  const close = (ids?: readonly string[]) => setOpened((o) => (o && ids && !ids.includes(o.note.id) ? o : null));
  return { opened, open, close };
}

export function XmlNoteList({ officeId, rows, clientId, read, remove }: XmlNoteListProps) {
  const marked = useMarked(rows);
  const { opened, open, close } = useOpened(officeId, read);
  const [doomed, setDoomed] = React.useState<readonly XmlNoteRow[]>([]);
  const [asking, setAsking] = React.useState(false);
  const erasing = useRun(remove, () => undefined, toast.error);
  const ask = (notes: readonly XmlNoteRow[]) => {
    setDoomed(notes);
    setAsking(true);
  };
  const erase = () => {
    const ids = doomed.map((n) => n.id);
    erasing.run(
      { officeId, ids },
      ({ notes }) => (notes === 1 ? "Nota excluída" : `${formatNumber(notes)} notas excluídas`),
      () => {
        marked.clear();
        close(ids);
      },
    );
  };
  return (
    <>
      {remove ? <MarkAll marked={marked} total={rows.length} /> : null}
      <ul className="@container flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
        {rows.map((n) => (
          <li key={n.id} className="flex gap-3 p-3">
            {remove ? <Checkbox className="mt-0.5" checked={marked.has(n.id)} aria-label={`Marcar ${titleOf(n)} de ${nameOf(n.issuer)}`} onCheckedChange={(on) => marked.toggle(n.id, on === true)} /> : null}
            {/* Pela largura da lista: no celular, nota e valor em cima, quem e a situação embaixo; no computador, uma linha só. */}
            <button type="button" onClick={() => void open(n)} className="group grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 text-left text-sm @2xl:grid-cols-[11rem_minmax(0,1fr)_7.5rem] @4xl:grid-cols-[11rem_minmax(0,1fr)_minmax(0,14rem)_7.5rem]">
              <span className="min-w-0 @2xl:row-span-2 @4xl:row-span-1">
                <span className="block break-words font-medium text-foreground group-hover:text-brand-fg group-hover:underline">{titleOf(n)}</span>
                <span className="block text-muted">{factsOf(n)}</span>
              </span>
              <span className={cn("text-right font-semibold tabular-nums @2xl:col-start-3 @2xl:row-start-1 @4xl:col-start-4", VOID.has(n.state) ? "text-muted line-through" : "text-foreground")}>{WORTHLESS.has(n.state) ? "" : money(n.total)}</span>
              <span className="col-span-2 min-w-0 break-words text-muted @2xl:col-span-1 @2xl:col-start-2 @2xl:row-start-1">
                <span className="text-foreground">{nameOf(n.issuer)}</span>
                {n.kind === "inutilizacao" ? null : (
                  <>
                    <ArrowRight className="mx-1 inline size-3.5 align-[-0.15em]" aria-label="para" />
                    {n.recipient ? nameOf(n.recipient) : "consumidor"}
                  </>
                )}
              </span>
              <span className="col-span-2 flex min-w-0 flex-wrap content-start gap-1.5 @2xl:col-span-1 @2xl:col-start-2 @2xl:row-start-2 @4xl:col-start-3 @4xl:row-start-1 @4xl:justify-end">
                {n.clients
                  .filter((c) => !clientId || c.id === clientId)
                  .map((c) => (
                    <Badge key={c.id} size="sm" variant="outline" className="max-w-full">
                      <span className="truncate leading-normal">
                        {XML_SIDE_NAMES[c.side]}
                        {clientId ? "" : ` · ${c.name}`}
                      </span>
                    </Badge>
                  ))}
                {n.clients.length ? null : (
                  <Badge size="sm" variant="warning">
                    Sem cliente
                  </Badge>
                )}
                {n.purpose ? (
                  <Badge size="sm" variant="info">
                    {XML_PURPOSE_LABELS[n.purpose]}
                  </Badge>
                ) : null}
                {n.state === "autorizada" || n.kind === "inutilizacao" ? null : (
                  <Badge size="sm" variant={STATE_VARIANTS[n.state]}>
                    {XML_STATE_LABELS[n.state]}
                  </Badge>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {remove ? (
        <BulkBar label="Notas marcadas" count={marked.selected.length} onClear={marked.clear}>
          <Button size="sm" variant="destructive" loading={erasing.pending} onClick={() => ask(marked.selected)}>
            <Trash2 /> Excluir
          </Button>
        </BulkBar>
      ) : null}
      <Drawer open={Boolean(opened)} onOpenChange={(o) => !o && close()}>
        <DrawerContent onOpenAutoFocus={focusPanel}>{opened ? <NoteDetail {...opened} removing={erasing.pending} onRemove={remove ? () => ask([opened.note]) : undefined} /> : null}</DrawerContent>
      </Drawer>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        destructive
        title={doomed.length === 1 ? `Excluir a ${titleOf(doomed[0])}?` : `Excluir ${formatNumber(doomed.length)} notas?`}
        description={
          doomed.length === 1
            ? "Ela sai também das somas e da numeração do mês. Para trazer de volta, é preciso importar o XML de novo."
            : "Elas saem também das somas e da numeração do mês. Para trazer de volta, é preciso importar os XML de novo."
        }
        confirmLabel="Excluir"
        onConfirm={erase}
      />
    </>
  );
}

const Heading = ({ children }: { children: React.ReactNode }) => <h3 className="mb-2 text-sm font-semibold text-foreground">{children}</h3>;

function Party({ label, party, note }: { label: string; party: XmlParty; note: XmlNoteRow }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="break-words text-foreground">{party.name || (note.state === "sem-xml" ? "Ainda sem o XML" : "Não identificado")}</dd>
      {party.doc ? <dd className="text-muted tabular-nums">{formatAnyDocument(party.doc)}</dd> : null}
    </div>
  );
}

function NoteDetail({ note: n, details, error, removing, onRemove }: Opened & { removing: boolean; onRemove?: () => void }) {
  const hints = [XML_STATE_HINTS[n.state], ...n.refusedBy.map((who) => XML_REFUSAL_HINTS[who])].filter(Boolean);
  const taxes = XML_TAXES.flatMap((tax) => (n.taxes?.[tax] ? [{ tax, value: n.taxes[tax]! }] : []));
  const facts = [
    { label: "Mês", text: monthLabel(n.month) },
    { label: "Desconto já tirado do valor", text: n.discount && money(n.discount) },
    { label: "Natureza", text: n.nature },
    { label: "CFOP", text: n.cfops?.join(", ") },
    { label: "Protocolo", text: n.protocol },
  ].filter((f) => f.text);
  return (
    <>
      <DrawerHeader>
        <DrawerTitle>{titleOf(n)}</DrawerTitle>
        <DrawerDescription>{factsOf(n)}</DrawerDescription>
        <div className="mt-1 flex flex-wrap gap-1.5">
          <Badge size="sm" variant={STATE_VARIANTS[n.state]}>
            {XML_STATE_LABELS[n.state]}
            {n.cancelledOn ? ` em ${brDate(n.cancelledOn)}` : ""}
          </Badge>
          {n.purpose ? (
            <Badge size="sm" variant="info">
              {XML_PURPOSE_LABELS[n.purpose]}
            </Badge>
          ) : null}
        </div>
      </DrawerHeader>
      <DrawerBody className="flex flex-col gap-6 text-sm">
        {hints.map((hint) => (
          <p key={hint} className="flex gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-warning-fg">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{hint}</span>
          </p>
        ))}
        {WORTHLESS.has(n.state) ? null : <p className={cn("text-2xl font-semibold tabular-nums", VOID.has(n.state) ? "text-muted line-through" : "text-foreground")}>{money(n.total)}</p>}

        <dl className="grid gap-4 sm:grid-cols-2">
          <Party label="Emitente" party={n.issuer} note={n} />
          {n.kind === "inutilizacao" || (!n.recipient && n.state === "sem-xml") ? null : <Party label="Destinatário" party={n.recipient ?? {}} note={n} />}
          {n.others?.map((party, i) => <Party key={i} label="Também participa" party={party} note={n} />)}
          {n.clients.map((c) => (
            <div key={c.id}>
              <dt className="text-xs text-muted">Cliente do escritório</dt>
              <dd className="break-words text-foreground">
                {c.name} ({XML_SIDE_NAMES[c.side].toLowerCase()})
              </dd>
            </div>
          ))}
          {facts.map((f) => (
            <div key={f.label}>
              <dt className="text-xs text-muted">{f.label}</dt>
              <dd className="text-foreground [overflow-wrap:anywhere]">{f.text}</dd>
            </div>
          ))}
        </dl>

        {taxes.length ? (
          <section>
            <Heading>Impostos</Heading>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {taxes.map(({ tax, value }) => (
                <div key={tax}>
                  <dt className="text-xs text-muted">{XML_TAX_LABELS[tax]}</dt>
                  <dd className="tabular-nums text-foreground">{money(value)}</dd>
                </div>
              ))}
            </dl>
          </section>
        ) : null}

        {!n.hasXml ? null : error ? (
          <FormError message={error} />
        ) : !details ? (
          <div role="status" aria-label="Lendo os itens" className="flex flex-col gap-2">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : (
          <Contents details={details} />
        )}

        {n.events.length ? (
          <section>
            <Heading>Eventos</Heading>
            <ul className="flex flex-col gap-3">
              {n.events.map((e, i) => (
                <li key={i} className="rounded-lg border border-border px-3 py-2">
                  <p className="flex flex-wrap items-baseline justify-between gap-x-4">
                    <span className="font-medium text-foreground">{e.label}</span>
                    {e.at ? <span className="text-muted">{brDate(e.at)}</span> : null}
                  </p>
                  {e.text ? <p className="mt-1 whitespace-pre-line text-foreground [overflow-wrap:anywhere]">{e.text}</p> : null}
                  <p className="mt-1 flex flex-wrap gap-x-4 text-muted">
                    {e.author ? <span>Por {formatAnyDocument(e.author)}</span> : null}
                    {e.protocol ? <span>Protocolo {e.protocol}</span> : null}
                    {e.file ? (
                      <a href={xmlFileHref(n.id, e.file)} className="text-brand-fg hover:underline">
                        Baixar o XML
                      </a>
                    ) : null}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {n.key ? (
          <section>
            <Heading>Chave de acesso</Heading>
            <div className="flex items-center gap-2">
              <p className="min-w-0 flex-1 tabular-nums text-foreground">{n.key.replace(/(.{4})(?=.)/g, "$1 ")}</p>
              <Button size="icon" variant="ghost" onClick={() => void copyText(n.key!, "Chave copiada")} aria-label="Copiar a chave de acesso">
                <Copy />
              </Button>
            </div>
          </section>
        ) : null}
      </DrawerBody>
      {onRemove || n.hasXml ? (
        <DrawerFooter>
          {onRemove ? (
            <Button variant="ghost" className="sm:mr-auto" loading={removing} onClick={onRemove}>
              <Trash2 /> Excluir
            </Button>
          ) : null}
          {n.hasXml ? (
            <a href={xmlFileHref(n.id)} className={buttonVariants()}>
              <Download /> Baixar o XML
            </a>
          ) : null}
        </DrawerFooter>
      ) : null}
    </>
  );
}

function Contents({ details: { items, itemCount, texts } }: { details: XmlDetails }) {
  return (
    <>
      {items.length ? (
        <section>
          <Heading>{itemCount === 1 ? "Item" : `${formatNumber(itemCount)} itens`}</Heading>
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
            {items.map((item, i) => (
              <li key={i} className="flex justify-between gap-4 px-3 py-2">
                <div className="min-w-0">
                  <p className="text-foreground [overflow-wrap:anywhere]">{item.name}</p>
                  <p className="text-xs text-muted [overflow-wrap:anywhere]">{[item.quantity && `${item.quantity} ${item.unit ?? ""}`.trim(), item.code && `cód. ${item.code}`, item.ncm && `NCM ${item.ncm}`, item.cfop && `CFOP ${item.cfop}`].filter(Boolean).join(" · ")}</p>
                </div>
                <span className="shrink-0 tabular-nums text-foreground">{money(item.total)}</span>
              </li>
            ))}
          </ul>
          {itemCount > items.length ? <p className="mt-1 text-muted">Os outros {formatNumber(itemCount - items.length)} estão no XML.</p> : null}
        </section>
      ) : null}
      {texts.map(({ label, text }) => (
        <section key={label}>
          <Heading>{label}</Heading>
          <p className="whitespace-pre-line text-foreground [overflow-wrap:anywhere]">{text}</p>
        </section>
      ))}
    </>
  );
}
