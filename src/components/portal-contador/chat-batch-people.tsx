"use client";

/** Quem recebe um envio em lote, com o que vai para cada um, e quem fica de fora e por quê. */
import * as React from "react";
import Link from "next/link";
import { FileText, Pencil, UserRoundX } from "lucide-react";
import { DOCUMENT_TITLE_MAX, NO_PHONE, contactLabel, type BatchContact, type BatchDoc, type BatchRow, type BatchSkip } from "@/domain/partners/office-chat-batch";
import { plain } from "@/domain/partners/office-clients";
import { formatBytes } from "@/domain/stored-files";
import { formatNumber } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { clientHref } from "./chat-path";

/** Linhas desenhadas de uma vez: com mais que isso, a busca é mais rápida que rolar. */
const ROWS = 50;
const SKIPS = 5;

/** O que a pessoa já mudou na revisão. */
export interface BatchChoices {
  contactOf: (row: BatchRow) => BatchContact;
  choose: (row: BatchRow, key: string) => void;
  /** Desmarcados: arquivos ou, num aviso, clientes. */
  off: ReadonlySet<string>;
  mark: (ids: readonly string[], on: boolean) => void;
  titleOf: (doc: BatchDoc) => string;
  rename: (doc: BatchDoc, title: string) => void;
  /** Por que esta mensagem não chega a este contato. */
  problemOf: (row: BatchRow, doc?: BatchDoc) => string | null;
}

/** O que se marca numa linha: só o que chega. */
const idsOf = (row: BatchRow, { problemOf }: BatchChoices): string[] => (row.docs.length ? row.docs.filter((d) => !problemOf(row, d)).map((d) => d.fileId) : problemOf(row) ? [] : [row.clientId]);
const markedOf = (ids: readonly string[], off: ReadonlySet<string>): boolean | "indeterminate" => {
  const on = ids.filter((id) => !off.has(id)).length;
  return on === 0 ? false : on === ids.length || "indeterminate";
};

export function BatchPeople({ rows, choices, children, note }: { rows: readonly BatchRow[]; choices: BatchChoices; /** Como escolher quem entra, num aviso. */ children?: React.ReactNode; note?: string }) {
  const [q, setQ] = React.useState("");
  const [size, setSize] = React.useState(ROWS);
  const words = q.split(/\s+/).map(plain).filter(Boolean);
  const found = words.length
    ? rows.filter((r) => {
        const text = plain([r.clientName, contactLabel(choices.contactOf(r)), ...r.docs.flatMap((d) => [choices.titleOf(d), d.name])].join(" "));
        return words.every((w) => text.includes(w));
      })
    : rows;
  const ids = found.flatMap((r) => idsOf(r, choices));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Quem recebe</CardTitle>
        {note ? <CardDescription>{note}</CardDescription> : null}
      </CardHeader>
      {children ? <div className="flex flex-col gap-4 px-5 pb-4">{children}</div> : null}
      {rows.length > 1 || q ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border px-5 py-2.5">
          <Checkbox checked={markedOf(ids, choices.off)} disabled={!ids.length} onCheckedChange={(on) => choices.mark(ids, on === true)} label={!words.length ? "Marcar todos" : found.length > 1 ? `Marcar os ${formatNumber(found.length)} da busca` : "Marcar o da busca"} />
          {/* A busca continua à vista enquanto filtra: escondida, ela esconderia gente que vai receber. */}
          {rows.length > 10 || q ? <SearchInput value={q} onChange={setQ} placeholder="Buscar cliente ou documento" aria-label="Buscar em quem recebe" maxLength={100} className="sm:ml-auto sm:w-72" /> : null}
        </div>
      ) : null}
      {found.length ? (
        <ul className="border-t border-border">
          {found.slice(0, size).map((row) => (
            <PersonRow key={row.clientId} row={row} choices={choices} />
          ))}
        </ul>
      ) : (
        <p className="border-t border-border px-5 py-6 text-center text-sm text-muted">{rows.length ? "Ninguém com essa busca." : "Ninguém para receber."}</p>
      )}
      {found.length > size ? (
        <div className="border-t border-border px-3 py-2">
          <Button type="button" variant="ghost" size="sm" className="max-md:h-11" onClick={() => setSize(size + ROWS)}>
            Mostrar mais ({formatNumber(found.length - size)})
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

function PersonRow({ row, choices }: { row: BatchRow; choices: BatchChoices }) {
  const ids = idsOf(row, choices);
  const contact = choices.contactOf(row);
  const problem = row.docs.length ? null : choices.problemOf(row);
  return (
    <li className="flex gap-3 border-b border-border px-5 py-3 last:border-b-0">
      <span className="mt-0.5 flex">
        <Checkbox checked={markedOf(ids, choices.off)} disabled={!ids.length} onCheckedChange={(on) => choices.mark(ids, on === true)} aria-label={`Mandar para ${row.clientName}`} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="min-w-0 flex-[1_1_12rem] break-words text-sm font-medium text-foreground">{row.clientName}</span>
          {row.contacts.length > 1 ? (
            <Select size="sm" className="sm:w-64" aria-label={`Quem recebe por ${row.clientName}`} value={contact.key} onChange={(e) => choices.choose(row, e.target.value)} options={row.contacts.map((c) => ({ value: c.key, label: contactLabel(c) }))} />
          ) : (
            <span className="min-w-0 text-sm text-muted [overflow-wrap:anywhere]">{contactLabel(contact)}</span>
          )}
        </div>
        {problem ? <p className="mt-1 text-sm text-warning-fg">{problem}</p> : null}
        {row.docs.length ? (
          <ul className="mt-1.5 flex flex-col gap-2">
            {row.docs.map((doc) => (
              <DocumentLine key={doc.fileId} row={row} doc={doc} choices={choices} />
            ))}
          </ul>
        ) : null}
      </div>
    </li>
  );
}

function DocumentLine({ row, doc, choices }: { row: BatchRow; doc: BatchDoc; choices: BatchChoices }) {
  const [editing, setEditing] = React.useState(false);
  const title = choices.titleOf(doc);
  const problem = choices.problemOf(row, doc);
  const rename = (e: { currentTarget: HTMLInputElement }) => {
    choices.rename(doc, e.currentTarget.value);
    setEditing(false);
  };
  return (
    <li className="flex gap-2.5">
      <span className="mt-0.5 flex">
        {row.docs.length > 1 ? <Checkbox checked={!problem && !choices.off.has(doc.fileId)} disabled={Boolean(problem)} onCheckedChange={(on) => choices.mark([doc.fileId], on === true)} aria-label={`Mandar ${title} para ${row.clientName}`} /> : <FileText className="size-4 text-muted" aria-hidden />}
      </span>
      <div className="min-w-0 flex-1">
        {editing ? (
          <Input
            autoFocus
            defaultValue={title}
            maxLength={DOCUMENT_TITLE_MAX}
            aria-label={`Nome do documento na mensagem para ${row.clientName}`}
            onBlur={rename}
            onKeyDown={(e) => {
              if (e.key === "Escape") setEditing(false);
              if (e.key !== "Enter") return;
              e.preventDefault();
              rename(e);
            }}
          />
        ) : (
          <button type="button" className="group inline-flex max-w-full items-start gap-1.5 text-left text-sm text-foreground pointer-coarse:min-h-11 pointer-coarse:items-center" onClick={() => setEditing(true)} title="Mudar o nome na mensagem">
            <span className="min-w-0 [overflow-wrap:anywhere] group-hover:underline">{title}</span>
            <Pencil className="mt-0.5 size-3.5 shrink-0 text-muted" aria-hidden />
            <span className="sr-only">: mudar o nome na mensagem</span>
          </button>
        )}
        <p className="text-xs text-muted [overflow-wrap:anywhere]">
          {doc.name} · {formatBytes(doc.size)}
        </p>
        {problem ? <p className="mt-0.5 text-sm text-warning-fg">{problem}</p> : null}
      </div>
    </li>
  );
}

/** Quem não recebe. `force`: incluir assim mesmo o que era só um cuidado. */
export function BatchSkips({ skipped, already, force, onFix, busy }: { skipped: readonly BatchSkip[]; already: number; force: (ids: string[]) => void; /** Foi completar o cadastro, em outra aba. */ onFix: () => void; busy: boolean }) {
  const [all, setAll] = React.useState(false);
  if (!skipped.length && !already) return null;
  const shown = all ? skipped : skipped.slice(0, SKIPS);
  const forceable = skipped.filter((s) => s.canForce);
  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <CardTitle className="flex items-center gap-2">
          <UserRoundX className="size-4 text-muted" aria-hidden /> Fica de fora{skipped.length ? ` (${formatNumber(skipped.length)})` : ""}
        </CardTitle>
        {forceable.length > 1 ? (
          <Button type="button" size="sm" variant="outline" className="max-md:h-11" disabled={busy} onClick={() => force(forceable.map((s) => s.id))}>
            Incluir os {formatNumber(forceable.length)} assim mesmo
          </Button>
        ) : null}
      </CardHeader>
      {shown.length ? (
        <ul className="border-t border-border">
          {shown.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-border px-5 py-2.5 last:border-b-0">
              <div className="min-w-0 flex-[1_1_14rem] text-sm">
                <p className="text-foreground [overflow-wrap:anywhere]">{s.client ? `${s.client}: ${s.label}` : s.label}</p>
                <p className="text-muted">{s.reason}</p>
              </div>
              {s.canForce ? (
                <Button type="button" size="sm" variant="outline" className="max-md:h-11" disabled={busy} onClick={() => force([s.id])}>
                  Incluir assim mesmo
                </Button>
              ) : s.reason === NO_PHONE ? (
                <Button asChild size="sm" variant="outline" className="max-md:h-11">
                  <Link href={clientHref(s.client ?? s.label)} target="_blank" onClick={onFix}>
                    Pôr o telefone
                  </Link>
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {skipped.length > shown.length ? (
        <div className="border-t border-border px-3 py-2">
          <Button type="button" variant="ghost" size="sm" className="max-md:h-11" onClick={() => setAll(true)}>
            Mostrar os outros {formatNumber(skipped.length - shown.length)}
          </Button>
        </div>
      ) : null}
      {already ? (
        <p className="border-t border-border px-5 py-3 text-sm text-muted">
          {already === 1 ? "1 arquivo desta pasta já foi" : `${formatNumber(already)} arquivos desta pasta já foram`} pelo WhatsApp e não {already === 1 ? "entra" : "entram"}.
        </p>
      ) : null}
    </Card>
  );
}
