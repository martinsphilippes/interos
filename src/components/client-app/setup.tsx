"use client";

import * as React from "react";
import { BellRing, Check, Download, Share, SquarePlus } from "lucide-react";
import { install, isIosApp, isTouch, quiet, turnOffPush, turnOnPush, useInstallWay, usePushState, useQuiet, type InstallWay } from "./device";
import { Note, Panel, Problem, appButton } from "./ui";

/** Passo a passo de quem não tem o botão de instalar. */
function InstallSteps({ way }: { way: InstallWay }) {
  if (way === "menu") return <p className="text-base text-muted">Abra o menu do navegador e escolha “Instalar aplicativo” ou “Adicionar à tela inicial”.</p>;
  const step = "flex items-start gap-3";
  const number = "flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-soft text-sm font-semibold text-brand-fg";
  return (
    <ol className="flex flex-col gap-3 text-base text-foreground">
      <li className={step}>
        <span className={number}>1</span>
        <span>
          Toque em <strong>Compartilhar</strong> <Share className="inline size-5 align-text-bottom text-info" aria-hidden /> no navegador. Em alguns iPhones, ele fica dentro do botão com três pontos.
        </span>
      </li>
      <li className={step}>
        <span className={number}>2</span>
        <span>
          Role e toque em <strong>Adicionar à Tela de Início</strong> <SquarePlus className="inline size-5 align-text-bottom text-muted" aria-hidden />.
        </span>
      </li>
      <li className={step}>
        <span className={number}>3</span>
        <span>
          Toque em <strong>Adicionar</strong>. Pronto: abra pelo ícone novo.
        </span>
      </li>
    </ol>
  );
}

function PushButton({ slug, pushKey, onProblem, label = "Ligar avisos" }: { slug: string; pushKey: string; onProblem: (message: string | null) => void; label?: string }) {
  const [pending, setPending] = React.useState(false);
  return (
    <button
      type="button"
      className={appButton()}
      disabled={pending}
      onClick={async () => {
        setPending(true);
        onProblem(await turnOnPush(slug, pushKey));
        setPending(false);
      }}
    >
      <BellRing /> {pending ? "Ligando…" : label}
    </button>
  );
}

/** Convite do Início: pôr o app na tela e, depois, ligar os avisos. Um por vez, e some por 30 dias com "Agora não". */
export function SetupCard({ slug, pushKey }: { slug: string; pushKey: string }) {
  const way = useInstallWay();
  const push = usePushState(slug);
  const later = { install: useQuiet(slug, "instalar"), push: useQuiet(slug, "avisos") };
  const [steps, setSteps] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  if (way === null || push === null) return null;
  // No computador, a aba do navegador já serve; sem o botão de instalar, não vale ocupar o Início.
  const offerInstall = way !== "instalado" && way !== "menu" && isTouch() && !later.install;
  const offerPush = push === "desligado" && !later.push;
  if (!offerInstall && !offerPush) return null;
  const what = offerInstall ? "instalar" : "avisos";
  return (
    <Panel className="flex flex-col gap-3 p-4">
      <div className="flex items-start gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-fg">{offerInstall ? <Download className="size-6" aria-hidden /> : <BellRing className="size-6" aria-hidden />}</span>
        <div>
          <p className="text-base font-semibold text-foreground">{offerInstall ? "Deixe o app na tela do celular" : "Receba um aviso quando chegar uma guia"}</p>
          <p className="text-base text-muted">{offerInstall ? "Fica como um aplicativo, sem baixar nada da loja." : "Um lembrete antes do vencimento e quando o escritório responder."}</p>
        </div>
      </div>
      {offerInstall && steps ? <InstallSteps way={way} /> : null}
      <Problem message={problem} />
      <div className="grid grid-cols-2 gap-2">
        {offerInstall ? (
          way === "botao" ? (
            <button type="button" className={appButton()} onClick={() => void install()}>
              Instalar
            </button>
          ) : (
            <button type="button" className={appButton()} onClick={() => setSteps((v) => !v)} aria-expanded={steps}>
              {steps ? "Fechar" : "Ver como"}
            </button>
          )
        ) : (
          <PushButton slug={slug} pushKey={pushKey} onProblem={setProblem} />
        )}
        <button type="button" className={appButton("outline")} onClick={() => quiet(slug, what)}>
          Agora não
        </button>
      </div>
    </Panel>
  );
}

/** Conta: instalar e avisos, com o estado deste aparelho. */
export function DeviceSettings({ slug, pushKey, sendsEmail }: { slug: string; pushKey: string; sendsEmail: boolean }) {
  const way = useInstallWay();
  const push = usePushState(slug);
  const [problem, setProblem] = React.useState<string | null>(null);
  if (way === null || push === null) return <Panel className="h-40 animate-pulse bg-surface-muted" aria-hidden />;
  const without = sendsEmail ? "Enquanto isso, os avisos chegam por e-mail." : "";
  return (
    <Panel className="divide-y divide-border">
      <div className="flex flex-col gap-3 p-4">
        <p className="text-base font-semibold text-foreground">Na tela do celular</p>
        {way === "instalado" ? (
          <p className="flex items-center gap-2 text-base text-success-fg">
            <Check className="size-5" aria-hidden /> O app já está instalado.
          </p>
        ) : way === "botao" ? (
          <button type="button" className={appButton("outline")} onClick={() => void install()}>
            <Download /> Instalar o aplicativo
          </button>
        ) : (
          <InstallSteps way={way} />
        )}
      </div>
      <div className="flex flex-col gap-3 p-4">
        <p className="text-base font-semibold text-foreground">Avisos neste aparelho</p>
        {push === "ligado" ? (
          <>
            <p className="flex items-center gap-2 text-base text-success-fg">
              <Check className="size-5" aria-hidden /> Ligados: guias, pedidos e respostas do escritório.
            </p>
            <button type="button" className={appButton("outline")} onClick={async () => setProblem(await turnOffPush(slug))}>
              Desligar avisos
            </button>
          </>
        ) : push === "desligado" ? (
          <>
            <p className="text-base text-muted">Receba um aviso quando chegar uma guia, perto do vencimento e quando o escritório responder.</p>
            <PushButton slug={slug} pushKey={pushKey} onProblem={setProblem} />
          </>
        ) : push === "bloqueado" ? (
          <Note tone="warning">
            Os avisos estão bloqueados. {isIosApp() ? "No iPhone, abra Ajustes › Notificações, escolha este aplicativo e permita." : "Libere as notificações deste site nas configurações do navegador e volte aqui."} {without}
          </Note>
        ) : (
          <p className="text-base text-muted">{push === "instale" ? "No iPhone, os avisos funcionam depois de instalar o app na tela de início." : "Este navegador não recebe avisos."} {without}</p>
        )}
        <Problem message={problem} />
      </div>
    </Panel>
  );
}
