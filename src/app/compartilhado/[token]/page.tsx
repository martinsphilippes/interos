import { cache } from "react";
import type { Metadata } from "next";
import { Download, ExternalLink, LinkIcon, ShieldCheck } from "lucide-react";
import { sharedFiles } from "@/server/partners/drive-shares";
import { DRIVE_ZIP_MAX_BYTES, SHARE_ALL_FILES, SHARE_INVALID_MESSAGE, opensInBrowser, sharePath } from "@/domain/partners/office-drive";
import { brDate } from "@/domain/partners/office-tasks";
import { formatBytes } from "@/domain/stored-files";
import { FileThumb } from "@/components/files/file-drop-zone";
import { Button } from "@/components/ui/button";

/** Sempre na hora: o link pode ser cancelado a qualquer momento. */
export const dynamic = "force-dynamic";

type Params = Promise<{ token: string }>;

/** O título e a página usam a mesma leitura. */
const load = cache((token: string) => sharedFiles(token));

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const shared = await load((await params).token);
  return {
    // Aparece na prévia do WhatsApp: quem recebe reconhece o escritório.
    title: { absolute: shared ? `Documentos de ${shared.officeName}` : SHARE_INVALID_MESSAGE },
    description: shared ? "Toque para ver e baixar os arquivos." : undefined,
    robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
    // O token está no endereço.
    referrer: "no-referrer",
  };
}

/** Arquivos que o escritório contábil mandou ao cliente dele (Portal do Contador, DriveInter). */
export default async function ArquivosCompartilhados({ params }: { params: Params }) {
  const { token } = await params;
  const shared = await load(token);
  if (!shared) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-canvas p-4">
        <section className="flex max-w-md flex-col items-center gap-3 rounded-2xl border border-border bg-surface p-8 text-center shadow-card">
          <LinkIcon className="size-10 text-muted" aria-hidden />
          <h1 className="text-lg font-semibold">{SHARE_INVALID_MESSAGE}</h1>
          <p className="text-sm text-muted">Confira se o endereço foi copiado inteiro ou peça um novo ao seu contador.</p>
        </section>
      </main>
    );
  }
  const base = sharePath(encodeURIComponent(token));
  const total = shared.files.reduce((sum, f) => sum + f.size, 0);
  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-5 px-4 py-8">
        <header>
          <p className="text-sm text-muted">{shared.officeName}</p>
          <h1 className="text-xl font-semibold text-foreground">{shared.files.length === 1 ? "Um documento para você" : `${shared.files.length} documentos para você`}</h1>
          <p className="mt-1 text-sm text-muted">Disponível até {brDate(shared.expiresOn)}. Baixe para guardar uma cópia.</p>
        </header>
        <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
          {shared.files.map((f) => {
            const href = `${base}/${encodeURIComponent(f.id)}`;
            return (
              <li key={f.id} className="flex flex-wrap items-center gap-3 p-4">
                <FileThumb mimeType={f.mimeType} />
                <div className="min-w-0 flex-1 basis-48">
                  <p className="break-words font-medium text-foreground">{f.name}</p>
                  <p className="text-xs text-muted">{formatBytes(f.size)}</p>
                </div>
                <div className="flex gap-2">
                  {opensInBrowser(f.mimeType) ? (
                    <Button asChild variant="outline">
                      <a href={href} target="_blank" rel="noreferrer" aria-label={`Abrir ${f.name}`}>
                        <ExternalLink /> Abrir
                      </a>
                    </Button>
                  ) : null}
                  <Button asChild>
                    <a href={`${href}?download=1`} aria-label={`Baixar ${f.name}`}>
                      <Download /> Baixar
                    </a>
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
        {shared.files.length > 1 && total <= DRIVE_ZIP_MAX_BYTES ? (
          <Button asChild variant="outline" className="self-start">
            <a href={`${base}/${SHARE_ALL_FILES}`}>
              <Download /> Baixar todos ({formatBytes(total)})
            </a>
          </Button>
        ) : null}
      </main>
      <footer className="border-t border-border px-4 py-4 text-center text-xs text-muted">
        <p className="flex items-center justify-center gap-1">
          <ShieldCheck className="size-3.5 shrink-0" aria-hidden /> Quem tem este endereço abre os arquivos: não repasse a mensagem.
        </p>
        <p className="mt-1">Enviado pelo Portal do Contador da Intercert</p>
      </footer>
    </div>
  );
}
