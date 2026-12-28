"use client";

import * as React from "react";
import { AlertTriangle, Camera, CheckCircle2, FileUp, Paperclip, X } from "lucide-react";
import { APP_ACCEPT, APP_FILE_MAX_BYTES, appPath } from "@/domain/partners/client-app";
import { driveExtensionFor, driveFileProblem, driveMimeType } from "@/domain/partners/office-drive";
import { formatBytes } from "@/domain/stored-files";
import { FileKindIcon, filesFromPaste, useLeaveGuard } from "@/components/files/file-drop-zone";
import { TransferError, normalizePickedFile, sha256OfBlob, uploadInParts } from "@/components/files/stored-file-transfer";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import { isPhoto, joinPhotos, preparePhoto } from "./photos";
import { appButton } from "./ui";

export interface SentFile {
  id: string;
  name: string;
}
interface Item {
  key: string;
  file: File;
  photo: boolean;
  /** Miniatura da foto (endereço do próprio aparelho). */
  view?: string;
  error?: string;
  sent?: SentFile;
}
/** Para onde vai: o servidor escolhe a pasta e o mês. */
export type SendTarget = { askId: string } | { ticketId: string } | { clientId: string; kind?: string };

export interface Outbox {
  items: readonly Item[];
  /** Fotos ainda por enviar: com duas ou mais, dá para juntar num PDF. */
  photos: number;
  join: boolean;
  setJoin: (join: boolean) => void;
  add: (files: readonly File[]) => void;
  remove: (key: string) => void;
  clear: () => void;
  /** Porcentagem do envio em andamento; null = parado. */
  progress: number | null;
  /** Manda tudo e devolve o que chegou; null = algo falhou (o motivo fica em cada arquivo). */
  send: (to: SendTarget, photoName: string) => Promise<SentFile[] | null>;
  cancel: () => void;
}

const MAX_ITEMS = 40;
let counter = 0;
const free = (items: readonly Item[]) => items.forEach((i) => i.view && URL.revokeObjectURL(i.view));

/** Arquivos escolhidos e o envio deles, um por vez: a internet do celular não fica mais rápida dividida. */
export function useOutbox(slug: string, max = MAX_ITEMS): Outbox {
  const [items, setItems] = React.useState<Item[]>([]);
  const [join, setJoin] = React.useState(true);
  const [progress, setProgress] = React.useState<number | null>(null);
  const abort = React.useRef<AbortController | null>(null);
  const latest = React.useRef(items);
  React.useEffect(() => {
    latest.current = items;
  }, [items]);
  React.useEffect(() => () => free(latest.current), []);
  useLeaveGuard(progress !== null);

  const add = (files: readonly File[]) => {
    const fresh = files.map((picked): Item => {
      const file = normalizePickedFile(picked, driveMimeType, driveExtensionFor);
      const photo = isPhoto(file);
      // A foto é reduzida antes de subir: o limite vale para o que sobra.
      const problem = photo ? null : (driveFileProblem(file) ?? (file.size > APP_FILE_MAX_BYTES ? `O arquivo tem ${formatBytes(file.size)}; o limite é ${formatBytes(APP_FILE_MAX_BYTES)}.` : null));
      return { key: `a${++counter}`, file, photo, view: photo ? URL.createObjectURL(file) : undefined, error: problem ?? undefined };
    });
    setItems((now) => [...now, ...fresh].slice(0, max));
  };
  const remove = (key: string) => {
    free(items.filter((i) => i.key === key));
    setItems((now) => now.filter((i) => i.key !== key));
  };
  const clear = () => {
    free(items);
    setItems([]);
  };
  const mark = (keys: readonly string[], patch: Partial<Item>) => setItems((now) => now.map((i) => (keys.includes(i.key) ? { ...i, ...patch } : i)));

  const waiting = items.filter((i) => !i.sent);
  const photos = waiting.filter((i) => i.photo);

  const send = async (to: SendTarget, photoName: string): Promise<SentFile[] | null> => {
    const controller = new AbortController();
    abort.current = controller;
    const done = new Map<string, SentFile>(items.flatMap((i) => (i.sent ? [[i.key, i.sent] as const] : [])));
    // Cada envio: os itens que ele leva e como montar o arquivo.
    const together = join && photos.length > 1;
    const lots: { items: Item[]; build: () => Promise<File | null> }[] = [];
    if (together) lots.push({ items: photos, build: () => joinPhotos(photos.map((p) => p.file), photoName) });
    for (const i of waiting) if (!together || !i.photo) lots.push({ items: [i], build: async () => (i.photo ? preparePhoto(i.file, photoName) : i.file) });
    let failed = false;
    setProgress(0);
    for (let at = 0; at < lots.length; at++) {
      const lot = lots[at];
      const keys = lot.items.map((i) => i.key);
      try {
        mark(keys, { error: undefined });
        const file = await lot.build();
        if (!file) {
          // Uma das fotos não abriu: sobem separadas, no fim da fila.
          lots.push(...lot.items.map((i) => ({ items: [i], build: () => preparePhoto(i.file, photoName) })));
          continue;
        }
        const problem = driveFileProblem(file) ?? (file.size > APP_FILE_MAX_BYTES ? `Ficou com ${formatBytes(file.size)}; o limite é ${formatBytes(APP_FILE_MAX_BYTES)}. ${lot.items.length > 1 ? "Mande as fotos em partes ou sem juntar." : ""}` : null);
        if (problem) throw new TransferError(problem);
        const sent = await uploadInParts<SentFile>(
          appPath(slug, "/arquivos"),
          file,
          { name: file.name, size: file.size, sha256: await sha256OfBlob(file), to },
          { complete: { to }, release: true, signal: controller.signal, onProgress: ({ done: bytes, total }) => setProgress(((at + (total ? bytes / total : 0)) / lots.length) * 100) },
        );
        for (const key of keys) done.set(key, sent);
        mark(keys, { sent, error: undefined });
      } catch (error) {
        failed = true;
        mark(keys, { error: error instanceof TransferError ? error.message : "Não foi possível enviar. Tente de novo." });
        if (controller.signal.aborted) break;
      }
    }
    setProgress(null);
    abort.current = null;
    return failed ? null : [...new Map([...done.values()].map((f) => [f.id, f])).values()];
  };

  return { items, photos: photos.length, join, setJoin, add, remove, clear, progress, send, cancel: () => abort.current?.abort() };
}

/** "2 fotos", "3 arquivos". */
export const pickedText = ({ items, photos }: Pick<Outbox, "items" | "photos">): string => (items.length === 1 ? "" : `${items.length} ${photos === items.length ? "fotos" : "arquivos"}`);

const SMALL = "min-h-11 px-3 text-[15px]";
/** Com o dedo, dois botões grandes com o ícone em cima; no computador, um só, em linha. */
const BIG = "min-h-14 px-3 pointer-coarse:min-h-24 pointer-coarse:flex-col pointer-coarse:[&_svg]:size-7";

/** Escolher arquivos e tirar fotos, com a lista do que vai. `small`: anexos de uma conversa. */
export function FilePicker({ box, small, label = "Escolher arquivos" }: { box: Outbox; small?: boolean; label?: string }) {
  const files = React.useRef<HTMLInputElement>(null);
  const camera = React.useRef<HTMLInputElement>(null);
  const [over, setOver] = React.useState(false);
  const busy = box.progress !== null;
  const picked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const chosen = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (chosen.length) box.add(chosen);
  };
  return (
    <div
      className={cn("flex flex-col gap-3", !small && "rounded-2xl border-2 border-dashed border-border-strong bg-surface p-4", over && "border-brand bg-brand-soft")}
      onDragOver={(e) => {
        if (busy || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        if (busy || !e.dataTransfer.files.length) return;
        e.preventDefault();
        box.add(Array.from(e.dataTransfer.files));
      }}
      onPaste={(e) => {
        const pasted = busy ? [] : filesFromPaste(e);
        if (!pasted.length) return;
        e.preventDefault();
        box.add(pasted);
      }}
    >
      <input ref={files} type="file" multiple accept={APP_ACCEPT} className="sr-only" tabIndex={-1} onChange={picked} aria-hidden />
      <input ref={camera} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} onChange={picked} aria-hidden />
      {box.items.length ? (
        <ul className="flex flex-col gap-2" aria-label="Arquivos escolhidos">
          {box.items.map((i) => (
            <PickedFile key={i.key} item={i} busy={busy} onRemove={() => box.remove(i.key)} />
          ))}
        </ul>
      ) : null}
      {box.photos > 1 && !busy ? <Checkbox className="py-1" checked={box.join} onCheckedChange={(v) => box.setJoin(v === true)} label={<span className="text-base">Juntar as {box.photos} fotos em um PDF</span>} /> : null}
      {busy ? (
        <div className="flex flex-col gap-2" role="status">
          <Progress value={box.progress ?? 0} />
          <div className="flex items-center justify-between gap-3 text-base text-muted">
            Enviando… não feche o aplicativo.
            <button type="button" className="min-h-11 shrink-0 font-medium text-brand-fg" onClick={box.cancel}>
              Cancelar
            </button>
          </div>
        </div>
      ) : (
        <div className={cn("grid gap-2", small ? "grid-cols-2" : "pointer-coarse:grid-cols-2")}>
          <button type="button" className={cn(appButton("outline", small ? SMALL : BIG), "hidden pointer-coarse:inline-flex")} onClick={() => camera.current?.click()}>
            <Camera /> {box.photos ? "Outra foto" : "Tirar foto"}
          </button>
          <button type="button" className={appButton("outline", small ? SMALL : BIG)} onClick={() => files.current?.click()}>
            {small ? <Paperclip /> : <FileUp />} {label}
          </button>
        </div>
      )}
      {small ? null : <p className="text-balance text-center text-sm text-muted">Foto, PDF, planilha, XML ou extrato, com até {formatBytes(APP_FILE_MAX_BYTES)} cada.</p>}
    </div>
  );
}

function PickedFile({ item, busy, onRemove }: { item: Item; busy: boolean; onRemove: () => void }) {
  return (
    <li className={cn("flex items-center gap-3 rounded-xl border bg-surface p-2", item.error ? "border-danger/40" : "border-border")}>
      <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-surface-muted text-muted">
        {item.view ? (
          // Foto do próprio aparelho.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.view} alt="" className="size-full object-cover" />
        ) : (
          <FileKindIcon mimeType={driveMimeType(item.file.name) ?? item.file.type} className="size-6" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base text-foreground">{item.photo ? "Foto" : item.file.name}</span>
        {item.error ? (
          <span className="flex items-start gap-1 text-sm text-danger-fg" role="alert">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {item.error}
          </span>
        ) : (
          <span className="block text-sm text-muted">{item.sent ? "Enviado" : formatBytes(item.file.size)}</span>
        )}
      </span>
      {item.sent ? (
        <CheckCircle2 className="mr-2 size-6 shrink-0 text-success" aria-label="Enviado" />
      ) : (
        <button type="button" className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-surface-hover disabled:opacity-40" disabled={busy} onClick={onRemove} aria-label={`Tirar ${item.photo ? "a foto" : item.file.name}`}>
          <X className="size-5" />
        </button>
      )}
    </li>
  );
}
