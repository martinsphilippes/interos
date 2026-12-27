import * as React from "react";
import { appInitials, appPath, type ClientApp } from "@/domain/partners/client-app";

/** Tela de quem ainda não entrou: a marca do escritório em cima e uma coisa só para fazer. */
export function Welcome({ app, title, description, children }: { app: ClientApp; title: string; description: string; children: React.ReactNode }) {
  return (
    <main className="flex flex-1 flex-col bg-surface">
      <div className="flex flex-col items-center gap-3 bg-[var(--app-brand)] px-6 pb-14 pt-[calc(3rem+env(safe-area-inset-top))] text-center text-[var(--app-on-brand)]">
        {app.logoVersion ? (
          // Logo já reduzida pelo próprio app: o otimizador de imagens não se aplica.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`${appPath(app.id, "/logo")}?v=${app.logoVersion}`} alt="" className="h-20 max-w-56 rounded-2xl bg-white object-contain p-3" />
        ) : (
          <span className="flex size-20 items-center justify-center rounded-2xl bg-current/15 text-3xl font-semibold" aria-hidden>
            {appInitials(app.name)}
          </span>
        )}
        <p className="text-xl font-semibold">{app.name}</p>
      </div>
      <div className="mx-auto -mt-6 flex w-full max-w-md flex-1 flex-col gap-6 rounded-t-3xl bg-surface px-6 pb-10 pt-8 sm:flex-none sm:rounded-b-3xl">
        <header className="flex flex-col gap-2 text-center">
          <h1 className="text-2xl font-semibold text-foreground">{title}</h1>
          <p className="text-base text-muted">{description}</p>
        </header>
        {children}
      </div>
    </main>
  );
}
