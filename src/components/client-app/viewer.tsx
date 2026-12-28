"use client";

import * as React from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { FileKindIcon } from "@/components/files/file-drop-zone";
import { openPdf } from "@/components/files/pdf";
import { loadFile } from "./file-cache";
import { Note, Panel, appButton } from "./ui";

/** Páginas mostradas na tela; um PDF maior que isso se lê baixado. */
const MAX_PAGES = 40;
/** Largura do desenho: nítido também com o zoom que se dá para ler o valor numa tela pequena. */
const DRAW_WIDTH = 1500;

/**
 * Mostra o documento dentro da própria tela. No app instalado do iPhone, abrir o PDF por um link deixa a pessoa presa
 * nele, sem botão de voltar.
 */
export function DocumentViewer({ src, mimeType, title }: { src: string; mimeType: string; title: string }) {
  if (mimeType === "application/pdf") return <PdfView key={src} src={src} title={title} />;
  if (/^image\/(?:png|jpeg|webp|gif)$/.test(mimeType))
    return (
      <Panel className="overflow-hidden p-1.5">
        {/* Documento do cliente, servido com a sessão dele: não passa pelo otimizador de imagens. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={title} className="mx-auto max-h-[80dvh] max-w-full rounded-xl object-contain" />
      </Panel>
    );
  return (
    <Panel className="flex flex-col items-center gap-2 px-6 py-10 text-center text-muted">
      <FileKindIcon mimeType={mimeType} className="size-12" />
      <p className="text-base">Este tipo de arquivo abre em outro programa. Baixe para ver.</p>
    </Panel>
  );
}

function PdfView({ src, title }: { src: string; title: string }) {
  const [doc, setDoc] = React.useState<PDFDocumentProxy | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    let alive = true;
    let opened: PDFDocumentProxy | undefined;
    void (async () => {
      try {
        const blob = await loadFile(src);
        opened = await openPdf(await blob.arrayBuffer());
        if (alive) setDoc(opened);
        else void opened.loadingTask.destroy();
      } catch (error) {
        console.warn("[app] o PDF não abriu na tela", error);
        if (alive) setProblem(error instanceof Error && error.name === "PasswordException" ? "Este PDF tem senha. Baixe para abrir." : "Não foi possível mostrar o documento aqui. Tente de novo ou baixe o arquivo.");
      }
    })();
    return () => {
      alive = false;
      void opened?.loadingTask.destroy();
    };
  }, [src, attempt]);

  if (problem)
    return (
      <Note tone="warning" role="alert">
        <p>{problem}</p>
        <button
          type="button"
          className={appButton("outline", "mt-3")}
          onClick={() => {
            setProblem(null);
            setAttempt((n) => n + 1);
          }}
        >
          Tentar de novo
        </button>
      </Note>
    );
  const pages = Math.min(doc?.numPages ?? 1, MAX_PAGES);
  return (
    <div className="flex flex-col gap-3" aria-label={title} aria-busy={!doc}>
      {Array.from({ length: pages }, (_, i) => (
        <PdfPage key={i} doc={doc} number={i + 1} total={doc?.numPages ?? 1} />
      ))}
      {doc && doc.numPages > MAX_PAGES ? <Note>Este documento tem {doc.numPages} páginas. Baixe para ver as demais.</Note> : null}
    </div>
  );
}

/** Uma página, desenhada quando chega perto da tela. */
function PdfPage({ doc, number, total }: { doc: PDFDocumentProxy | null; number: number; total: number }) {
  const box = React.useRef<HTMLDivElement>(null);
  const canvas = React.useRef<HTMLCanvasElement>(null);
  /** Altura sobre largura; A4 em pé enquanto não se sabe. */
  const [ratio, setRatio] = React.useState(1.414);
  const [drawn, setDrawn] = React.useState(false);
  React.useEffect(() => {
    if (!doc || !box.current) return;
    let alive = true;
    const draw = async () => {
      const page = await doc.getPage(number);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: DRAW_WIDTH / size.width });
      const target = canvas.current;
      if (!alive || !target) return;
      setRatio(size.height / size.width);
      target.width = Math.round(viewport.width);
      target.height = Math.round(viewport.height);
      await page.render({ canvas: target, viewport }).promise;
      if (alive) setDrawn(true);
    };
    const watcher = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        watcher.disconnect();
        draw().catch((error) => alive && console.warn("[app] a página não foi desenhada", error));
      },
      { rootMargin: "800px" },
    );
    watcher.observe(box.current);
    return () => {
      alive = false;
      watcher.disconnect();
    };
  }, [doc, number]);
  return (
    <div ref={box} className="relative overflow-hidden rounded-xl border border-border bg-white shadow-card" style={{ aspectRatio: `1 / ${ratio}` }}>
      <canvas ref={canvas} role="img" aria-label={`Página ${number} de ${total}`} className="size-full" />
      {drawn ? null : <div className="absolute inset-0 animate-pulse bg-surface-muted" aria-hidden />}
    </div>
  );
}
