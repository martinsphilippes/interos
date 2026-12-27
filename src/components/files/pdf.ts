/**
 * PDF no navegador (pdf.js, da Mozilla), carregado só por quem abre um: são uns 500 KB. Serve ao visualizador do app do
 * cliente e à leitura das guias na hora de publicar. O conteúdo não sai do aparelho.
 */
import type { PDFDocumentProxy } from "pdfjs-dist";

/** Descompressores de imagem de scanner (JBIG2, JPEG 2000) e cores (ICC): o pdf.js só os pede quando a página usa. */
const DECODERS: Readonly<Record<string, string>> = {
  "jbig2.wasm": new URL("pdfjs-dist/wasm/jbig2.wasm", import.meta.url).href,
  "openjpeg.wasm": new URL("pdfjs-dist/wasm/openjpeg.wasm", import.meta.url).href,
  "qcms_bg.wasm": new URL("pdfjs-dist/wasm/qcms_bg.wasm", import.meta.url).href,
};
class Decoders {
  async fetch({ filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    const url = DECODERS[filename];
    if (!url) throw new Error(`Sem ${filename}`);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${filename}: ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  }
}

/** Abre o PDF; quem chama fecha com `loadingTask.destroy()`. Lança se não for um PDF, tiver senha ou o navegador for antigo demais. */
export async function openPdf(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  // A versão "legacy" roda nos celulares de uns anos atrás.
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).href;
  return pdfjs.getDocument({ data, BinaryDataFactory: Decoders, disableWorkerRendering: true, enableXfa: false, verbosity: 0 }).promise;
}

interface Piece {
  text: string;
  x: number;
  y: number;
}

/** Texto das primeiras páginas, em linhas de cima para baixo: a ordem interna do PDF separa o rótulo do valor. */
export async function pdfText(data: ArrayBuffer, maxPages = 3): Promise<string> {
  const doc = await openPdf(data);
  try {
    const pages: string[] = [];
    for (let n = 1; n <= Math.min(doc.numPages, maxPages); n++) {
      const { items } = await (await doc.getPage(n)).getTextContent();
      const pieces = items.flatMap((i): Piece[] => ("str" in i && i.str.trim() ? [{ text: i.str, x: i.transform[4], y: i.transform[5] }] : []));
      pieces.sort((a, b) => b.y - a.y || a.x - b.x);
      const lines: Piece[][] = [];
      for (const p of pieces) {
        const line = lines[lines.length - 1];
        // Mesma linha: até 3 pontos de diferença na altura.
        if (line && Math.abs(line[0].y - p.y) <= 3) line.push(p);
        else lines.push([p]);
      }
      pages.push(lines.map((l) => l.sort((a, b) => a.x - b.x).map((p) => p.text).join(" ")).join("\n"));
    }
    return pages.join("\n");
  } finally {
    void doc.loadingTask.destroy();
  }
}
