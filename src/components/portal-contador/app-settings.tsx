"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, ExternalLink, FileText, ImageUp, Smartphone, Trash2 } from "lucide-react";
import { APP_COLORS, DEFAULT_APP_COLOR, SLUG_MAX, appInitials, appPath, appTheme, shortAppName, slugFrom, slugProblem } from "@/domain/partners/client-app";
import type { AppBrand } from "@/server/accountant-portal/client-app";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { LOGO_ACCEPT, readLogo } from "./app-logo";
import { appHref } from "./app-path";
import { copyText } from "./copy-text";
import { useRun, type PortalAction } from "./use-run";

export interface AppSettingsProps {
  officeId: string;
  /** null = ainda não criado. */
  app: AppBrand | null;
  /** Do cadastro do escritório, para o primeiro acesso já vir pronto. */
  suggested: { name: string; whatsapp: string };
  /** Endereço do sistema, sem a barra do fim. */
  base: string;
  save: PortalAction<{ slug: string; created: boolean }>;
}

/** A marca do app do escritório, com a prévia ao lado mudando junto. Serve também para criar o app. */
export function AppSettings({ officeId, app, suggested, base, save }: AppSettingsProps) {
  const router = useRouter();
  const [f, setF] = React.useState({ name: app?.name ?? suggested.name, slug: app?.slug ?? slugFrom(suggested.name), color: app?.color ?? DEFAULT_APP_COLOR, whatsapp: app?.whatsapp ?? suggested.whatsapp });
  /** O endereço acompanha o nome até alguém digitar nele. */
  const [follows, setFollows] = React.useState(!app);
  /** undefined = a que já está no app; null = sem logo. */
  const [logo, setLogo] = React.useState<string | null | undefined>(undefined);
  const [logoError, setLogoError] = React.useState<string | null>(null);
  const picker = React.useRef<HTMLInputElement>(null);
  const { error, pending, run } = useRun(save, ({ created }) => {
    setLogo(undefined);
    if (created) router.push(appHref("acessos"));
  });
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const shown = logo === undefined ? (app?.logoVersion ? `${appPath(app.slug, "/logo")}?v=${app.logoVersion}` : null) : logo;
  const address = `${base}${appPath(f.slug)}`;
  const visible = address.replace(/^https?:\/\//, "");
  const wrong = f.slug ? slugProblem(f.slug) : null;

  const pick = async (file: File | undefined) => {
    setLogoError(null);
    if (!file) return;
    try {
      setLogo(await readLogo(file));
    } catch (e) {
      setLogoError(e instanceof Error ? e.message : "Não foi possível abrir esta imagem.");
    }
  };

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <Card>
        <CardHeader>
          <CardTitle>{app ? "Marca do app" : "Crie o app do escritório"}</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="flex flex-col gap-5"
            onSubmit={(e) => {
              e.preventDefault();
              run({ officeId, ...f, logo }, ({ created }) => (created ? "App criado. Agora, convide os clientes." : "App alterado"));
            }}
          >
            <FormField label="Nome do app" htmlFor="as-name" required hint={f.name.trim() ? `Embaixo do ícone no celular: ${shortAppName(f.name.trim())}` : "Como os clientes conhecem o escritório."}>
              <Input id="as-name" value={f.name} onChange={(e) => set({ name: e.target.value, ...(follows ? { slug: slugFrom(e.target.value) } : {}) })} required minLength={2} maxLength={40} />
            </FormField>

            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-foreground">Logo</span>
              <div className="flex flex-wrap items-center gap-3">
                <span className="flex h-16 w-28 shrink-0 items-center justify-center rounded-lg border border-border bg-white p-2">
                  {shown ? (
                    // Já reduzida pelo próprio app: o otimizador de imagens não se aplica.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={shown} alt="Logo do escritório" className="max-h-full max-w-full object-contain" />
                  ) : (
                    <span className="text-center text-xs text-slate-500">Sem logo</span>
                  )}
                </span>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => picker.current?.click()}>
                    <ImageUp /> {shown ? "Trocar" : "Escolher imagem"}
                  </Button>
                  {shown ? (
                    <Button type="button" variant="ghost" size="sm" onClick={() => setLogo(null)}>
                      <Trash2 /> Tirar
                    </Button>
                  ) : null}
                </div>
                <input
                  ref={picker}
                  type="file"
                  accept={LOGO_ACCEPT}
                  className="sr-only"
                  tabIndex={-1}
                  aria-label="Escolher a logo"
                  onChange={(e) => {
                    void pick(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </div>
              <p className="text-xs text-muted">PNG, JPG, WebP ou SVG. Aparece sobre fundo branco, no topo do app e no ícone do celular.</p>
              <FormError message={logoError} />
            </div>

            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1.5 text-sm font-medium text-foreground">Cor</legend>
              <div className="flex flex-wrap items-center gap-2">
                {APP_COLORS.map((c) => (
                  <button key={c} type="button" aria-label={`Cor ${c}`} aria-pressed={f.color === c} onClick={() => set({ color: c })} style={{ backgroundColor: c }} className={cn("flex size-11 items-center justify-center rounded-full border-2 text-white md:size-9", f.color === c ? "border-foreground" : "border-border-strong")}>
                    {f.color === c ? <Check className="size-4" aria-hidden /> : null}
                  </button>
                ))}
                <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border-strong bg-surface-muted px-3 text-sm text-foreground md:min-h-9">
                  <input type="color" value={f.color} onChange={(e) => set({ color: e.target.value })} className="size-6 cursor-pointer rounded border-0 bg-transparent p-0" />
                  Outra cor
                </label>
              </div>
            </fieldset>

            {app?.locked ? (
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium text-foreground">Endereço do app</span>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 break-all text-sm text-foreground">{visible}</span>
                  <Button type="button" size="sm" variant="outline" onClick={() => void copyText(address, "Endereço copiado")}>
                    <Copy /> Copiar
                  </Button>
                  <a href={address} target="_blank" rel="noreferrer" className={buttonVariants({ size: "sm", variant: "ghost" })}>
                    <ExternalLink /> Abrir
                  </a>
                </div>
                <p className="text-xs text-muted">Já está no celular dos clientes: não muda mais.</p>
              </div>
            ) : (
              <FormField label="Endereço do app" htmlFor="as-slug" required error={wrong ?? undefined} hint={`${visible}. Depois do primeiro convite, não muda mais.`}>
                <Input
                  id="as-slug"
                  value={f.slug}
                  invalid={Boolean(wrong)}
                  onChange={(e) => {
                    setFollows(false);
                    set({ slug: e.target.value.toLowerCase().replace(/[\s_]+/g, "-") });
                  }}
                  required
                  maxLength={SLUG_MAX}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                />
              </FormField>
            )}

            <FormField label="WhatsApp do escritório" htmlFor="as-whatsapp" hint="Com DDD. Vira o botão de falar com o escritório. Em branco, ele não aparece.">
              <Input id="as-whatsapp" type="tel" inputMode="tel" value={f.whatsapp} onChange={(e) => set({ whatsapp: e.target.value })} maxLength={30} />
            </FormField>

            <FormError message={error} />
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" loading={pending} disabled={Boolean(wrong)}>
                {pending ? null : app ? null : <Smartphone />} {app ? "Salvar" : "Criar o app"}
              </Button>
              {app?.locked ? <p className="min-w-0 flex-1 basis-56 text-xs text-muted">Quem já instalou vê o nome e a cor novos dentro do app; o ícone na tela do celular pode continuar o antigo.</p> : null}
            </div>
          </form>
        </CardContent>
      </Card>
      <AppMock name={f.name.trim() || "Seu escritório"} color={f.color} logo={shown} />
    </div>
  );
}

/** Tema claro do app dentro do portal, que é escuro (os mesmos valores de `globals.css`). */
const LIGHT = { "--color-canvas": "#f5f7fa", "--color-surface": "#ffffff", "--color-foreground": "#0f172a", "--color-muted": "#475569", "--color-border": "#e2e8f0" };

/** Como o app fica no celular do cliente. */
function AppMock({ name, color, logo }: { name: string; color: string; logo: string | null }) {
  const t = appTheme(color);
  const style = { ...LIGHT, "--color-brand": t.action, "--color-brand-fg": t.action, "--color-brand-soft": t.soft, "--app-brand": t.brand, "--app-on-brand": t.onBrand } as React.CSSProperties;
  return (
    <figure className="flex flex-col items-center gap-3 lg:sticky lg:top-20">
      <figcaption className="self-start text-sm font-medium text-muted">Como o cliente vê</figcaption>
      <div style={style} aria-hidden className="flex w-full max-w-72 flex-col overflow-hidden rounded-[2rem] border-8 border-border-strong bg-canvas text-foreground">
        <div className="flex h-14 items-center gap-2.5 bg-[var(--app-brand)] px-4 text-[var(--app-on-brand)]">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element -- prévia da logo escolhida
            <img src={logo} alt="" className="h-8 max-w-20 shrink-0 rounded-md bg-white object-contain p-1" />
          ) : null}
          <span className="truncate text-base font-semibold">{name}</span>
        </div>
        <div className="flex flex-col gap-3 p-4">
          <p className="text-lg font-semibold">Olá, Joana!</p>
          <div className="flex flex-col gap-2.5 rounded-2xl border border-border bg-surface p-3">
            <div className="flex items-center gap-2.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-fg">
                <FileText className="size-5" />
              </span>
              <span className="min-w-0 text-sm">
                <b className="block font-semibold">DAS de novembro</b>
                <span className="text-muted">Vence em 20/12 · R$ 842,17</span>
              </span>
            </div>
            <span className="rounded-xl bg-brand py-2 text-center text-sm font-medium text-white">Copiar o código</span>
          </div>
          <div className="rounded-2xl border border-border bg-surface p-3 text-sm">
            <b className="block font-semibold">Enviar extrato bancário</b>
            <span className="text-brand-fg">Tirar foto ou escolher arquivo</span>
          </div>
        </div>
      </div>
      <div className="flex flex-col items-center gap-1.5" aria-hidden>
        <span style={logo ? undefined : { backgroundColor: t.brand, color: t.onBrand }} className={cn("flex size-14 items-center justify-center overflow-hidden rounded-2xl text-2xl font-bold", logo && "bg-white p-1.5")}>
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element -- prévia do ícone
            <img src={logo} alt="" className="max-h-full max-w-full object-contain" />
          ) : (
            appInitials(name)
          )}
        </span>
        <span className="text-xs text-muted">{shortAppName(name)}</span>
      </div>
    </figure>
  );
}
