"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AlertTriangle, Check, Copy, Download, RotateCcw, Search, Share2, X } from "lucide-react";
import { appPath } from "@/domain/partners/client-app";
import { parsePayCode } from "@/domain/partners/pay-code";
import { formatCurrency } from "@/lib/format";
import { payDocumentAction, seeDocumentAction } from "@/server/client-app/actions";
import type { AppDoc } from "@/server/client-app/data";
import { Input } from "@/components/ui/input";
import { ScrollRow } from "@/components/ui/scroll-row";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { attempt } from "./attempt";
import { isIosApp } from "./device";
import { loadFile } from "./file-cache";
import { Note, Panel, Problem, appButton, appField, appSelect } from "./ui";

// ---------------------------------------------------------------------------
// Filtros da lista
// ---------------------------------------------------------------------------

export interface DocsFilterProps {
  clients: { id: string; name: string }[];
  folders: { key: string; label: string }[];
  value: { empresa?: string; pasta?: string; q?: string };
}

export function DocsFilter({ clients, folders, value }: DocsFilterProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [q, setQ] = React.useState(value.q ?? "");
  const [pending, start] = React.useTransition();
  const timer = React.useRef<number | undefined>(undefined);
  const go = (patch: Partial<DocsFilterProps["value"]>) => {
    const params = new URLSearchParams(Object.entries({ ...value, q, ...patch }).filter((e): e is [string, string] => Boolean(e[1]?.trim())));
    start(() => router.replace(params.size ? `${pathname}?${params}` : pathname, { scroll: false }));
  };
  const chip = (active: boolean) => cn("inline-flex min-h-11 shrink-0 items-center rounded-full border px-4 text-base font-medium", active ? "border-brand bg-brand text-white" : "border-border-strong bg-surface text-foreground");
  return (
    <div className="flex flex-col gap-3" aria-busy={pending}>
      <Input
        type="search"
        aria-label="Buscar documento"
        placeholder="Buscar: DAS, contrato, novembro…"
        className={cn(appField, "pl-11")}
        leadingIcon={<Search />}
        trailing={
          q ? (
            <button
              type="button"
              className="flex size-10 items-center justify-center"
              aria-label="Limpar a busca"
              onClick={() => {
                setQ("");
                go({ q: undefined });
              }}
            >
              <X />
            </button>
          ) : undefined
        }
        value={q}
        onChange={(e) => {
          const next = e.target.value;
          setQ(next);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => go({ q: next }), 400);
        }}
      />
      {clients.length > 1 ? <Select aria-label="Empresa" className={appSelect} value={value.empresa ?? ""} onChange={(e) => go({ empresa: e.target.value || undefined, pasta: undefined })} options={[{ value: "", label: "Todas as empresas" }, ...clients.map((c) => ({ value: c.id, label: c.name }))]} /> : null}
      {folders.length > 1 ? (
        <ScrollRow className="-mx-4 gap-2 px-4" role="group" aria-label="Assunto">
          <button type="button" className={chip(!value.pasta)} aria-pressed={!value.pasta} onClick={() => go({ pasta: undefined })}>
            Tudo
          </button>
          {folders.map((f) => (
            <button key={f.key} type="button" className={chip(value.pasta === f.key)} aria-pressed={value.pasta === f.key} onClick={() => go({ pasta: f.key })}>
              {f.label}
            </button>
          ))}
        </ScrollRow>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Guia
// ---------------------------------------------------------------------------

/** Copia o código e diz onde colar: é o passo em que mais gente trava. */
export function CopyCode({ code, className }: { code: string; className?: string }) {
  const [state, setState] = React.useState<"" | "copiado" | "manual">("");
  const pix = parsePayCode(code)?.kind === "pix";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setState("copiado");
    } catch {
      setState("manual");
    }
  };
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <button type="button" className={appButton("primary", "min-h-14 text-lg")} onClick={() => void copy()}>
        {state === "copiado" ? <Check /> : <Copy />} {state === "copiado" ? "Copiado" : pix ? "Copiar Pix" : "Copiar código de barras"}
      </button>
      {state === "copiado" ? (
        <p className="text-center text-base text-success-fg" role="status">
          Agora abra o aplicativo do seu banco e cole em {pix ? "“Pix Copia e Cola”" : "“Pagar conta”"}.
        </p>
      ) : null}
      {state === "manual" ? <textarea readOnly value={code} onFocus={(e) => e.target.select()} aria-label="Código para pagar" className="min-h-20 rounded-xl border border-border-strong bg-surface-muted p-3 font-mono text-sm" /> : null}
    </div>
  );
}

export interface PayBoxProps {
  slug: string;
  id: string;
  pay: NonNullable<AppDoc["pay"]>;
  readOnly: boolean;
}

/** Vencimento, valor, código e "já paguei". */
export function PayBox({ slug, id, pay, readOnly }: PayBoxProps) {
  const router = useRouter();
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  const mark = async (paid: boolean) => {
    setPending(true);
    setError(null);
    const r = await attempt(payDocumentAction(slug, id, paid));
    setPending(false);
    if (r.ok) router.refresh();
    else setError(r.error);
  };
  if (pay.state === "paga")
    return (
      <Panel className="flex flex-col gap-3 p-4">
        <p className="flex items-center gap-2 text-lg font-semibold text-success-fg">
          <Check className="size-6" aria-hidden /> Paga
        </p>
        <p className="text-base text-muted">{pay.paidText}.</p>
        <Problem message={error} />
        <button type="button" className={appButton("outline")} disabled={pending || readOnly} onClick={() => void mark(false)}>
          <RotateCcw /> {pending ? "Desfazendo…" : "Ainda não paguei"}
        </button>
      </Panel>
    );
  const late = pay.state === "vencida";
  return (
    <Panel className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
        <p className={cn("text-xl font-semibold", late ? "text-danger-fg" : pay.state === "hoje" ? "text-warning-fg" : "text-foreground")}>{pay.dueText}</p>
        {pay.amount ? <p className="text-2xl font-semibold tabular-nums text-foreground">{formatCurrency(pay.amount)}</p> : null}
      </div>
      {late ? (
        <Note tone="warning" icon={<AlertTriangle aria-hidden />}>
          Guia vencida costuma ser recusada pelo banco ou sair com multa. Peça uma atualizada antes de pagar.
        </Note>
      ) : null}
      {late ? (
        <Link href={appPath(slug, `/solicitacoes/nova?tipo=guia&sobre=${encodeURIComponent(id)}`)} className={appButton("primary", "min-h-14 text-lg")}>
          Pedir guia atualizada
        </Link>
      ) : pay.code ? (
        <CopyCode code={pay.code} />
      ) : null}
      <Problem message={error} />
      <button type="button" className={appButton("outline")} disabled={pending || readOnly} onClick={() => void mark(true)}>
        <Check /> {pending ? "Marcando…" : "Já paguei"}
      </button>
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Arquivo
// ---------------------------------------------------------------------------

/** Registra que o cliente abriu o documento: é a prova de entrega do escritório. */
export function SeeDocument({ slug, id }: { slug: string; id: string }) {
  React.useEffect(() => {
    void seeDocumentAction(slug, id).catch(() => undefined);
  }, [slug, id]);
  return null;
}

const never = () => () => undefined;
/** O aparelho compartilha arquivos? null = ainda não se sabe. */
const useSharing = () =>
  React.useSyncExternalStore<{ share: boolean; onlyShare: boolean } | null>(
    never,
    () => sharing(),
    () => null,
  );
let known: { share: boolean; onlyShare: boolean } | undefined;
function sharing() {
  if (!known) {
    let share = false;
    try {
      share = Boolean(navigator.canShare?.({ files: [new File(["a"], "a.pdf", { type: "application/pdf" })] }));
    } catch {
      share = false;
    }
    // No app instalado do iPhone, "baixar" abre o arquivo por cima, sem volta: lá se salva por "Compartilhar".
    known = { share, onlyShare: share && isIosApp() };
  }
  return known;
}

export function FileActions({ src, name, mimeType }: { src: string; name: string; mimeType: string }) {
  const can = useSharing();
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  const share = async () => {
    setError(null);
    setPending(true);
    try {
      const file = new File([await loadFile(src)], name, { type: mimeType });
      await navigator.share({ files: [file] });
    } catch (e) {
      // Fechar a janela de compartilhar não é erro. Se o arquivo demorou, o navegador exige outro toque.
      const kind = e instanceof Error ? e.name : "";
      if (kind === "NotAllowedError") setError("O documento já está pronto. Toque de novo para compartilhar.");
      else if (kind !== "AbortError") setError(e instanceof Error && kind === "Error" ? e.message : "Não foi possível compartilhar. Baixe o documento.");
    }
    setPending(false);
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="grid auto-cols-fr grid-flow-col gap-2">
        {can?.share ? (
          <button type="button" className={appButton("outline")} disabled={pending} onClick={() => void share()}>
            <Share2 /> {pending ? "Preparando…" : can.onlyShare ? "Salvar ou compartilhar" : "Compartilhar"}
          </button>
        ) : null}
        {can?.onlyShare ? null : (
          <a href={`${src}?download=1`} className={appButton("outline")}>
            <Download /> Baixar
          </a>
        )}
      </div>
      <Problem message={error} />
    </div>
  );
}
