import type { Metadata, Viewport } from "next";
import { appPath, appTheme, shortAppName } from "@/domain/partners/client-app";
import { publicApp } from "@/server/auth/app-session";
import { appBaseUrl } from "@/server/client-app/channels";
import { INSTALL_BOOT } from "@/components/client-app/install-boot";

type Params = Promise<{ office: string }>;

/** Nome, ícone e manifesto do escritório: é o que o celular usa ao instalar e o que o WhatsApp mostra no convite. */
export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { office } = await params;
  const [app, base] = await Promise.all([publicApp(office).then((found) => found?.app), appBaseUrl()]);
  const robots = { index: false, follow: false };
  if (!app) return { title: { absolute: "Aplicativo não disponível" }, robots, manifest: null, icons: null };
  const version = app.logoVersion ?? app.color.slice(1);
  const icon = (kind: string) => `${appPath(office, `/icone/${kind}`)}?v=${version}`;
  const description = `Guias, documentos e solicitações com ${app.name}.`;
  return {
    // A imagem do convite no WhatsApp precisa do endereço completo.
    metadataBase: base ? new URL(base) : undefined,
    title: { absolute: app.name, template: `%s · ${app.name}` },
    description,
    applicationName: app.name,
    manifest: appPath(office, "/manifesto"),
    robots,
    icons: { icon: [{ url: icon("192"), sizes: "192x192", type: "image/png" }], apple: [{ url: icon("180"), sizes: "180x180" }] },
    appleWebApp: { capable: true, title: shortAppName(app.name), statusBarStyle: "default" },
    openGraph: { title: app.name, description, images: [{ url: icon("512"), width: 512, height: 512 }] },
  };
}

export async function generateViewport({ params }: { params: Params }): Promise<Viewport> {
  const app = (await publicApp((await params).office))?.app;
  return { themeColor: appTheme(app?.color ?? "").brand, colorScheme: "light" };
}

/** O app de um escritório para os clientes dele (AppInter, seção 8.5): tema claro, na cor do escritório. */
export default async function OfficeAppLayout({ children, params }: { children: React.ReactNode; params: Params }) {
  const app = (await publicApp((await params).office))?.app;
  const t = appTheme(app?.color ?? "");
  // Na página inteira, e não só aqui dentro: as janelas são montadas fora do app. `appTheme` só devolve cores (#rrggbb).
  const colors = `html:root:has(.client-app){--color-brand:${t.action};--color-brand-hover:${t.actionHover};--color-brand-active:${t.actionActive};--color-brand-fg:${t.action};--color-brand-soft:${t.soft};--color-brand-soft-hover:${t.softHover};--color-ring:${t.action};--app-brand:${t.brand};--app-on-brand:${t.onBrand}}`;
  return (
    <div className="client-app flex min-h-dvh flex-1 flex-col bg-canvas text-foreground">
      <style dangerouslySetInnerHTML={{ __html: colors }} />
      <script dangerouslySetInnerHTML={{ __html: INSTALL_BOOT }} />
      {app ? children : <Unavailable />}
    </div>
  );
}

function Unavailable() {
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <section className="flex max-w-md flex-col gap-3 text-center">
        <h1 className="text-xl font-semibold">Este aplicativo não está disponível</h1>
        <p className="text-muted">Confira o endereço ou fale com o seu escritório de contabilidade.</p>
      </section>
    </main>
  );
}
