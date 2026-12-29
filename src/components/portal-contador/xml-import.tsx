"use client";

/**
 * XMLInter: importar XML, .zip e pastas (seção 8.8). Começa ao soltar, mostra o andamento e termina com o resumo. A janela
 * fica na casca do portal: o Voltar do navegador não interrompe a importação nem some com ela.
 */
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, FolderUp, RotateCcw, Upload, UserPlus } from "lucide-react";
import { monthLabel } from "@/domain/partners/office-tasks";
import { packXmls } from "@/domain/partners/xml-import";
import { tallyFacts } from "@/domain/partners/xml-texts";
import type { XmlImportRow } from "@/server/accountant-portal/xml";
import type { XmlTurn } from "@/server/accountant-portal/xml-actions";
import { formatNumber } from "@/lib/format";
import { DropHint, useLeaveGuard, useWindowDrop } from "@/components/files/file-drop-zone";
import { readJson, request, withRetry } from "@/components/files/stored-file-transfer";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { showInShell } from "./shell-slot";
import type { PortalAction } from "./use-run";
import { ImportFacts, ProblemList, UndoImportButton } from "./xml-moves";
import { xmlHref, xmlImportHref } from "./xml-path";
import { AGAIN_MS, createXmlImport, type XmlEnd, type XmlImportSource, type XmlStage } from "./xml-run";
import { dropped, pickedFrom, type PickFiles } from "./xml-send";

export interface XmlImportProps {
  officeId: string;
  /** Só para quem pode excluir notas. */
  undo?: PortalAction<XmlTurn>;
}

/** Uma por aba. */
const importing = createXmlImport();

const sourceOf = (officeId: string, pick: PickFiles): XmlImportSource => ({
  pick,
  send: (code, { index, files }, signal) => {
    const body = packXmls(files);
    return withRetry(() => request(xmlImportHref(officeId, code, index), { method: "POST", headers: { "content-type": "application/octet-stream" }, body }, (r) => readJson(r), signal), signal);
  },
  finish: (code, end) => withRetry(() => request(xmlImportHref(officeId, code), { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(end) }, (r) => readJson<XmlImportRow>(r))),
});

/** Escolher ou soltar arquivos começa a importação: no botão da página e no "Importar mais" do resumo. */
function useXmlPicker(props: XmlImportProps, active: boolean) {
  const router = useRouter();
  const files = React.useRef<HTMLInputElement>(null);
  const folder = React.useRef<HTMLInputElement>(null);
  const start = (pick: PickFiles) => {
    showInShell(<ImportWindow {...props} />);
    void importing.start(sourceOf(props.officeId, pick)).then((changed) => changed && router.refresh());
  };
  const over = useWindowDrop(active, (data) => start(dropped(data)));
  const onChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = pickedFrom(e.target.files ?? []);
    e.target.value = "";
    if (picked.length) start(async () => picked);
  };
  const input = { type: "file", multiple: true, className: "sr-only", tabIndex: -1, "aria-hidden": true, onChange } as const;
  return {
    pickFiles: () => files.current?.click(),
    pickFolder: () => folder.current?.click(),
    field: (
      <>
        <input ref={files} accept=".xml,.zip,text/xml,application/xml,application/zip" {...input} />
        <input ref={folder} {...input} {...{ webkitdirectory: "" }} />
        {over ? <DropHint>Solte os XML, .zip ou pastas para importar</DropHint> : null}
      </>
    ),
  };
}

const useStage = () => React.useSyncExternalStore(importing.subscribe, importing.get, () => null);

/** Botão de importar. O que for solto em qualquer ponto da tela também entra. */
export function XmlImportButton(props: XmlImportProps) {
  const stage = useStage();
  const { pickFiles, pickFolder, field } = useXmlPicker(props, !stage);
  return (
    <>
      {field}
      <Button size="icon" variant="outline" className="max-md:hidden" onClick={pickFolder} aria-label="Importar uma pasta" title="Importar uma pasta">
        <FolderUp />
      </Button>
      <Button onClick={pickFiles}>
        <Upload /> Importar XML
      </Button>
    </>
  );
}

function ImportWindow(props: XmlImportProps) {
  const stage = useStage();
  return stage ? <ImportDialog {...props} stage={stage} /> : null;
}

function ImportDialog({ stage, ...props }: XmlImportProps & { stage: XmlStage }) {
  const busy = stage.kind !== "pronto";
  const { pickFiles, field } = useXmlPicker(props, !busy);
  useLeaveGuard(busy);
  return (
    <>
      {field}
      <Dialog open onOpenChange={(open) => !open && importing.close()}>
        <DialogContent hideClose={busy}>
          {/* Sempre no mesmo lugar: o leitor de tela só avisa do que muda numa região que já existia. */}
          <p role="status" className="sr-only">
            {spokenOf(stage)}
          </p>
          {stage.kind === "pronto" ? <Summary {...props} end={stage} onMore={pickFiles} /> : stage.kind === "caiu" ? <Stalled {...stage} /> : <Running {...stage} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

const TITLES = { lendo: "Procurando os XML", enviando: "Importando", encerrando: "Montando o resumo", caiu: "A importação parou" };

const spokenOf = (stage: XmlStage): string => {
  if (stage.kind === "caiu") return `${TITLES.caiu}. ${stage.message}`;
  if (stage.kind !== "pronto") return TITLES[stage.kind];
  const facts = stage.result ? tallyFacts(stage.result.tally).map(({ n, label }) => `${formatNumber(n)} ${label}`) : [];
  return `${[titleOf(stage), ...facts].join(", ")}. ${warningOf(stage)}`;
};

/** "Chegaram 200 de 1.000 arquivos." */
const arrived = (n: number, total: number) => `${n === 1 ? "Chegou" : "Chegaram"} ${formatNumber(n)} de ${formatNumber(total)} ${total === 1 ? "arquivo" : "arquivos"}.`;

function Running(stage: Extract<XmlStage, { kind: "lendo" | "enviando" | "encerrando" }>) {
  const text = stage.kind === "lendo" ? (stage.found ? `${formatNumber(stage.found)} encontrados` : "Abrindo os arquivos") : stage.kind === "encerrando" ? TITLES.encerrando : `${formatNumber(stage.done)} de ${formatNumber(stage.total)} arquivos`;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{stage.kind === "lendo" ? TITLES.lendo : TITLES.enviando}</DialogTitle>
        <DialogDescription>Deixe esta aba aberta até terminar.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-2 py-3">
        {stage.kind === "lendo" ? null : <Progress value={(100 * stage.done) / stage.total} showValue aria-label="Andamento da importação" />}
        <p className="text-sm text-muted">{text}</p>
      </DialogBody>
      {stage.kind === "encerrando" ? null : (
        <DialogFooter>
          <Button variant="outline" onClick={importing.stop}>
            {stage.kind === "lendo" ? "Cancelar" : "Parar"}
          </Button>
        </DialogFooter>
      )}
    </>
  );
}

function Stalled({ done, total, message, ending, alone }: Extract<XmlStage, { kind: "caiu" }>) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>{TITLES.caiu}</DialogTitle>
        <DialogDescription>{message}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-2 py-3 text-sm">
        <p className="text-foreground">
          {arrived(done, total)} {ending ? "Falta só encerrar e montar o resumo." : "Continuando, nada entra duas vezes."}
        </p>
        {alone ? <p className="text-muted">Com esta aba aberta, tenta de novo sozinha a cada {AGAIN_MS / 1000} segundos.</p> : null}
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" onClick={() => importing.answer(false)}>
          {ending ? "Fechar sem o resumo" : "Encerrar aqui"}
        </Button>
        <Button onClick={() => importing.answer(true)}>
          <RotateCcw /> {ending ? "Tentar de novo" : "Continuar"}
        </Button>
      </DialogFooter>
    </>
  );
}

/** Arquivos que não chegaram. Sem o resumo, vale a conta do navegador. */
const unsentOf = ({ result, missing }: XmlEnd): number => (result ? (result.unsent ?? 0) : missing);

function titleOf(end: XmlEnd): string {
  const { result, left, tried, stopped } = end;
  if (!result && tried) return "O resumo não chegou";
  if (stopped || unsentOf(end)) return result?.files ? "A importação parou antes do fim" : "Nada foi importado";
  if (!result) return left.refused ? "Nenhuma nota entrou" : "Nenhum XML encontrado";
  const { added, completed, events, voids, repeated } = result.tally;
  if (added + completed + events + voids) return "Importação concluída";
  return repeated && !result.refused ? "Nada novo: tudo já estava aqui" : "Nenhuma nota entrou";
}

/** Por que parou, quantos chegaram e como trazer o resto. */
function warningOf(end: XmlEnd): string {
  const { result, sent, missing, stopped } = end;
  const [got, total] = [result?.files ?? sent, sent + missing];
  const rest = got ? `${arrived(got, total)} Para o resto, importe de novo: nada entra duas vezes.` : `${total === 1 ? "O arquivo não chegou" : `Nenhum dos ${formatNumber(total)} arquivos chegou`}: importe de novo.`;
  return [stopped, unsentOf(end) && rest].filter(Boolean).join(" ");
}

function Summary({ officeId, undo, end, onMore }: XmlImportProps & { end: XmlEnd; onMore: () => void }) {
  const { result, left, tried } = end;
  const { refused, problems, skipped } = result ?? left;
  const orphans = result?.tally.orphans ?? 0;
  const warning = warningOf(end);
  const others = result ? result.clientCount - result.clients.length : 0;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{titleOf(end)}</DialogTitle>
        <DialogDescription>{result ? <ImportFacts tally={result.tally} /> : tried ? "O que chegou está guardado. Veja em Histórico." : warning || "Valem arquivos .xml, .zip e pastas com eles."}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4 py-3 text-sm">
        {warning && tried ? (
          <p className="flex gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-warning-fg">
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
                  <Link href={xmlHref("clientes", { mes: m.month })} onClick={importing.close} className="text-brand-fg hover:underline">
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
                  <Link href={xmlHref("notas", { cliente: c.id, mes: result.months.length === 1 ? result.months[0].month : "todos" })} onClick={importing.close} className="min-w-0 break-words text-brand-fg hover:underline">
                    {c.name}
                  </Link>
                  <span className="text-muted tabular-nums">{formatNumber(c.n)}</span>
                </li>
              ))}
            </ul>
            {others ? <p className="mt-1 text-muted">{others === 1 ? "e mais 1 cliente" : `e mais ${formatNumber(others)} clientes`}</p> : null}
          </section>
        ) : null}
        {orphans ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-muted px-3 py-2.5">
            <p className="min-w-0 flex-1 basis-56 text-foreground">{orphans === 1 ? "1 nota é de quem não está" : `${formatNumber(orphans)} notas são de quem não está`} em Meus clientes.</p>
            <Link href={xmlHref("sem-cliente")} onClick={importing.close} className={buttonVariants({ size: "sm", variant: "outline" })}>
              <UserPlus /> Resolver
            </Link>
          </div>
        ) : null}
        <ProblemList refused={refused} problems={problems} open={!result?.tally.read} />
        {skipped ? <p className="text-muted">{skipped === 1 ? "1 arquivo que não é XML ficou de fora." : `${formatNumber(skipped)} arquivos que não são XML ficaram de fora.`}</p> : null}
      </DialogBody>
      <DialogFooter>
        {result && undo && result.tally.read > result.tally.repeated ? <UndoImportButton officeId={officeId} row={result} undo={undo} onDone={importing.close} className="sm:mr-auto" /> : null}
        <Button variant="outline" onClick={onMore}>
          <Upload /> Importar mais
        </Button>
        <Button onClick={importing.close}>Fechar</Button>
      </DialogFooter>
    </>
  );
}
