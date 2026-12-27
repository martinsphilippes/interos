"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, RotateCcw, Send, Upload, X } from "lucide-react";
import {
  DRIVE_ACCEPT,
  DRIVE_FILE_MAX_BYTES,
  DRIVE_MAX_BATCH,
  EVIDENCE_LABELS,
  GENERAL_FOLDER,
  OFFICE_OWN,
  OFFICE_OWN_LABEL,
  competenceOptions,
  driveFileProblem,
  placeGuesser,
  type ClientEvidence,
  type DriveFolder,
  type FolderOption,
} from "@/domain/partners/office-drive";
import { competenceLabel } from "@/domain/partners/office-tasks";
import { formatBytes } from "@/domain/stored-files";
import type { PublishResult } from "@/server/accountant-portal/client-app-actions";
import type { DriveClientOption, FinishedUpload } from "@/server/accountant-portal/drive";
import type { ShareResult } from "@/server/accountant-portal/drive-actions";
import { FileDropZone, useLeaveGuard } from "@/components/files/file-drop-zone";
import { TransferError } from "@/components/files/stored-file-transfer";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { GuideFields, NO_GUIDE, ReachNote, guideInfo, isReadable, readGuideDraft, readGuideDrafts, type AppFilesAccess, type GuideDraft } from "./app-publish";
import { ClientSelect } from "./client-select";
import { OWN_OPTION, pickedFile, sendDriveFile } from "./drive-file";
import { ShareDialog, type ShareTarget } from "./drive-share";
import type { PortalAction } from "./use-run";

type ItemStatus = "escolhendo" | "fila" | "enviando" | "guardado" | "repetido" | "erro";
interface Item {
  key: string;
  file: File;
  /** Cliente reconhecido no nome, e como. */
  by?: ClientEvidence;
  /** "" = falta escolher. */
  client: string;
  folder: string;
  competence: string;
  status: ItemStatus;
  sent: number;
  error?: string;
  saved?: FinishedUpload;
  /** Para o app do cliente; ausente = o PDF ainda não foi lido. */
  guide?: GuideDraft;
}
const readable = (i: Item) => isReadable({ mimeType: i.file.type, size: i.file.size });
const guideOf = (i: Item): GuideDraft => i.guide ?? (readable(i) ? { ...NO_GUIDE, from: "lendo" } : NO_GUIDE);

export interface DriveUploadProps {
  officeId: string;
  today: string;
  clients: readonly DriveClientOption[];
  folders: readonly FolderOption[];
  own: readonly DriveFolder[];
  /** Filtros da tela: valem para o que o nome do arquivo não disser. */
  preset: { client?: string; folder?: string; competence?: string };
  share?: PortalAction<ShareResult>;
  /** Pôr no app do cliente ao enviar; `on`: já vem marcado. */
  app?: AppFilesAccess & { on?: boolean };
}

/** Botão de enviar. Arquivos soltos em qualquer ponto da tela também abrem o envio. */
export function DriveUploadButton(props: DriveUploadProps) {
  const [picked, setPicked] = React.useState<File[] | null>(null);
  const [over, setOver] = React.useState(false);
  const open = picked !== null;
  React.useEffect(() => {
    if (open) return;
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files");
    const drag = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setOver(true);
    };
    // Sair da janela não tem elemento de destino; passar de um elemento a outro tem.
    const leave = (e: DragEvent) => !e.relatedTarget && setOver(false);
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setOver(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length) setPicked(files);
    };
    window.addEventListener("dragover", drag);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", drag);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, [open]);
  return (
    <>
      <Button onClick={() => setPicked([])}>
        <Upload /> Enviar arquivos
      </Button>
      {over && !open ? (
        <div className="pointer-events-none fixed inset-3 z-50 flex items-center justify-center rounded-2xl border-2 border-dashed border-brand bg-overlay" aria-hidden>
          <p className="rounded-xl bg-card-elevated px-6 py-4 text-lg font-semibold text-foreground shadow-pop">Solte para enviar ao DriveInter</p>
        </div>
      ) : null}
      {picked ? <UploadDialog {...props} first={picked} onClose={() => setPicked(null)} /> : null}
    </>
  );
}

/** Enviados ao mesmo tempo: mais que isto só divide a mesma internet. */
const PARALLEL = 3;

function UploadDialog({ officeId, today, clients, folders, own, preset, share, app, first, onClose }: DriveUploadProps & { first: readonly File[]; onClose: () => void }) {
  const router = useRouter();
  const active = React.useMemo(() => clients.filter((c) => !c.inactive), [clients]);
  const guess = React.useMemo(() => placeGuesser(active, own, today), [active, own, today]);
  const months = React.useMemo(() => [{ value: "", label: "Sem mês" }, ...competenceOptions(today, preset.competence)], [today, preset.competence]);

  const toItem = (file: File): Item => {
    const g = guess(file.name);
    // Sem o cliente no nome, vale o da tela. Um cliente inativo não recebe arquivo novo.
    const fallback = preset.client === OFFICE_OWN || active.some((c) => c.id === preset.client) ? (preset.client ?? "") : "";
    return {
      key: `${file.name}|${file.size}|${file.lastModified}`,
      file,
      by: g.client?.by,
      client: g.client?.id ?? fallback,
      folder: g.folder ?? preset.folder ?? GENERAL_FOLDER,
      competence: g.competence ?? preset.competence ?? "",
      status: "escolhendo",
      sent: 0,
    };
  };
  /** Separa o que dá para enviar; o que falta escolher vem primeiro. */
  const sort = (files: readonly File[], current: readonly Item[]) => {
    const picked = files.map(pickedFile);
    const bad = picked.flatMap((f) => {
      const reason = driveFileProblem(f);
      return reason ? [{ name: f.name, reason }] : [];
    });
    const seen = new Set(current.map((i) => i.key));
    const fresh = picked.filter((f) => !driveFileProblem(f)).map(toItem).filter((i) => !seen.has(i.key) && seen.add(i.key));
    const all = [...current, ...fresh];
    return { items: [...all.filter((i) => !i.client), ...all.filter((i) => i.client)].slice(0, DRIVE_MAX_BATCH), bad, extra: Math.max(0, all.length - DRIVE_MAX_BATCH) };
  };
  const [start] = React.useState(() => sort(first, []));
  const [items, setItems] = React.useState<Item[]>(start.items);
  const [refused, setRefused] = React.useState(start.bad);
  const [extra, setExtra] = React.useState(start.extra);
  const [stage, setStage] = React.useState<"escolher" | "enviar" | "pronto">("escolher");
  const [asked, setAsked] = React.useState(false);
  const [target, setTarget] = React.useState<ShareTarget | null>(null);
  const [inApp, setInApp] = React.useState(Boolean(app?.on));
  const [told, setTold] = React.useState<PublishResult["reach"][]>([]);
  /** Guardados que não foram para o app, e por quê. */
  const [outOfApp, setOutOfApp] = React.useState<{ items: readonly Item[]; reason: string } | null>(null);
  const abort = React.useRef<AbortController | null>(null);
  useLeaveGuard(stage === "enviar");

  const add = (files: readonly File[]) => {
    const next = sort(files, items);
    setItems(next.items);
    setRefused((r) => [...r, ...next.bad]);
    setExtra(next.extra);
  };
  const patch = (key: string, change: Partial<Item>) => setItems((list) => list.map((i) => (i.key === key ? { ...i, ...change } : i)));
  const setAll = (change: Partial<Item>, only: (i: Item) => boolean = () => true) => setItems((list) => list.map((i) => (only(i) ? { ...i, ...change } : i)));

  const read = React.useRef(new Set<string>());
  React.useEffect(() => {
    if (!inApp) return;
    const fresh = items.filter((i) => readable(i) && !read.current.has(i.key));
    for (const i of fresh) read.current.add(i.key);
    void readGuideDrafts(
      fresh,
      (i) => readGuideDraft(() => i.file.arrayBuffer(), today),
      (i, guide) => setItems((list) => list.map((x) => (x.key === i.key ? { ...x, guide } : x))),
    );
  }, [inApp, items, today]);
  const forApp = (i: Item) => inApp && i.client !== OFFICE_OWN;
  const reading = items.some((i) => forApp(i) && guideOf(i).from === "lendo");
  const guideError = (i: Item) => {
    const g = forApp(i) ? guideInfo(guideOf(i)) : null;
    return g && "error" in g ? g.error : undefined;
  };
  /** O que já estava no app fica como está: a guia pode ter sido corrigida à mão. */
  const toApp = async (list: readonly Item[]) => {
    const files = list.filter((i) => i.saved && !i.saved.inApp && forApp(i));
    if (!app || !files.length) return;
    const r = await app.publish({
      officeId,
      items: files.map((i) => {
        const g = guideInfo(guideOf(i));
        return { id: i.saved!.id, ...("info" in g ? g.info : {}) };
      }),
    });
    if (!r.ok) return setOutOfApp({ items: files, reason: r.error });
    const { reach, refused } = r.data;
    setOutOfApp(refused.length ? { items: [], reason: refused.map((f) => `${f.name}: ${f.reason}`).join(" ") } : null);
    setTold((t) => [...t, reach]);
  };

  const missing = items.filter((i) => !i.client);
  const wrong = items.filter(guideError).length;
  const totalBytes = items.reduce((sum, i) => sum + i.file.size, 0);

  const send = async (list: readonly Item[]) => {
    setAsked(true);
    if (list.some((i) => !i.client || guideError(i))) return;
    const controller = new AbortController();
    abort.current = controller;
    setStage("enviar");
    setAll({ status: "fila", sent: 0, error: undefined }, (i) => list.some((l) => l.key === i.key));
    const queue = [...list];
    const done: Item[] = [];
    const work = async () => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        const { key, file, client, folder, competence } = item;
        if (controller.signal.aborted) {
          patch(key, { status: "erro", error: "Não enviado." });
          continue;
        }
        patch(key, { status: "enviando" });
        try {
          const saved = await sendDriveFile(officeId, file, { clientId: client === OFFICE_OWN ? null : client, folder, competence: competence || null }, { signal: controller.signal, onProgress: (sent) => patch(key, { sent }) });
          patch(key, { status: saved.repeated ? "repetido" : "guardado", sent: file.size, saved });
          done.push({ ...item, saved });
        } catch (error) {
          patch(key, { status: "erro", error: error instanceof TransferError ? error.message : "Não foi possível ler o arquivo. Ele pode ter sido movido ou alterado." });
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, work));
    await toApp(done);
    setStage("pronto");
    router.refresh();
  };

  const close = () => {
    if (stage !== "enviar") onClose();
  };
  const failed = items.filter((i) => i.status === "erro");
  const names = new Map(clients.map((c) => [c.id, c.name]));
  const unreached = new Set(told.flatMap((r) => r.missing));
  /** Um grupo por cliente, para mandar a cada um só o que é dele. Quem recebeu pelo app não precisa do link. */
  const groups = new Map<string, FinishedUpload[]>();
  for (const { client, saved } of items) if (saved && client !== OFFICE_OWN && (!inApp || unreached.has(client))) groups.set(client, [...(groups.get(client) ?? []), saved]);
  const count = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : null);

  return (
    <>
      <Dialog open onOpenChange={(o) => !o && close()}>
        <DialogContent size="xl" hideClose={stage === "enviar"}>
          <DialogHeader>
            <DialogTitle>{stage === "escolher" ? "Enviar arquivos" : stage === "enviar" ? "Enviando" : failed.length ? "Envio terminado, com falhas" : "Tudo guardado"}</DialogTitle>
            <DialogDescription>
              {stage === "escolher"
                ? "O cliente, a pasta e o mês são reconhecidos pelo nome do arquivo. Confira e envie."
                : stage === "enviar"
                  ? "Deixe esta janela aberta até terminar."
                  : [count(items.filter((i) => i.status === "guardado").length, "guardado", "guardados"), count(items.filter((i) => i.status === "repetido").length, "já estava guardado", "já estavam guardados"), count(failed.length, "falhou", "falharam")].filter(Boolean).join(" · ")}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-3 py-3">
            {stage === "escolher" ? (
              <FileDropZone onFiles={add} label={items.length ? "Escolher mais" : "Escolher arquivos"} accept={DRIVE_ACCEPT} hint={`Até ${DRIVE_MAX_BATCH} por vez, de até ${formatBytes(DRIVE_FILE_MAX_BYTES)} cada.`} />
            ) : null}
            {stage === "escolher" && extra ? (
              <p role="status" className="text-sm text-warning-fg">
                Entraram os primeiros {DRIVE_MAX_BATCH}. Mande {extra === 1 ? "o outro" : `os outros ${extra}`} em seguida.
              </p>
            ) : null}
            {stage === "escolher" && refused.length ? (
              <div role="status" className="rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger-fg">
                <p className="font-medium">{refused.length === 1 ? "1 arquivo ficou de fora" : `${refused.length} arquivos ficaram de fora`}</p>
                <ul className="mt-1 max-h-24 overflow-y-auto">
                  {refused.map((p, i) => (
                    <li key={i} className="break-words">
                      {p.name}: {p.reason}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {stage === "enviar" ? <Progress value={(100 * items.reduce((sum, i) => sum + i.sent, 0)) / Math.max(1, totalBytes)} showValue aria-label="Andamento do envio" /> : null}

            {stage === "escolher" && app && items.length ? (
              <Switch checked={inApp} onCheckedChange={setInApp} label="Mostrar no app do cliente" description="Quem usa o app é avisado. O vencimento e o código da guia são lidos do PDF." className="shrink-0 rounded-lg border border-border bg-surface-muted px-3 py-2.5" />
            ) : null}
            {stage === "pronto" ? told.map((reach, i) => <ReachNote key={i} reach={reach} nameOf={(id) => names.get(id) ?? "Um cliente"} />) : null}
            {stage === "pronto" && outOfApp ? (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger-fg">
                <span className="min-w-0 break-words">Guardado, mas fora do app do cliente. {outOfApp.reason}</span>
                {outOfApp.items.length ? (
                  <Button size="sm" variant="outline" onClick={() => void toApp(outOfApp.items)}>
                    <RotateCcw /> Tentar de novo
                  </Button>
                ) : null}
              </div>
            ) : null}

            {stage === "pronto" && share && groups.size ? (
              <section aria-labelledby="du-share" className="rounded-lg border border-border bg-surface">
                <h3 id="du-share" className="border-b border-border px-3 py-2 text-sm font-semibold text-foreground">
                  {inApp ? "Quem não vê no app recebe por link" : "Mandar para o cliente"}
                </h3>
                <ul className="max-h-64 divide-y divide-border overflow-y-auto scrollbar-thin">
                  {[...groups].map(([client, sent]) => (
                    <li key={client} className="flex items-center gap-3 px-3 py-2">
                      <span className="min-w-0 flex-1 text-sm">
                        <span className="block truncate font-medium text-foreground">{names.get(client) ?? "Cliente"}</span>
                        <span className="text-muted">{sent.length === 1 ? sent[0].name : `${sent.length} arquivos`}</span>
                      </span>
                      <Button size="sm" variant="outline" onClick={() => setTarget({ ids: sent.map((f) => f.id), names: sent.map((f) => f.name), clients: [names.get(client) ?? ""] })} aria-label={`Mandar para ${names.get(client) ?? "o cliente"}`}>
                        <Send /> Mandar
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {stage === "escolher" && items.length > 1 ? (
              <div role="group" aria-label="Preencher vários de uma vez" className="grid gap-2 rounded-lg border border-border bg-surface-muted p-3 sm:grid-cols-3">
                <ClientSelect
                  clients={active}
                  extra={[OWN_OPTION]}
                  value=""
                  disabled={!missing.length}
                  onChange={(client) => setAll({ client }, (i) => !i.client)}
                  label="Cliente dos que faltam"
                  placeholder={missing.length ? (missing.length === 1 ? "Cliente do que falta" : `Cliente dos ${missing.length} que faltam`) : "Todos com cliente"}
                />
                <Select value="" onChange={(e) => e.target.value && setAll({ folder: e.target.value })} aria-label="Pasta de todos" options={[{ value: "", label: "Pasta de todos" }, ...folders.map((f) => ({ value: f.key, label: f.label }))]} />
                <Select value="" onChange={(e) => e.target.value && setAll({ competence: e.target.value === NO_MONTH ? "" : e.target.value })} aria-label="Mês de todos" options={[{ value: "", label: "Mês de todos" }, { value: NO_MONTH, label: "Sem mês" }, ...months.slice(1)]} />
              </div>
            ) : null}

            {items.length ? (
              <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
                {(stage === "pronto" ? [...failed, ...items.filter((i) => i.status !== "erro")] : items).map((i) => (
                  <li key={i.key} className="relative grid grid-cols-2 gap-2 p-3 md:grid-cols-[minmax(0,1fr)_14rem_9rem_10rem_2rem] md:items-center">
                    <div className="col-span-2 min-w-0 max-md:pr-10 md:col-span-1">
                      <p className="break-words text-sm font-medium text-foreground">{i.saved?.name ?? i.file.name}</p>
                      <p className={i.status === "erro" ? "text-xs text-danger-fg" : "text-xs text-muted"}>
                        {i.status === "erro" ? i.error : [formatBytes(i.file.size), i.by && stage === "escolher" ? `cliente ${EVIDENCE_LABELS[i.by]}` : null, STATUS_TEXT[i.status]].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    {stage === "escolher" ? (
                      <>
                        <div className="max-md:col-span-2">
                          <ClientSelect clients={active} extra={[OWN_OPTION]} value={i.client} invalid={asked && !i.client} onChange={(client) => patch(i.key, { client, by: undefined })} label={`Cliente de ${i.file.name}`} placeholder="Escolha o cliente" />
                        </div>
                        <Select value={i.folder} onChange={(e) => patch(i.key, { folder: e.target.value })} aria-label={`Pasta de ${i.file.name}`} options={folders.map((f) => ({ value: f.key, label: f.label }))} />
                        <Select value={i.competence} onChange={(e) => patch(i.key, { competence: e.target.value })} aria-label={`Mês de ${i.file.name}`} options={months.some((m) => m.value === i.competence) ? months : [...months, ...competenceOptions(today, i.competence).slice(0, 1)]} />
                        <Button size="icon" variant="ghost" className="max-md:absolute max-md:right-1 max-md:top-1 md:size-8" onClick={() => setItems((list) => list.filter((x) => x.key !== i.key))} aria-label={`Tirar ${i.file.name}`}>
                          <X />
                        </Button>
                        {forApp(i) ? (
                          <div className="col-span-full">
                            <GuideFields name={i.file.name} value={guideOf(i)} onChange={(guide) => patch(i.key, { guide })} error={asked ? guideError(i) : undefined} />
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <p className="col-span-2 text-sm text-muted md:col-span-4 md:text-right">
                        {[i.client === OFFICE_OWN ? OFFICE_OWN_LABEL : (names.get(i.client) ?? "Cliente"), folders.find((f) => f.key === i.folder)?.label, competenceLabel(i.competence)].filter(Boolean).join(" · ")}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            ) : null}
          </DialogBody>
          <DialogFooter className="sm:items-center">
            {stage === "escolher" ? (
              <>
                {asked && (missing.length || wrong) ? (
                  <p role="alert" className="flex items-center gap-1.5 text-sm text-danger-fg sm:mr-auto">
                    <AlertTriangle className="size-4 shrink-0" aria-hidden /> {missing.length ? `Escolha o cliente de ${missing.length === 1 ? "1 arquivo" : `${missing.length} arquivos`}.` : `Confira ${wrong === 1 ? "1 guia" : `${wrong} guias`}.`}
                  </p>
                ) : null}
                <Button variant="outline" onClick={onClose}>
                  Cancelar
                </Button>
                <Button disabled={!items.length || reading} onClick={() => send(items)}>
                  <Upload /> {reading ? "Lendo as guias…" : items.length > 1 ? `Enviar ${items.length} arquivos` : "Enviar"}
                </Button>
              </>
            ) : stage === "enviar" ? (
              <Button variant="outline" onClick={() => abort.current?.abort()}>
                Cancelar o que falta
              </Button>
            ) : (
              <>
                {failed.length ? (
                  <Button variant="outline" onClick={() => send(failed)}>
                    <RotateCcw /> Tentar de novo ({failed.length})
                  </Button>
                ) : null}
                <Button onClick={onClose}>
                  <CheckCircle2 /> Fechar
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {share ? <ShareDialog officeId={officeId} target={target} create={share} onClose={() => setTarget(null)} /> : null}
    </>
  );
}

const NO_MONTH = "sem";
const STATUS_TEXT: Record<ItemStatus, string | null> = { escolhendo: null, fila: "na fila", enviando: "enviando", guardado: "guardado", repetido: "já estava guardado", erro: null };
