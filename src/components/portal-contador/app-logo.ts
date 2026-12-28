import { LOGO_MAX_CHARS } from "@/domain/partners/client-app";

export const LOGO_ACCEPT = "image/png,image/jpeg,image/webp,image/svg+xml";
/** Maior lado, em pixels: do que fica nítido no ícone do celular ao mínimo aceitável. */
const SIZES = [512, 384, 256, 192];
const WORK_SIZE = 1024;
/** SVG sem medidas próprias. */
const NO_SIZE = 512;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

function paint(source: CanvasImageSource, from: Box, longest: number, { background, enlarge }: { background?: string; enlarge?: boolean } = {}): HTMLCanvasElement {
  const scale = Math.min(enlarge ? Infinity : 1, longest / Math.max(from.width, from.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(from.width * scale));
  canvas.height = Math.max(1, Math.round(from.height * scale));
  const ctx = canvas.getContext("2d")!;
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, from.x, from.y, from.width, from.height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Onde há desenho: sem as margens transparentes ou brancas, que deixariam a logo miúda no app. null = só há branco. */
function drawing(canvas: HTMLCanvasElement): Box | null {
  const { width, height } = canvas;
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, width, height);
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i += 4) {
      if (data[i + 3] < 16 || (data[i] > 244 && data[i + 1] > 244 && data[i + 2] > 244)) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/** Logo pronta para o app, em data URL: sem margens e reduzida até caber. Se não der, o erro diz o que fazer. */
export async function readLogo(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => {
      throw new Error("Não foi possível abrir esta imagem. Use PNG, JPG, WebP ou SVG.");
    });
    // Desenho vetorial cresce sem borrar: um SVG de 40 px também sai nítido.
    const canvas = paint(image, { x: 0, y: 0, width: image.naturalWidth || NO_SIZE, height: image.naturalHeight || NO_SIZE }, WORK_SIZE, { enlarge: file.type === "image/svg+xml" });
    const box = drawing(canvas);
    if (!box) throw new Error("Esta logo é toda branca e não apareceria no app. Use a versão colorida.");
    // PNG guarda o fundo transparente; JPG só para imagem com muitos detalhes, que em PNG não caberia.
    for (const size of SIZES) {
      const png = paint(canvas, box, size).toDataURL("image/png");
      if (png.length <= LOGO_MAX_CHARS) return png;
    }
    for (const size of SIZES) {
      const jpeg = paint(canvas, box, size, { background: "#ffffff" }).toDataURL("image/jpeg", 0.85);
      if (jpeg.length <= LOGO_MAX_CHARS) return jpeg;
    }
    throw new Error("Esta imagem tem detalhes demais para uma logo. Use uma versão mais simples.");
  } finally {
    URL.revokeObjectURL(url);
  }
}
