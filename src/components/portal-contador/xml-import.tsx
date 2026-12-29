"use client";

/** XMLInter: importar XML, .zip e pastas (seção 8.8). Começa ao soltar, mostra o andamento e termina com o resumo. */
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, FolderUp, RotateCcw, Upload, UserPlus } from "lucide-react";
import { monthLabel } from "@/domain/partners/office-tasks";
import { MAX_PROBLEMS, packXmls } from "@/domain/partners/xml-import";
import type { XmlImportRow } from "@/server/accountant-portal/xml";
import type { XmlTurn } from "@/server/accountant-portal/xml-actions";
import { formatNumber } from "@/lib/format";
import { DropHint, useLeaveGuard, useWindowDrop } from "@/components/files/file-drop-zone";
import { CONNECTION_LOST, readJson, request, withRetry } from "@/components/files/stored-file-transfer";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import type { PortalAction } from "./use-run";
import { ImportFacts, ProblemList, UndoImportButton } from "./xml-moves";
import { XML_API, xmlHref } from "./xml-path";
import { collectXmls, dropped, pickedFrom, sendXmls, type PickedFile, type XmlLeftOut, type XmlSource } from "./xml-send";

export interface XmlImportProps {
  officeId: string;
  finish: PortalAction<XmlImportRow>;
  /** Só para quem pode excluir notas. */
  undo?: PortalAction<XmlTurn>;
}

type Stage =
  | { kind: "lendo"; found: number }
  | { kind: "enviando" | "encerrando"; done: number; total: number }
  /** Sem internet: espera a pessoa decidir. */
  | { kind: "caiu"; done: number; total: number; message: string; answer: (again: boolean) => void }
  | ({ kind: "pronto" } & ImportEnd);

interface ImportEnd {
  /** Ausente: nada chegou ao servidor, ou o resumo não voltou. */
  result?: XmlImportRow;
  left: XmlLeftOut;
  /** Arquivos que chegaram. */
  sent: number;
  /** Por que parou antes do fim; "" = a pessoa quis. */
  stopped?: string;
}

function useXmlImport({ officeId, finish }: XmlImportProps) {
  const router = useRouter();
  const [stage, setStage] = React.useState<Stage | null>(null);
  const abort = React.useRef<AbortController | null>(null);

  const start = async (pick: () => Promise<PickedFile[]>) => {
    const { signal } = (abort.current = new AbortController());
    const left: XmlLeftOut = { skipped: 0, refused: 0, problems: [] };
    setStage({ kind: "lendo", found: 0 });
    let sources: XmlSource[];
    try {
      sources = await collectXmls(await pick(), left, (found) => setStage({ kind: "lendo", found }));
    } catch {
      return setStage({ kind: "pronto", left, sent: 0, stopped: "Não foi possível ler a pasta. Ela pode ter sido movida ou alterada." });
    }
    const total = sources.length;
    if (!total) return setStage({ kind: "pronto", left, sent: 0 });
    const code = crypto.randomUUID();
    const move = (kind: "enviando" | "encerrando", done: number) => setStage({ kind, done, total });
    let done = 0;
    move("enviando", 0);
    const { sent, stopped } = await sendXmls(sources, left, {
      signal,
      send: ({ index, files }) => {
        const query = new URLSearchParams({ escritorio: officeId, importacao: code, lote: String(index) });
        const body = packXmls(files);
        return withRetry(() => request(`${XML_API}?${query}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body }, (r) => readJson(r), signal), signal);
      },
      onProgress: (files) => move("enviando", (done = files)),
      onLost: (message) =>
        new Promise((resolve) =>
          setStage({
            kind: "caiu",
            ...{ done, total, message },
            answer: (again) => {
              move("enviando", done);
              resolve(again);
            },
          }),
        ),
    });
    if (!sent) return setStage({ kind: "pronto", left, sent, stopped });
    move("encerrando", sent);
    const { skipped, refused, problems } = left;
    const end = await finish({ officeId, code, skipped, refused, problems: problems.slice(0, MAX_PROBLEMS) }).catch(() => ({ ok: false as const, error: CONNECTION_LOST }));
    setStage({ kind: "pronto", left, sent, stopped: stopped ?? (end.ok ? undefined : end.error), result: end.ok ? end.data : undefined });
    if (!end.ok) router.refresh();
  };
  return { stage, start, stop: () => abort.current?.abort(), close: () => setStage(null) };
}

/** Botão de importar. O que for solto em qualquer ponto da tela também entra. */
export function XmlImportButton(props: XmlImportProps) {
  const files = React.useRef<HTMLInputElement>(null);
  const folder = React.useRef<HTMLInputElement>(null);
  const { stage, start, stop, close } = useXmlImport(props);
  const over = useWindowDrop(!stage || stage.kind === "pronto", (data) => void start(dropped(data)));
  const onChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = pickedFrom(e.target.files ?? []);
    e.target.value = "";
    if (picked.length) void start(async () => picked);
  };
  const input = { type: "file", multiple: true, className: "sr-only", tabIndex: -1, "aria-hidden": true, onChange } as const;
  return (
    <>
      <input ref={files} accept=".xml,.zip,text/xml,application/xml,application/zip" {...input} />
      <input ref={folder} {...input} {...{ webkitdirectory: "" }} />
      <Button size="icon" variant="outline" className="max-md:hidden" onClick={() => folder.current?.click()} aria-label="Importar uma pasta" title="Importar uma pasta">
        <FolderUp />
      </Button>
      <Button onClick={() => files.current?.click()}>
        <Upload /> Importar XML
      </Button>
      {over ? <DropHint>Solte os XML, .zip ou pastas para importar</DropHint> : null}
      {stage ? <ImportDialog {...props} stage={stage} onStop={stop} onClose={close} onMore={() => files.current?.click()} /> : null}
    </>
  );
}

function ImportDialog({ officeId, undo, stage, onStop, onClose, onMore }: XmlImportProps & { stage: Stage; onStop: () => void; onClose: () => void; onMore: () => void }) {
  const busy = stage.kind !== "pronto";
  useLeaveGuard(busy);
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent hideClose={busy}>
        {stage.kind === "pronto" ? (
          <ImportSummary officeId={officeId} undo={undo} end={stage} onClose={onClose} onMore={onMore} />
        ) : stage.kind === "caiu" ? (
          <>
            <DialogHeader>
              <DialogTitle>A conexão caiu</DialogTitle>
              <DialogDescription>{stage.message}</DialogDescription>
            </DialogHeader>
            <DialogBody className="py-3 text-sm text-foreground">
              Chegaram {formatNumber(stage.done)} de {formatNumber(stage.total)} arquivos. Continuando, nada entra duas vezes.
            </DialogBody>
            <DialogFooter>
              <Button variant="outline" onClick={() => stage.answer(false)}>
                Encerrar aqui
              </Button>
              <Button onClick={() => stage.answer(true)}>
                <RotateCcw /> Continuar
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{stage.kind === "lendo" ? "Procurando os XML" : "Importando"}</DialogTitle>
              <DialogDescription>Deixe esta janela aberta até terminar.</DialogDescription>
            </DialogHeader>
            <DialogBody className="flex flex-col gap-2 py-3">
              {stage.kind === "lendo" ? null : <Progress value={(100 * stage.done) / stage.total} showValue aria-label="Andamento da importação" />}
              <p role="status" className="text-sm text-muted">
                {stage.kind === "lendo" ? (stage.found ? `${formatNumber(stage.found)} encontrados` : "Abrindo os arquivos") : stage.kind === "encerrando" ? "Montando o resumo" : `${formatNumber(stage.done)} de ${formatNumber(stage.total)} arquivos`}
              </p>
            </DialogBody>
            {stage.kind === "enviando" ? (
              <DialogFooter>
                <Button variant="outline" onClick={onStop}>
                  Parar
                </Button>
              </DialogFooter>
            ) : null}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function titleOf({ result, sent, stopped }: ImportEnd): string {
  if (!result) return sent ? "Importação feita" : stopped === undefined ? "Nenhum XML encontrado" : "Nada foi importado";
  const { added, completed, events, voids, repeated } = result.tally;
  return added + completed + events + voids ? "Importação concluída" : repeated ? "Nada novo: tudo já estava aqui" : "Nenhuma nota entrou";
}

function ImportSummary({ officeId, undo, end, onClose, onMore }: Pick<XmlImportProps, "officeId" | "undo"> & { end: ImportEnd; onClose: () => void; onMore: () => void }) {
  const { result, left, sent, stopped } = end;
  const { refused, problems, skipped } = result ?? left;
  const orphans = result?.tally.orphans ?? 0;
  const warning = stopped === undefined ? "" : [result && "Parou antes do fim: o que já tinha chegado entrou.", stopped].filter(Boolean).join(" ");
  return (
    <>
      <DialogHeader>
        <DialogTitle>{titleOf(end)}</DialogTitle>
        <DialogDescription>{result ? <ImportFacts tally={result.tally} /> : sent ? "O resumo não chegou, mas as notas estão guardadas. Veja em Histórico." : stopped === undefined ? "Valem arquivos .xml, .zip e pastas com eles." : "Nenhum arquivo chegou a ser enviado."}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4 py-3 text-sm">
        {warning ? (
          <p role="alert" className="flex gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-warning-fg">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{warning}</span>
          </p>
        ) : null}
        {result?.months.length ? (
          <section>
            <h3 className="mb-1 font-semibold text-foreground">Por mês</h3>
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {result.months.map((m) => (
                <li key={m.month}>
                  <Link href={xmlHref("clientes", { mes: m.month })} onClick={onClose} className="text-brand-fg hover:underline">
                    {monthLabel(m.month)}
                  </Link>{" "}
                  <span className="text-muted tabular-nums">{formatNumber(m.n)}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {result?.clients.length ? (
          <section>
            <h3 className="mb-1 font-semibold text-foreground">Por cliente</h3>
            <ul className="flex flex-col gap-1">
              {result.clients.map((c) => (
                <li key={c.id} className="flex justify-between gap-3">
                  <Link href={xmlHref("notas", { cliente: c.id, mes: result.months.length === 1 ? result.months[0].month : "todos" })} onClick={onClose} className="min-w-0 break-words text-brand-fg hover:underline">
                    {c.name}
                  </Link>
                  <span className="text-muted tabular-nums">{formatNumber(c.n)}</span>
                </li>
              ))}
            </ul>
            {result.clientCount > result.clients.length ? <p className="mt-1 text-muted">e mais {formatNumber(result.clientCount - result.clients.length)} clientes</p> : null}
          </section>
        ) : null}
        {orphans ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-muted px-3 py-2.5">
            <p className="min-w-0 flex-1 basis-56 text-foreground">{orphans === 1 ? "1 nota é de quem não está" : `${formatNumber(orphans)} notas são de quem não está`} em Meus clientes.</p>
            <Link href={xmlHref("sem-cliente")} onClick={onClose} className={buttonVariants({ size: "sm", variant: "outline" })}>
              <UserPlus /> Resolver
            </Link>
          </div>
        ) : null}
        <ProblemList refused={refused} problems={problems} open={!result?.tally.read} />
        {skipped ? <p className="text-muted">{skipped === 1 ? "1 arquivo que não é XML ficou de fora." : `${formatNumber(skipped)} arquivos que não são XML ficaram de fora.`}</p> : null}
      </DialogBody>
      <DialogFooter>
        {result && undo && result.tally.read > result.tally.repeated ? <UndoImportButton officeId={officeId} row={result} undo={undo} onDone={onClose} className="sm:mr-auto" /> : null}
        <Button variant="outline" onClick={onMore}>
          <Upload /> Importar mais
        </Button>
        <Button onClick={onClose}>Fechar</Button>
      </DialogFooter>
    </>
  );
}
