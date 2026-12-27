"use client";

import * as React from "react";
import { LogIn, LogOut, Mail, MessageCircle } from "lucide-react";
import type { ActionResult } from "@/domain/types";
import { CODE_WAIT_SECONDS, appPath } from "@/domain/partners/client-app";
import { enterByCodeAction, enterByInviteAction, requestCodeAction } from "@/server/client-app/actions";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { attempt } from "./attempt";
import { handOverPush, leaveApp } from "./device";
import { Panel, Problem, appButton, appField } from "./ui";

/** Carga completa: o endereço do início pode estar guardado como "vá para Entrar". */
const goHome = (slug: string) => {
  handOverPush(slug);
  window.location.replace(appPath(slug));
};

/** Botão do convite. É um toque, e não o abrir do link: o WhatsApp abre o endereço para montar a prévia. */
export function InviteButton({ slug, token, email, whatsapp }: { slug: string; token: string; email: boolean; whatsapp: string | null }) {
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  const enter = async () => {
    setPending(true);
    setError(null);
    const r = await attempt(enterByInviteAction(slug, token));
    if (r.ok) return goHome(slug);
    setPending(false);
    setError(r.error);
  };
  return (
    <div className="flex flex-col gap-3">
      <button type="button" className={appButton("primary", "min-h-14 text-lg")} disabled={pending} onClick={enter}>
        <LogIn /> {pending ? "Entrando…" : "Entrar"}
      </button>
      <Problem message={error} />
      {error ? (
        <div className="flex flex-col gap-2">
          {email ? (
            <a href={appPath(slug, "/entrar")} className={appButton("outline")}>
              <Mail /> Entrar com um código no e-mail
            </a>
          ) : null}
          {whatsapp ? <WhatsappLink href={whatsapp} label="Pedir um convite novo" /> : null}
        </div>
      ) : null}
    </div>
  );
}

export function WhatsappLink({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={appButton("outline")}>
      <MessageCircle /> {label}
    </a>
  );
}

/** Entrada por código no e-mail. A resposta é a mesma tenha o e-mail acesso ou não. */
export function CodeForm({ slug }: { slug: string }) {
  const [email, setEmail] = React.useState("");
  const [code, setCode] = React.useState("");
  const [minutes, setMinutes] = React.useState<number | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  /** O servidor não manda outro código antes de um minuto: o botão espera junto, em vez de fingir que mandou. */
  const [cooling, setCooling] = React.useState(false);
  const codeField = React.useRef<HTMLInputElement>(null);

  const run = async <T,>(call: () => Promise<ActionResult<T>>, done: (data: T) => void) => {
    setPending(true);
    setError(null);
    const r = await attempt(call());
    setPending(false);
    if (r.ok) done(r.data);
    else setError(r.error);
  };
  const send = () =>
    run(
      () => requestCodeAction(slug, email),
      (d) => {
        setMinutes(d.minutes);
        setCode("");
        setCooling(true);
        window.setTimeout(() => setCooling(false), CODE_WAIT_SECONDS * 1000);
        codeField.current?.focus();
      },
    );
  const enter = (value: string) => {
    if (pending) return;
    void run(
      () => enterByCodeAction(slug, email, value),
      () => goHome(slug),
    );
  };

  if (minutes === null)
    return (
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="email" className="text-base">
            Seu e-mail
          </Label>
          <Input id="email" type="email" inputMode="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={appField} placeholder="nome@empresa.com.br" />
        </div>
        <Problem message={error} />
        <button type="submit" className={appButton()} disabled={pending}>
          <Mail /> {pending ? "Enviando…" : "Receber código"}
        </button>
      </form>
    );
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        enter(code);
      }}
    >
      <p className="text-base text-muted">
        Se <strong className="text-foreground">{email}</strong> tem acesso, o código chega em instantes e vale por {minutes} minutos. Confira também o lixo eletrônico.
      </p>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="codigo" className="text-base">
          Código de 6 números
        </Label>
        <Input
          ref={codeField}
          id="codigo"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          required
          maxLength={7}
          value={code}
          onChange={(e) => {
            const value = e.target.value.replace(/\D/g, "").slice(0, 6);
            setCode(value);
            // O último número já entra: um toque a menos.
            if (value.length === 6 && value !== code) enter(value);
          }}
          className={`${appField} text-center text-2xl font-semibold tracking-[0.4em]`}
        />
      </div>
      <Problem message={error} />
      <button type="submit" className={appButton()} disabled={pending || code.length !== 6}>
        {pending ? "Entrando…" : "Entrar"}
      </button>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className={appButton("ghost")} disabled={pending || cooling} onClick={() => void send()}>
          {cooling ? "Código enviado" : "Mandar de novo"}
        </button>
        <button
          type="button"
          className={appButton("ghost")}
          disabled={pending}
          onClick={() => {
            setMinutes(null);
            setError(null);
          }}
        >
          Trocar e-mail
        </button>
      </div>
    </form>
  );
}

/** Sair pede confirmação e diz como se volta: um toque sem querer trancaria do lado de fora quem não tem e-mail. */
export function LeaveButton({ slug, disabled, byEmail }: { slug: string; disabled?: boolean; /** Dá para voltar pelo código do e-mail. */ byEmail: boolean }) {
  const [asking, setAsking] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  if (!asking)
    return (
      <button type="button" className={appButton("outline")} disabled={disabled} onClick={() => setAsking(true)}>
        <LogOut /> Sair do aplicativo neste aparelho
      </button>
    );
  return (
    <Panel className="flex flex-col gap-3 p-4">
      <p role="status" className="text-base text-foreground">
        {byEmail ? "Para entrar de novo, você recebe um código por e-mail." : "Para entrar de novo, você vai precisar de um convite novo do escritório."}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className={appButton("outline")} disabled={pending} autoFocus onClick={() => setAsking(false)}>
          Ficar
        </button>
        <button
          type="button"
          className={appButton()}
          disabled={pending}
          onClick={async () => {
            setPending(true);
            const problem = await leaveApp(slug);
            if (!problem) return window.location.replace(appPath(slug, "/entrar"));
            setPending(false);
            setError(problem);
          }}
        >
          <LogOut /> {pending ? "Saindo…" : "Sair"}
        </button>
      </div>
      <Problem message={error} />
    </Panel>
  );
}
