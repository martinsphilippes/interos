"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, FileText, Plus, Smartphone } from "lucide-react";
import { reachText } from "@/domain/partners/client-app-office";
import { paymentProblem, type AppPublication, type PaymentInfo } from "@/domain/partners/office-drive";
import { PAY_CODE_LABELS, parsePayCode, readGuide } from "@/domain/partners/pay-code";
import { parseMoneyInput } from "@/domain/stock";
import type { PublishResult } from "@/server/accountant-portal/client-app-actions";
import type { FilesOutcome } from "@/server/accountant-portal/drive";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { DateInput } from "@/components/ui/date-input";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { APP_PATH } from "./app-parts";
import { fileHref } from "./drive-file";
import type { PortalAction } from "./use-run";

/** O que quem publica pode fazer com um arquivo no app do cliente. */
export interface AppFilesAccess {
  publish: PortalAction<PublishResult>;
  unpublish: PortalAction<FilesOutcome>;
}

// ---------------------------------------------------------------------------
// Dados da guia
// ---------------------------------------------------------------------------

/** Vencimento, valor e código como estão sendo digitados. */
export interface GuideDraft {
  /** É uma guia: tem vencimento. */
  on: boolean;
  dueDate: string;
  amount: string;
  payCode: string;
  /** De onde vieram: `lendo` = o PDF está sendo lido; `parcelas` = há mais de uma guia nele. */
  from?: "lendo" | "pdf" | "parcelas";
}
export const NO_GUIDE: GuideDraft = { on: false, dueDate: "", amount: "", payCode: "" };

export function guideDraft(info: PaymentInfo | null | undefined, from?: GuideDraft["from"]): GuideDraft {
  if (!info?.dueDate && !info?.payCode) return NO_GUIDE;
  return { on: true, dueDate: info.dueDate ?? "", amount: info.amount?.toLocaleString("pt-BR", { minimumFractionDigits: 2 }) ?? "", payCode: info.payCode ?? "", from };
}

/** O que vai para o app, ou o que falta acertar. */
export function guideInfo(d: GuideDraft): { info: PaymentInfo } | { error: string } {
  if (!d.on) return { info: {} };
  const info: PaymentInfo = { dueDate: d.dueDate || undefined, amount: d.amount.trim() ? parseMoneyInput(d.amount) : undefined, payCode: d.payCode.trim() || undefined };
  const error = info.dueDate ? paymentProblem(info) : "Informe o vencimento da guia.";
  return error ? { error } : { info };
}

/** Guia tem poucos KB; um PDF maior que isto é balancete ou contrato digitalizado. */
const READ_MAX_BYTES = 5 * 1024 * 1024;
export const isReadable = (file: { mimeType: string; size: number }): boolean => file.mimeType === "application/pdf" && file.size <= READ_MAX_BYTES;

/** Lê o PDF no próprio navegador atrás do código de pagamento. O que não é guia, ou não abre, volta sem nada. */
export async function readGuideDraft(load: () => Promise<ArrayBuffer>, today: string, suggestedDue?: string): Promise<GuideDraft> {
  try {
    const { pdfText } = await import("@/components/files/pdf");
    const read = readGuide(await pdfText(await load()), today);
    if (!read) return NO_GUIDE;
    return read.payCode ? guideDraft({ ...read, dueDate: read.dueDate ?? suggestedDue }, "pdf") : { ...NO_GUIDE, from: "parcelas" };
  } catch {
    return NO_GUIDE;
  }
}

/** Lê vários de uma vez, sem travar o navegador. */
export async function readGuideDrafts<T>(items: readonly T[], read: (item: T) => Promise<GuideDraft>, done: (item: T, draft: GuideDraft) => void): Promise<void> {
  const queue = [...items];
  const work = async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) done(item, await read(item));
  };
  await Promise.all([work(), work(), work()]);
}

/** Campos da guia. Fechados quando o arquivo não é uma: folha, balancete e contrato não têm o que preencher. */
export function GuideFields({ name, value, onChange, disabled, error }: { name: string; value: GuideDraft; onChange: (next: GuideDraft) => void; disabled?: boolean; error?: string }) {
  const id = React.useId();
  const set = (patch: Partial<GuideDraft>) => onChange({ ...value, ...patch });
  if (value.from === "lendo") return <p className="text-xs text-muted">Procurando o código de pagamento no PDF…</p>;
  if (!value.on)
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button type="button" size="sm" variant="ghost" className="-ml-3" disabled={disabled} onClick={() => set({ on: true })} aria-label={`${name} é uma guia para pagar`}>
          <Plus /> É uma guia para pagar
        </Button>
        {value.from === "parcelas" ? <span className="text-xs text-warning-fg">Há mais de uma guia neste PDF: o sistema não escolhe por você.</span> : null}
      </div>
    );
  const code = value.payCode.trim() ? parsePayCode(value.payCode) : null;
  return (
    <div role="group" aria-label={`Guia ${name}`} className="grid grid-cols-2 gap-x-2 gap-y-3 rounded-lg border border-border bg-surface-muted p-3 sm:grid-cols-[9.5rem_8rem_minmax(0,1fr)]">
      <FormField label="Vencimento" htmlFor={`${id}d`} required>
        <DateInput id={`${id}d`} value={value.dueDate} disabled={disabled} invalid={Boolean(error) && !value.dueDate} onChange={(e) => set({ dueDate: e.target.value })} />
      </FormField>
      <FormField label="Valor" htmlFor={`${id}v`}>
        <Input id={`${id}v`} inputMode="decimal" value={value.amount} disabled={disabled} placeholder="0,00" maxLength={20} onChange={(e) => set({ amount: e.target.value })} />
      </FormField>
      <FormField
        label="Código para pagar"
        htmlFor={`${id}c`}
        className="col-span-2 sm:col-span-1"
        error={value.payCode.trim() && !code ? "Não confere. Copie de novo ou deixe em branco." : undefined}
        hint={code ? `Conferido: ${PAY_CODE_LABELS[code.kind]}.` : "Linha digitável ou Pix copia e cola."}
      >
        <Input id={`${id}c`} value={value.payCode} disabled={disabled} maxLength={600} autoComplete="off" onChange={(e) => set({ payCode: e.target.value })} />
      </FormField>
      <div className="col-span-full flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span className={error ? "text-danger-fg" : undefined} role={error ? "alert" : undefined}>
          {error ?? (value.from === "pdf" ? "Lido do PDF. Confira antes de mandar." : "O cliente vê o vencimento, copia o código e recebe um lembrete.")}
        </span>
        <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => onChange({ ...NO_GUIDE })}>
          Não é guia
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pôr no app
// ---------------------------------------------------------------------------

export interface PublishTarget {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  clientId: string | null;
  clientName: string;
  app?: AppPublication;
  /** Vencimento a sugerir quando a guia não traz o dela (o prazo da tarefa). */
  suggestedDue?: string;
}

/** Quem foi avisado e quem ainda não usa o app: destes, alguém precisa cuidar por fora. */
export function ReachNote({ reach, nameOf }: { reach: PublishResult["reach"]; nameOf: (clientId: string) => string }) {
  const text = reachText(reach, nameOf);
  if (!text) return null;
  return (
    <p role="status" className="text-sm text-muted">
      {text}{" "}
      {reach.missing.length ? (
        <Link href={`${APP_PATH}?aba=acessos`} className="text-brand-fg hover:underline">
          Dar acesso
        </Link>
      ) : null}
    </p>
  );
}

/** Põe um ou vários arquivos no app do cliente; no que já está lá, corrige os dados da guia. */
export function PublishDialog({ officeId, today, targets, publish, onClose }: { officeId: string; today: string; targets: readonly PublishTarget[] | null; publish: PortalAction<PublishResult>; onClose: (changed: boolean) => void }) {
  return (
    <Dialog open={Boolean(targets?.length)} onOpenChange={(o) => !o && onClose(false)}>
      <DialogContent size="lg">{targets?.length ? <PublishForm key={targets.map((t) => t.id).join()} officeId={officeId} today={today} targets={targets} publish={publish} onClose={onClose} /> : null}</DialogContent>
    </Dialog>
  );
}

function PublishForm({ officeId, today, targets, publish, onClose }: { officeId: string; today: string; targets: readonly PublishTarget[]; publish: PortalAction<PublishResult>; onClose: (changed: boolean) => void }) {
  const router = useRouter();
  const files = targets.filter((t) => t.clientId);
  const own = targets.length - files.length;
  const [drafts, setDrafts] = React.useState<Record<string, GuideDraft>>(() => Object.fromEntries(files.map((f) => [f.id, f.app ? guideDraft(f.app) : isReadable(f) ? { ...NO_GUIDE, from: "lendo" } : NO_GUIDE])));
  const [asked, setAsked] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<PublishResult | null>(null);
  const [pending, start] = React.useTransition();
  const [first] = files;
  const fixing = files.length === 1 && Boolean(first.app);

  const toRead = React.useRef(files.filter((f) => !f.app && isReadable(f)));
  React.useEffect(() => {
    let open = true;
    void readGuideDrafts(
      toRead.current,
      (f) => readGuideDraft(async () => (await fetch(fileHref(f.id))).arrayBuffer(), today, f.suggestedDue),
      (f, draft) => open && setDrafts((d) => ({ ...d, [f.id]: draft })),
    );
    return () => {
      open = false;
    };
  }, [today]);

  const checked = files.map((f) => ({ file: f, ...guideInfo(drafts[f.id]) }));
  const wrong = checked.filter((c) => "error" in c).length;
  const reading = Object.values(drafts).some((d) => d.from === "lendo");
  const submit = () => {
    setAsked(true);
    setError(null);
    if (wrong) return;
    start(async () => {
      const r = await publish({ officeId, items: checked.map((c) => ({ id: c.file.id, ...("info" in c ? c.info : {}) })) });
      if (!r.ok) return setError(r.error);
      router.refresh();
      const { changed, fresh, reach, refused } = r.data;
      // Só segura a janela quando há algo a resolver.
      if (reach.missing.length || refused.length) return setResult(r.data);
      toast.success(fresh ? `No app do cliente. ${reachText(reach, () => "")}`.trim() : changed ? "Guia corrigida" : "Nada mudou");
      onClose(true);
    });
  };

  if (!files.length)
    return (
      <>
        <DialogHeader>
          <DialogTitle>Pôr no app do cliente</DialogTitle>
          <DialogDescription>{own === 1 ? "Este arquivo é do escritório." : "Estes arquivos são do escritório."} Para o cliente ver, mude primeiro o cliente do arquivo.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={() => onClose(false)}>Fechar</Button>
        </DialogFooter>
      </>
    );
  if (result) {
    const names = new Map(files.map((f) => [f.clientId!, f.clientName]));
    return (
      <>
        <DialogHeader>
          <DialogTitle>{result.fresh === 1 ? "1 arquivo no app do cliente" : `${result.fresh} arquivos no app do cliente`}</DialogTitle>
          <DialogDescription>{reachText(result.reach, (id) => names.get(id) ?? "Um cliente")}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3 py-3 text-sm">
          {result.reach.missing.length ? <p className="text-muted">O documento já está lá e aparece assim que a pessoa entrar. Até isso acontecer, mande o link pelo WhatsApp em “Mandar”.</p> : null}
          {result.refused.length ? (
            <ul className="rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-danger-fg">
              {result.refused.map((r, i) => (
                <li key={i} className="break-words">
                  {r.name}: {r.reason}
                </li>
              ))}
            </ul>
          ) : null}
        </DialogBody>
        <DialogFooter>
          {result.reach.missing.length ? (
            <Link href={`${APP_PATH}?aba=acessos`} className={buttonVariants({ variant: "outline" })}>
              Dar acesso
            </Link>
          ) : null}
          <Button onClick={() => onClose(true)}>Fechar</Button>
        </DialogFooter>
      </>
    );
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>{fixing ? "Corrigir a guia" : files.length === 1 ? "Pôr no app do cliente" : `Pôr ${files.length} arquivos no app`}</DialogTitle>
        <DialogDescription>{fixing ? `${first.name}, de ${first.clientName}. O cliente vê a correção na hora, sem novo aviso.` : "Cada cliente vê só o que é dele, e quem usa o app é avisado."}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-3 py-3">
        {own ? <p className="text-sm text-warning-fg">{own === 1 ? "1 arquivo é do escritório e fica de fora." : `${own} arquivos são do escritório e ficam de fora.`}</p> : null}
        <ul className="flex flex-col gap-3">
          {checked.map((c) => (
            <li key={c.file.id} className="flex flex-col gap-1.5">
              {fixing ? null : (
                <p className="flex items-start gap-2 text-sm">
                  <FileText className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
                  <span className="min-w-0 break-words">
                    <span className="font-medium text-foreground">{c.file.name}</span> <span className="text-muted">{c.file.clientName}</span>
                  </span>
                </p>
              )}
              <GuideFields name={c.file.name} value={drafts[c.file.id]} disabled={pending} error={asked && "error" in c ? c.error : undefined} onChange={(next) => setDrafts((d) => ({ ...d, [c.file.id]: next }))} />
            </li>
          ))}
        </ul>
        <FormError message={error} />
      </DialogBody>
      <DialogFooter className="sm:items-center">
        {asked && wrong && files.length > 1 ? <p className="text-sm text-danger-fg sm:mr-auto">{wrong === 1 ? "Confira 1 guia." : `Confira ${wrong} guias.`}</p> : null}
        <Button variant="outline" onClick={() => onClose(false)}>
          Cancelar
        </Button>
        <Button loading={pending} disabled={reading} onClick={submit}>
          {pending ? null : fixing ? <CheckCircle2 /> : <Smartphone />} {fixing ? "Salvar" : "Pôr no app"}
        </Button>
      </DialogFooter>
    </>
  );
}
