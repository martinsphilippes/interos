"use client";

/** XMLInter: confere uma relação de chaves de acesso com as notas guardadas (seção 8.8). Nada é gravado. */
import * as React from "react";
import { AlertTriangle, CheckCircle2, Copy, ListChecks } from "lucide-react";
import { readKeys } from "@/domain/partners/fiscal-keys";
import { formatAnyDocument } from "@/domain/partners/office-clients";
import { competenceLabel } from "@/domain/partners/office-tasks";
import { XML_KIND_LABELS, XML_STATE_LABELS } from "@/domain/partners/xml-texts";
import type { XmlKeyRow, XmlKeysCheck } from "@/server/accountant-portal/xml";
import { formatNumber } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Textarea } from "@/components/ui/textarea";
import { copyText } from "./copy-text";
import { useRun, type PortalAction } from "./use-run";

/** Linhas mostradas; "Copiar" leva todas. */
const MAX_SHOWN = 200;
const MAX_UNREAD = 20;

const keysOf = (n: number) => (n === 1 ? "1 chave" : `${formatNumber(n)} chaves`);

export function XmlKeysCheckForm({ officeId, check }: { officeId: string; check: PortalAction<XmlKeysCheck> }) {
  const [text, setText] = React.useState("");
  const [result, setResult] = React.useState<XmlKeysCheck | null>(null);
  const [unread, setUnread] = React.useState<readonly string[]>([]);
  const { error, setError, pending, run } = useRun(check, setResult);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const read = readKeys(text);
    setResult(null);
    setUnread(read.unread);
    if (read.keys.length) return run({ officeId, keys: read.keys.map((k) => k.key) }, null);
    setError(read.unread.length ? null : "Nenhuma chave de acesso no texto. Ela tem 44 números; a da nota de serviço nacional, 50.");
  };
  return (
    <div className="flex flex-col gap-4">
      <Card className="p-4">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <FormField label="Relação de chaves" htmlFor="xk-text" hint="Pode colar a planilha ou o relatório inteiro: só as chaves de acesso são lidas.">
            <Textarea id="xk-text" rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder="Cole aqui a relação do site da Sefaz, do sistema do cliente ou do arquivo SPED" spellCheck={false} />
          </FormField>
          <FormError message={error} />
          <Button type="submit" className="self-start" loading={pending} disabled={!text.trim()}>
            <ListChecks /> Conferir
          </Button>
        </form>
      </Card>
      <UnreadList lines={unread} />
      {result ? (
        <div role="status" className="flex flex-col gap-4">
          {result.missing.length ? (
            <KeyList
              title={result.missing.length === 1 ? "1 nota não está aqui" : `${formatNumber(result.missing.length)} notas não estão aqui`}
              description={`De ${keysOf(result.total)}. Peça o XML ao cliente ou baixe no site da Sefaz.`}
              rows={result.missing}
              action={
                <Button size="sm" variant="outline" onClick={() => void copyText(result.missing.map((r) => r.key).join("\n"), "Chaves copiadas")}>
                  <Copy /> Copiar as chaves
                </Button>
              }
            />
          ) : (
            <Card className="flex items-center gap-3 p-4 text-sm text-foreground">
              {unread.length ? null : <CheckCircle2 className="size-5 shrink-0 text-success-fg" aria-hidden />}
              {unread.length
                ? result.total === 1
                  ? "Da outra chave, a nota está aqui."
                  : `Das outras ${keysOf(result.total)}, todas as notas estão aqui.`
                : result.total === 1
                  ? "A nota desta chave está aqui."
                  : `As notas das ${keysOf(result.total)} estão aqui.`}
            </Card>
          )}
          {result.attention.length ? (
            <KeyList title={result.attention.length === 1 ? "1 está aqui, mas pede atenção" : `${formatNumber(result.attention.length)} estão aqui, mas pedem atenção`} description="Confira o lançamento no sistema contábil." rows={result.attention} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** O que tem cara de chave e não foi conferido: sem isto, a pessoa sairia achando que está tudo aqui. */
function UnreadList({ lines }: { lines: readonly string[] }) {
  if (!lines.length) return null;
  const different = [...new Set(lines)];
  return (
    <div role="alert" className="flex gap-2 rounded-lg border border-warning/40 bg-warning-soft px-4 py-3 text-sm text-warning-fg">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0">
        <p className="font-medium">{lines.length === 1 ? "1 chave não foi conferida" : `${formatNumber(lines.length)} chaves não foram conferidas`}</p>
        <p>Há número trocado, faltando ou cortado pelo Excel, ou é de documento que não entra aqui, como o cupom SAT. Confira no original:</p>
        <ul className="mt-1.5 flex flex-col gap-0.5 text-xs tabular-nums text-foreground [overflow-wrap:anywhere]">
          {different.slice(0, MAX_UNREAD).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        {different.length > MAX_UNREAD ? <p className="mt-1">e mais {formatNumber(different.length - MAX_UNREAD)}</p> : null}
      </div>
    </div>
  );
}

function KeyList({ title, description, rows, action }: { title: string; description: string; rows: readonly XmlKeyRow[]; action?: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-border bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0 flex-1 basis-60">
          <h2 className="font-semibold text-foreground">{title}</h2>
          <p className="text-sm text-muted">{description}</p>
        </div>
        {action}
      </div>
      <ul className="divide-y divide-border">
        {rows.slice(0, MAX_SHOWN).map((r) => (
          <li key={r.key} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 px-4 py-2.5 text-sm">
            <span className="font-medium text-foreground sm:w-56">
              {XML_KIND_LABELS[r.kind]} {r.number}
              {r.serie && r.kind !== "nfse" ? <span className="font-normal text-muted"> série {r.serie}</span> : null}
            </span>
            <span className="min-w-0 flex-1 basis-56 text-muted">
              {r.client ?? formatAnyDocument(r.issuer)}, {competenceLabel(r.month)}
              <span className="block text-xs tabular-nums [overflow-wrap:anywhere]">{r.key}</span>
            </span>
            {r.state && r.state !== "sem-xml" ? (
              <Badge size="sm" variant={r.state === "cancelada" || r.state === "denegada" ? "danger" : "warning"}>
                {XML_STATE_LABELS[r.state]}
              </Badge>
            ) : r.state ? (
              <Badge size="sm" variant="warning">
                Só o evento chegou
              </Badge>
            ) : null}
          </li>
        ))}
      </ul>
      {rows.length > MAX_SHOWN ? <p className="border-t border-border px-4 py-2.5 text-sm text-muted">e mais {formatNumber(rows.length - MAX_SHOWN)}</p> : null}
    </section>
  );
}
