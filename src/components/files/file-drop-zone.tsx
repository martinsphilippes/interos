"use client";

/**
 * Escolher arquivos (genérico): botão (vários arquivos), arrastar e soltar e colar print (Ctrl+V), ícone/miniatura do
 * tipo e aviso antes de sair da página no meio de um envio. Usado nos comprovantes LGPD e nos documentos do cliente.
 */
import * as React from "react";
import { FileArchive, FileAudio, FileImage, FileSpreadsheet, FileText, FileVideo, Mail, Paperclip } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Ícone pelo tipo do arquivo. */
export function FileKindIcon({ mimeType, className }: { mimeType: string; className?: string }) {
  const Icon = mimeType.startsWith("image/")
    ? FileImage
    : mimeType.startsWith("audio/")
      ? FileAudio
      : mimeType.startsWith("video/")
        ? FileVideo
        : mimeType === "message/rfc822" || mimeType === "application/vnd.ms-outlook"
          ? Mail
          : mimeType === "application/zip"
            ? FileArchive
            : /spreadsheet|ms-excel|text\/csv/.test(mimeType)
              ? FileSpreadsheet
              : FileText;
  return <Icon className={className} aria-hidden />;
}

/** Miniatura da imagem ou ícone do tipo. */
export function FileThumb({ thumbnail, mimeType, className }: { thumbnail?: string; mimeType: string; className?: string }) {
  return (
    <span className={cn("flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-surface-muted text-muted", className)}>
      {thumbnail ? (
        // Miniatura em data URL (gerada no navegador): o otimizador de imagens do Next não se aplica.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={thumbnail} alt="" className="size-full object-cover" />
      ) : (
        <FileKindIcon mimeType={mimeType} className="size-5" />
      )}
    </span>
  );
}

/** Arquivos do Ctrl+V (print copiado). Texto colado num campo segue normal. */
export function filesFromPaste(event: React.ClipboardEvent): File[] {
  const data = event.clipboardData;
  if (!data) return [];
  const files = Array.from(data.files ?? []);
  if (!files.length) return [];
  const target = event.target as HTMLElement | null;
  const typing = target?.closest("input, textarea, [contenteditable='true']");
  // Copiar de um editor traz texto + imagem: num campo de texto, vale o texto.
  if (typing && data.types.includes("text/plain")) return [];
  return files;
}

/** Avisa antes de fechar/recarregar a página enquanto há envio em andamento. */
export function useLeaveGuard(active: boolean): void {
  React.useEffect(() => {
    if (!active) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [active]);
}

export interface FileDropOptions {
  onFiles: (files: File[]) => void;
  disabled?: boolean;
  /** `accept` do seletor de arquivos. */
  accept: string;
  /** Um arquivo por vez. */
  single?: boolean;
}

/**
 * Receber arquivos numa área de qualquer desenho: `zone` vai no elemento que recebe (arrastar e colar), `input` dentro
 * dele, `open` no botão que abre o seletor. `over`: há um arquivo sendo arrastado por cima.
 */
export function useFileDrop({ onFiles, disabled, accept, single }: FileDropOptions) {
  const input = React.useRef<HTMLInputElement>(null);
  const [over, setOver] = React.useState(false);
  const inputId = React.useId();

  // Arquivo solto FORA da área: o navegador abriria o arquivo e o formulário seria perdido. Enquanto a área existe,
  // soltar arquivo em outro ponto da página não faz nada (a área continua recebendo normalmente).
  React.useEffect(() => {
    const block = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    window.addEventListener("dragover", block);
    window.addEventListener("drop", block);
    return () => {
      window.removeEventListener("dragover", block);
      window.removeEventListener("drop", block);
    };
  }, []);

  return {
    over,
    inputId,
    open: () => input.current?.click(),
    zone: {
      onDragOver: (e: React.DragEvent) => {
        if (disabled || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: React.DragEvent) => {
        setOver(false);
        if (disabled) return;
        const files = Array.from(e.dataTransfer.files ?? []);
        if (!files.length) return;
        e.preventDefault();
        onFiles(files);
      },
      onPaste: (e: React.ClipboardEvent) => {
        if (disabled) return;
        const files = filesFromPaste(e);
        if (!files.length) return;
        e.preventDefault();
        onFiles(files);
      },
    },
    input: (
      <input
        ref={input}
        id={inputId}
        type="file"
        multiple={!single}
        accept={accept}
        className="sr-only"
        tabIndex={-1}
        disabled={disabled}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    ),
  };
}

/**
 * Arquivos soltos em qualquer ponto da tela, enquanto `active`; fora disso, soltar não faz nada, em vez de o navegador
 * abrir o arquivo no lugar da página. Devolve se há algum sendo arrastado: é quando o `DropHint` aparece.
 */
export function useWindowDrop(active: boolean, onDrop: (data: DataTransfer) => void): boolean {
  const [over, setOver] = React.useState(false);
  const receive = React.useEffectEvent((data: DataTransfer) => {
    if (active) onDrop(data);
  });
  React.useEffect(() => {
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
      receive(e.dataTransfer!);
    };
    window.addEventListener("dragover", drag);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", drag);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, []);
  return active && over;
}

export function DropHint({ children }: { children: React.ReactNode }) {
  return (
    <div className="pointer-events-none fixed inset-3 z-[60] flex items-center justify-center rounded-2xl border-2 border-dashed border-brand bg-overlay" aria-hidden>
      <p className="rounded-xl bg-card-elevated px-6 py-4 text-lg font-semibold text-foreground shadow-pop">{children}</p>
    </div>
  );
}

export interface FileDropZoneProps extends Omit<FileDropOptions, "single"> {
  /** Texto do botão. */
  label: string;
  /** Linha de ajuda (o que enviar e o limite). */
  hint: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
}

/** Área de anexar: botão (vários arquivos), arrastar e soltar e colar print quando o foco está aqui. */
export function FileDropZone({ label, hint, className, children, ...options }: FileDropZoneProps) {
  const { over, inputId, open, zone, input } = useFileDrop(options);
  return (
    <div className={cn("flex flex-col gap-2 rounded-lg border border-dashed border-border-strong p-3 transition-colors", over && "border-brand bg-brand-soft/40", options.disabled && "opacity-60", className)} {...zone}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button type="button" size="sm" variant="outline" disabled={options.disabled} onClick={open} aria-controls={inputId}>
          <Paperclip /> {label}
        </Button>
        <span className="hidden text-xs text-muted sm:inline">ou arraste os arquivos para cá · cole um print (Ctrl+V)</span>
      </div>
      {hint ? <p className="text-xs text-muted">{hint}</p> : null}
      {input}
      {children}
    </div>
  );
}
