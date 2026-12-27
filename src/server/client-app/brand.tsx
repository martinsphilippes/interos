import "server-only";
/**
 * AppInter (seção 8.5): a marca do escritório fora das telas — logo, ícone do celular e manifesto de instalação. Público:
 * o celular busca estes endereços sem a sessão. Só saem nome, cor e logo.
 */
import { ImageResponse } from "next/og";
import { appIconPath, appInitials, appPath, appTheme, brandVersion, shortAppName } from "@/domain/partners/client-app";
import { publicApp } from "../auth/app-session";
import { appLogo } from "../partners/client-app";

/** Ícones pedidos pelos celulares. "mascara": o Android recorta em círculo, então o desenho fica no miolo. */
const ICONS: Record<string, { size: number; inset: string }> = {
  "180": { size: 180, inset: "10%" },
  "192": { size: 192, inset: "8%" },
  "512": { size: 512, inset: "8%" },
  mascara: { size: 512, inset: "20%" },
};
const DAY = 86_400;
/** O endereço muda a cada logo nova (`?v=`): pode ficar guardado, no celular e no caminho até ele. */
const cached = (days: number) => ({ "cache-control": `public, max-age=${days * DAY}, s-maxage=${days * DAY}`, "x-content-type-options": "nosniff" });
const missing = () => new Response(null, { status: 404, headers: { "cache-control": "public, max-age=60" } });

/** `version`: a marca de que se pede o ícone. Desenhar custa: qualquer outra vai para o endereço certo, já guardado. */
export async function appIcon(slug: string, kind: string, version: string | null): Promise<Response> {
  const icon = Object.hasOwn(ICONS, kind) ? ICONS[kind] : null;
  const found = icon ? await publicApp(slug) : null;
  if (!icon || !found) return missing();
  if (version !== brandVersion(found.app)) return new Response(null, { status: 307, headers: { location: appIconPath(found.app, kind), "cache-control": "public, max-age=60" } });
  const { brand, onBrand } = appTheme(found.app.color);
  const logo = found.app.logoVersion ? await appLogo(slug) : null;
  const box = { width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center" } as const;
  return new ImageResponse(
    logo ? (
      <div style={{ ...box, background: "#ffffff", padding: icon.inset }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- desenho do ícone, não é página */}
        <img alt="" src={`data:${logo.mimeType};base64,${logo.bytes.toString("base64")}`} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
      </div>
    ) : (
      <div style={{ ...box, background: brand, color: onBrand, fontSize: icon.size * (kind === "mascara" ? 0.36 : 0.46), fontWeight: 700 }}>{appInitials(found.app.name)}</div>
    ),
    { width: icon.size, height: icon.size, headers: cached(7) },
  );
}

export async function appLogoImage(slug: string): Promise<Response> {
  const logo = (await publicApp(slug))?.app.logoVersion ? await appLogo(slug) : null;
  return logo ? new Response(new Uint8Array(logo.bytes), { headers: { ...cached(30), "content-type": logo.mimeType } }) : missing();
}

/** Com ele o navegador instala o app com o nome e o ícone do escritório. */
export async function appManifest(slug: string): Promise<Response> {
  const found = await publicApp(slug);
  if (!found) return missing();
  const { app } = found;
  const home = appPath(slug);
  const icon = (kind: string, sizes: string, purpose?: string) => ({ src: appIconPath(app, kind), sizes, type: "image/png", ...(purpose ? { purpose } : {}) });
  const manifest = {
    id: home,
    name: app.name,
    short_name: shortAppName(app.name),
    description: `Guias, documentos e solicitações com ${app.name}.`,
    lang: "pt-BR",
    start_url: home,
    scope: home,
    display: "standalone",
    background_color: "#ffffff",
    theme_color: appTheme(app.color).brand,
    icons: [icon("192", "192x192"), icon("512", "512x512"), icon("mascara", "512x512", "maskable")],
    shortcuts: [
      { name: "Enviar documento", url: `${home}/enviar` },
      { name: "Nova solicitação", url: `${home}/solicitacoes/nova` },
    ],
  };
  return new Response(JSON.stringify(manifest), { headers: { ...cached(0), "content-type": "application/manifest+json; charset=utf-8" } });
}
