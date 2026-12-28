/** Fotos do cliente antes de subir: reduz (a internet do celular agradece) e junta várias num PDF. */
import { photosToPdf, type PhotoPage } from "@/domain/partners/photo-pdf";

/** Lado maior depois de reduzida: um recibo em A4 fica com 190 pontos por polegada, que dá para ler e para imprimir. */
const MAX_SIDE = 2200;
const QUALITY = 0.82;
/** Imagem que já é leve sobe como veio. */
const SMALL = 900 * 1024;

/** Imagem que o navegador desenha. GIF e TIFF sobem como arquivo. */
export const isPhoto = (file: File): boolean => /^image\/(?:jpeg|png|webp|heic|heif)$/.test(file.type);

/** Redesenha a foto no tamanho certo; null = este navegador não abre a imagem (sobe como veio). */
async function redraw(file: File): Promise<(PhotoPage & { blob: Blob }) | null> {
  const url = URL.createObjectURL(file);
  try {
    // Pela <img>, e não por createImageBitmap: é a que respeita a posição em que o celular estava em todo navegador.
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight, 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) return null;
    // O JPEG não tem transparência: o fundo de um print sairia preto.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", QUALITY));
    const { width, height } = canvas;
    // Devolve a memória da foto na hora: o iPhone fecha a página que acumula.
    canvas.width = canvas.height = 0;
    return blob ? { blob, jpeg: new Uint8Array(await blob.arrayBuffer()), width, height } : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const extension = (file: File) => /\.[a-z0-9]{1,8}$/i.exec(file.name)?.[0].toLowerCase() ?? ".jpg";

/** Uma foto com nome que diga o que é. */
export async function preparePhoto(file: File, name: string): Promise<File> {
  if (file.size <= SMALL && /^image\/(?:jpeg|png)$/.test(file.type)) return new File([file], `${name}${extension(file)}`, { type: file.type });
  const photo = await redraw(file);
  if (!photo) return new File([file], `${name}${extension(file)}`, { type: file.type });
  return new File([photo.blob], `${name}.jpg`, { type: "image/jpeg" });
}

/** Várias fotos num PDF, na ordem em que foram escolhidas; null = alguma não abriu, e elas sobem separadas. */
export async function joinPhotos(files: readonly File[], name: string): Promise<File | null> {
  const pages: PhotoPage[] = [];
  for (const file of files) {
    const photo = await redraw(file);
    if (!photo) return null;
    pages.push(photo);
  }
  return new File([photosToPdf(pages)], `${name}.pdf`, { type: "application/pdf" });
}
