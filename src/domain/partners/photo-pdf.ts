/**
 * AppInter (seção 8.5): várias fotos num PDF só, uma por página, para o contador receber "Contas pagas.pdf" em vez de oito
 * fotos soltas. O PDF aceita o JPEG como ele é, então não precisa de biblioteca. Puro.
 */
export interface PhotoPage {
  jpeg: Uint8Array;
  width: number;
  height: number;
}

const A4 = [595.28, 841.89] as const;
const MARGIN = 18;
const n = (v: number) => String(Math.round(v * 100) / 100);

export function photosToPdf(photos: readonly PhotoPage[]): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let size = 0;
  const put = (piece: string | Uint8Array) => {
    const bytes = typeof piece === "string" ? encoder.encode(piece) : piece;
    parts.push(bytes);
    size += bytes.length;
  };
  /** Objetos na ordem do número: 1 = catálogo, 2 = páginas, e três por foto (página, desenho e imagem). */
  const object = (body: string, stream?: Uint8Array) => {
    offsets.push(size);
    put(`${offsets.length} 0 obj\n${body}\n`);
    if (stream) {
      put("stream\n");
      put(stream);
      put("\nendstream\n");
    }
    put("endobj\n");
  };

  put("%PDF-1.4\n");
  // Bytes altos no começo: quem copia o arquivo sabe que é binário.
  put(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  object("<< /Type /Catalog /Pages 2 0 R >>");
  object(`<< /Type /Pages /Count ${photos.length} /Kids [${photos.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}] >>`);
  photos.forEach(({ jpeg, width, height }, i) => {
    const page = 3 + i * 3;
    const [w, h] = width > height ? [A4[1], A4[0]] : A4;
    const scale = Math.min((w - 2 * MARGIN) / width, (h - 2 * MARGIN) / height);
    const [iw, ih] = [width * scale, height * scale];
    const draw = encoder.encode(`q ${n(iw)} 0 0 ${n(ih)} ${n((w - iw) / 2)} ${n((h - ih) / 2)} cm /F Do Q`);
    object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(w)} ${n(h)}] /Contents ${page + 1} 0 R /Resources << /XObject << /F ${page + 2} 0 R >> >> >>`);
    object(`<< /Length ${draw.length} >>`, draw);
    object(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`, jpeg);
  });
  const start = size;
  put(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);

  const pdf = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    pdf.set(p, at);
    at += p.length;
  }
  return pdf;
}
